"""Prepare isolated Mira runtimes on Linux without changing the notebook's Python."""

import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

from download_models import prepare_models

from .mira import MiraEngine, environment

SOURCES = {
    "mira": ("VAST-AI-Research/Mira-Scene", "ddfe6de1d2ed1d23745b8852d70fcd515693d856"),
    "sam3": ("facebookresearch/sam3", "8a0d491a3db545df8ef4a72893a01dbb5de8a33d"),
    "moge": ("microsoft/MoGe", "7ff472ddecc2f05fa2efc5396337b3e0de5f7247"),
    "trellis2": ("microsoft/TRELLIS.2", "75fbf0183001ed9876c8dbb35de6b68552ee08bd"),
    "nvdiffrast": ("NVlabs/nvdiffrast", "253ac4fcea7de5f396371124af597e6cc957bfae"),
    "nvdiffrec": ("JeffreyXiang/nvdiffrec", "b296927cc7fd01c2ac1087c8065c4d7248f72da4"),
    "cumesh": ("JeffreyXiang/CuMesh", "12289e1062f0603f2f0d0771b02e1395d247f26f"),
    "flexgemm": ("JeffreyXiang/FlexGEMM", "6dd94a859c26ee8246888502eada3dd8ad85532e"),
}
CHECKS = {
    "segmentation": "from sam3.model_builder import build_sam3_image_model; from sam3.model.sam3_image_processor import Sam3Processor",
    "geometry": "import utils3d_moge, open3d, trimesh; from moge.model.v2 import MoGeModel; from utils.scene_placement import create_placement_backend",
    "ccm": "from miraccm.systems.shape_synthesis.data_processor.ccm_voxel import DataProcessor; from miraccm.pipelines.shape_synthesis.pipeline_ccm_voxel import CCMVoxelPipeline",
    "trellis2": "import flash_attn, o_voxel, cumesh, flex_gemm, nvdiffrast.torch, nvdiffrec_render.renderutils; from trellis2.pipelines import Trellis2ImageTo3DPipeline",
}
REQ = Path(__file__).parent / "requirements"


def run(args, **kwargs):
    subprocess.run(list(map(str, args)), check=True, **kwargs)


def checkout(home, name):
    repo, revision = SOURCES[name]
    dest = home / "src" / name
    if not (dest / ".git").is_dir():
        dest.mkdir(parents=True, exist_ok=True)
        if any(dest.iterdir()):
            raise RuntimeError(f"Direktori sumber {name} tidak kosong.")
        run(["git", "init", "-q", dest])
    git = ["git", "-C", str(dest)]
    current = subprocess.run(
        [*git, "rev-parse", "--verify", "HEAD"], capture_output=True, text=True, check=False
    )
    if current.stdout.strip() != revision:
        remote = "https://github.com/" + repo + ".git"
        run(
            [*git, "remote", "add", "origin", remote]
            if not subprocess.run([*git, "remote"], capture_output=True, check=False).stdout.strip()
            else [*git, "remote", "set-url", "origin", remote]
        )
        if name == "mira":
            run([*git, "sparse-checkout", "set", "Mira-CCM", "UniDataset", "infer_scripts"])
        run([*git, "config", "remote.origin.promisor", "true"])
        run([*git, "config", "remote.origin.partialclonefilter", "blob:none"])
        run([*git, "fetch", "-q", "--depth=1", "--filter=blob:none", "origin", revision])
        run([*git, "checkout", "-q", "--detach", revision])
    if name in ("trellis2", "cumesh"):
        run([*git, "submodule", "update", "--init", "--recursive"])


