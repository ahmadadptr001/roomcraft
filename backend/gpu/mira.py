"""Run pinned Mira-Scene stages sequentially and release the CUDA context between them."""

import json
import logging
import os
import signal
import subprocess
import time
from pathlib import Path

from PIL import Image

from app.jobs import Cancelled, SceneError

from .ccm import run_ccm
from .layout import place_view, rest_on_surfaces

WORKER = Path(__file__).with_name("worker.py").resolve()
log = logging.getLogger("roomcraft")


class StageFailure(SceneError):
    """An upstream command failed. Only the final placement operations are optional."""


class MemoryLimit(StageFailure):
    pass


def environment(home, stage):
    # No access token, Gemini key or tunnel credentials are needed for local inference.
    env = {
        k: v
        for k, v in os.environ.items()
        if k
        in {
            "PATH",
            "HOME",
            "TMPDIR",
            "LANG",
            "CUDA_HOME",
            "LD_LIBRARY_PATH",
            "CUDA_VISIBLE_DEVICES",
            "NVIDIA_VISIBLE_DEVICES",
            "TORCH_CUDA_ARCH_LIST",
            "MAX_JOBS",
            "SSL_CERT_FILE",
        }
    }
    src = home / "src"
    sources = {
        "segmentation": [src / "sam3"],
        "ccm": [src / "mira" / "Mira-CCM" / "src", src / "mira" / "UniDataset" / "src"],
        "geometry": [src / "moge"],
        "trellis2": [src / "trellis2"],
    }
    paths = [src / "mira" / "infer_scripts", *sources[stage]]
    return {
        **env,
        "PYTHONPATH": os.pathsep.join(map(str, paths)),
        "PATH": str(home / "envs" / stage / "bin") + os.pathsep + env.get("PATH", ""),
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "PYTHONNOUSERSITE": "1",
        "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True",
        "MPLBACKEND": "Agg",
        "OMP_NUM_THREADS": "4",
        "TOKENIZERS_PARALLELISM": "false",
    }


def graph(items):
    nodes = [
        {
            "id": "floor",
            "name": "floor",
            "kind": "floor",
            "fixed": True,
            "motion": "fixed",
            "dynamic": False,
        }
    ]
    edges = []
    indices = {item["instance"]: idx for idx, item in enumerate(items) if "instance" in item}
    for idx, item in enumerate(items):
        oid = f"object_{idx:03d}"
        nodes.append(
            {
                "id": oid,
                "kind": "object",
                "name": item["name"],
                "mask_index": idx,
                "mask_file": f"input/mask_{idx:03d}.png",
                "upright_mode": "auto",
                "motion": "dynamic",
                "fixed": False,
                "dynamic": True,
            }
        )
        parent = indices.get(item.get("support", -1))
        if parent is None and item.get("lift", 0) > 0:
            # A wall mount or a supporter seen from a different camera has no local floor contact.
            nodes[-1]["upright_mode"] = "force"
            continue
        edges.append(
            {
                "child": oid,
                "parent": "floor" if parent is None else f"object_{parent:03d}",
                "relation": "rests_on",
                "operational": True,
                "confidence": 1,
            }
        )
    return {
        "schema": "mira_scene_graph_v1",
        "edge_direction": "child_to_direct_supporter",
        "nodes": nodes,
        "edges": edges,
    }


def gpu_used():
    gpu = os.environ.get("CUDA_VISIBLE_DEVICES", "0").split(",")[0]
    try:
        output = subprocess.check_output(
            ["nvidia-smi", "-i", gpu, "--query-gpu=memory.used", "--format=csv,noheader,nounits"],
            timeout=3,
            stderr=subprocess.DEVNULL,
        )
        return int(output.strip())
    except (OSError, subprocess.SubprocessError, ValueError):
        return 0


def stop_process(proc):
    if proc.poll() is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL)
            proc.wait(timeout=5)
    except ProcessLookupError:
        pass