def ensure_build_tools(home):
    tools = home / "toolchain"
    if (tools / "bin").exists():
        os.environ["PATH"] = str(tools / "bin") + os.pathsep + os.environ["PATH"]
    if not shutil.which("nvcc"):
        for path in (os.getenv("CUDA_HOME"), "/usr/local/cuda-12.4", "/usr/local/cuda"):
            if path and (Path(path) / "bin" / "nvcc").exists():
                os.environ["PATH"] = str(Path(path) / "bin") + os.pathsep + os.environ["PATH"]
                break
    needed = []
    if not shutil.which("git"):
        needed.append("git")
    if not shutil.which("nvcc"):
        needed.extend(["cuda-nvcc=12.4", "cuda-cudart-dev=12.4", "cuda-cccl=12.4"])
    gcc = tools / "bin" / "x86_64-conda-linux-gnu-g++"
    if not (shutil.which("g++") or gcc.exists()):
        needed.append("gxx_linux-64=12")
    if needed:
        installer = shutil.which("micromamba") or shutil.which("conda")
        if not installer:
            raise RuntimeError(
                "Runtime memerlukan Git, g++ dan CUDA Toolkit 12 dengan nvcc. Pilih image GPU development atau sediakan Conda."
            )
        run(
            [
                installer,
                "install" if (tools / "conda-meta").exists() else "create",
                "--prefix",
                tools,
                "-y",
                "--override-channels",
                "-c",
                "nvidia",
                "-c",
                "conda-forge",
                *needed,
            ]
        )
        os.environ["PATH"] = str(tools / "bin") + os.pathsep + os.environ["PATH"]
    if gcc.is_file():
        os.environ.update(CC=str(gcc.with_name("x86_64-conda-linux-gnu-gcc")), CXX=str(gcc))
    if not shutil.which("nvcc"):
        raise RuntimeError("nvcc tidak tersedia setelah persiapan CUDA.")
    os.environ["CUDA_HOME"] = str(Path(shutil.which("nvcc")).resolve().parent.parent)
    os.environ.setdefault("TORCH_CUDA_ARCH_LIST", "8.6")
    os.environ.setdefault("MAX_JOBS", "2")


def prepare_env(home, stage):
    uv = os.getenv("ROOMCRAFT_UV", "uv")
    prefix = home / "envs" / stage
    python = prefix / "bin" / "python"
    manifest = REQ / (stage + ".txt")
    marker = prefix / ".ready"
    signature = hashlib.sha256(
        manifest.read_bytes() + json.dumps(SOURCES).encode() + Path(__file__).read_bytes()
    ).hexdigest()
    if not python.exists():
        run([uv, "venv", "--python", "3.11", "--seed", "--allow-existing", prefix])
    probe = [python, "-c", "import torch; assert torch.cuda.is_available(); " + CHECKS[stage]]
    if (
        marker.is_file()
        and marker.read_text() == signature
        and subprocess.run(probe, env=environment(home, stage), check=False).returncode == 0
    ):
        return
    print(f"Menyiapkan paket {stage}…", flush=True)
    run(
        [
            uv,
            "pip",
            "install",
            "--python",
            python,
            "--torch-backend",
            "cu126" if stage == "segmentation" else "cu124",
            "-r",
            manifest,
        ]
    )
    if stage == "trellis2":
        # CUDA extensions must compile against the selected torch ABI.
        pip = [python, "-m", "pip", "install", "--no-build-isolation", "--no-deps"]
        run([*pip, "flash-attn==2.7.3"])
        for sub in ("nvdiffrast", "nvdiffrec", "cumesh", "trellis2/o-voxel", "flexgemm"):
            run([*pip, "--force-reinstall", home / "src" / sub])
    run(probe, env=environment(home, stage))
    marker.write_text(signature)


def prepare_mira(settings):
    if settings.roomcraft_mira == "off":
        return None
    try:
        device = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader"],
            text=True,
            timeout=15,
        ).strip()
        print("GPU · total dan sisa memori · " + device, flush=True)
        home = settings.roomcraft_mira_home.resolve()
        home.mkdir(exist_ok=True, parents=True)
        prepare_models(settings)
        ensure_build_tools(home)
        for name in SOURCES:
            checkout(home, name)
        for stage in CHECKS:
            prepare_env(home, stage)
        print("Mira-Scene siap. Satu antrean GPU, tekstur", settings.roomcraft_texture_size, flush=True)
        return MiraEngine(settings)
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        if settings.roomcraft_mira == "required":
            raise RuntimeError(f"Mira-Scene belum siap. {exc}") from None
        print(f"Mira-Scene nonaktif. {exc}\nStudio manual tetap bisa dipakai.", flush=True)
        return None