class MiraEngine:
    def __init__(self, settings):
        self.home = settings.roomcraft_mira_home.resolve()
        self.models = settings.roomcraft_models.resolve()
        self.scripts = self.home / "src" / "mira" / "infer_scripts"
        self.timeout = settings.roomcraft_stage_timeout
        self.texture = settings.roomcraft_texture_size

    def execute(self, stage, args, root, stop, progress):
        python = self.home / "envs" / stage / "bin" / "python"
        logfile = root / "stage.log"
        deadline = time.monotonic() + self.timeout
        with logfile.open("wb") as out:
            proc = subprocess.Popen(
                [str(python), *map(str, args)],
                cwd=root,
                env=environment(self.home, stage),
                stdout=out,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            try:
                while proc.poll() is None:
                    if stop.is_set():
                        raise Cancelled()
                    if time.monotonic() > deadline:
                        raise SceneError(
                            "Batas waktu tahap "
                            + stage
                            + " tercapai. Coba ruangan dengan lebih sedikit objek."
                        )
                    progress(gpu_used())
                    stop.wait(0.8)
            finally:
                stop_process(proc)
        if proc.returncode != 0:
            with logfile.open("rb") as src:
                src.seek(max(0, logfile.stat().st_size - 6000))
                tail = src.read().decode(errors="replace")
            log.error("Mira-Scene %s failed: %s", stage, tail[-1800:])
            if any(
                flag in tail.lower()
                for flag in (
                    "out of memory",
                    "cudaerrormemoryallocation",
                    "cuda_error_out_of_memory",
                    "cublas_status_alloc_failed",
                    "cudnn_status_alloc_failed",
                )
            ):
                raise MemoryLimit(
                    "VRAM tidak cukup. Coba foto dengan lebih sedikit furnitur atau detail lebih rendah."
                )
            raise StageFailure("Tahap " + stage + " gagal. Periksa log GPU di backend.")

    def reconstruct(self, paths, room, detections, folder, report, stop):
        root = Path(folder).resolve()
        groups = {}
        warnings = []
        for n, (photo, path) in enumerate(paths.items()):
            selected = [d for d in detections if d["photo"] == photo]
            if not selected:
                continue
            case = root / f"view-{n}"
            groups[case] = selected
            (case / "input").mkdir(parents=True)
            with Image.open(path) as img:
                img.thumbnail((1440, 1440), Image.Resampling.LANCZOS)
                img.save(case / "input" / "scene.png", format="PNG")
            (case / "objects.json").write_text(json.dumps(selected), encoding="utf8")

        def stage(env, cmd, label, percent):
            report(label, percent)
            self.execute(env, cmd, root, stop, lambda peak: report(label, percent, peak))

        stage("segmentation", [WORKER, "segment", root, self.models], "SAM 3 memisahkan furnitur", 12)
        views = {}
        floors = []
        for case, det in groups.items():
            keep = json.loads((case / "kept.json").read_text())
            for i, d in enumerate(det):
                if i not in keep:
                    warnings.append("Potongan " + d["name"] + " kurang jelas dan dilewati.")
            if not keep:
                continue
            items = [det[i] for i in keep]
            views[case] = items
            (case / "scene_graph.json").write_text(json.dumps(graph(items)), encoding="utf8")
            with Image.open(case / "input" / "floor_mask.png") as mask:
                if mask.histogram()[255] >= 500:
                    floors.append(case)
        if not views:
            raise SceneError(
                "SAM 3 belum menemukan potongan yang jelas. Coba foto dengan furnitur terlihat utuh."
            )
        cases = [arg for case in views for arg in ("--case", case.name)]
        stage(
            "geometry",
            [
                self.scripts / "1_estimation_depth.py",
                "--data-root",
                root,
                "--method",
                "moge2",
                "--moge2-checkpoint",
                self.models / "moge2" / "model.pt",
                "--moge2-repo-root",
                self.home / "src" / "moge",
                *cases,
            ],
            "MoGe-2 mengukur kedalaman",
            23,
        )
        if any(not (case / "depth" / "moge2" / "depth.npy").is_file() for case in views):
            raise SceneError("Peta kedalaman belum lengkap. Coba foto yang memperlihatkan lantai.")
        try:
            run_ccm(root, views, self.scripts, self.models, stage)
        except MemoryLimit:
            if all(len(items) == 1 for items in views.values()):
                raise
            warnings.append("VRAM terbatas. Mira-CCM memproses satu furnitur setiap giliran.")
            run_ccm(root, views, self.scripts, self.models, stage, 1)
        count = sum(map(len, views.values()))

        def build(resolution):
            def update(peak):
                done = len(list(root.glob("view-*/mesh/trellis2/[0-9][0-9][0-9].glb")))
                report(
                    f"Membentuk furnitur {min(done + 1, count)}/{count} · {resolution}",
                    44 + int(40 * done / count),
                    peak,
                )

            update(0)
            self.execute(
                "trellis2",
                [
                    WORKER,
                    "meshes",
                    root,
                    self.models,
                    "--resolution",
                    resolution,
                    "--texture",
                    min(self.texture, 512) if resolution == 512 else self.texture,
                ],
                root,
                stop,
                update,
            )

        try:
            build(1024)
        except MemoryLimit:
            warnings.append("VRAM terbatas. Furnitur yang tersisa diproses pada resolusi 512.")
            build(512)

        def placement(*args):
            try:
                stage(*args)
            except StageFailure:
                # Upstream exits 1 for a single unusable floor. Preserve solved views.
                log.warning("Penempatan belum lengkap. Memeriksa setiap hasil.")

        if floors:
            floor_cases = [a for case in floors for a in ("--case", case.name)]
            placement(
                "geometry",
                [
                    self.scripts / "4_estimate_floor.py",
                    "--demo_dir",
                    root,
                    "--output_dir",
                    root,
                    "--depth_method",
                    "moge2",
                    *floor_cases,
                ],
                "Menentukan bidang lantai",
                86,
            )
            usable = [c for c in floors if (c / "floor" / "floor_alignment.json").exists()]
            if usable:
                placement(
                    "geometry",
                    [
                        self.scripts / "5_construct_scene.py",
                        "--data_dir",
                        root,
                        "--output_dir",
                        root,
                        "--depth_method",
                        "moge2",
                        "--mesh-backend",
                        "trellis2",
                        *[a for c in usable for a in ("--case", c.name)],
                    ],
                    "Mira-Scene menyusun posisi furnitur",
                    91,
                )

        parts = []
        objects = []
        estimated = 0
        for case, items in views.items():
            if not (case / "scene" / "trellis2" / "moge2_depth" / "scene_optimization.json").is_file():
                estimated += len(items)
            parts.extend(place_view(case, items, room))
            objects.extend(items)
        rest_on_surfaces(parts, objects, room)
        if estimated:
            warnings.append(f"Posisi {estimated} furnitur memakai perkiraan Gemini. Periksa di denah.")
        return parts, warnings
