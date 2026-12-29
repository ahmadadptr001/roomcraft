"""Exercise actual orchestration and pose conversion without contacting Gemini or CUDA."""

import json
import struct
from pathlib import Path
from threading import Event

import numpy as np
import pytest
from PIL import Image

from app.jobs import SceneError
from app.schema import Room
from gpu.layout import GLB_TO_CCM, mesh_bounds, register, rest_on_surfaces, solved_pose
from gpu.mira import MemoryLimit, MiraEngine, StageFailure, environment, graph


def test_object_supported_by_furniture_in_another_photo():
    desk = {"instance": 3, "name": "Meja"}
    lamp = {"instance": 6, "support": 3, "lift": 0.72, "name": "Lampu"}
    assert graph([lamp])["edges"] == []
    assert graph([desk, lamp])["edges"][1]["parent"] == "object_000"
    room = Room(width=5, depth=4, height=2.8, wall="#ffffff", floor="#ffffff")
    base = {"x": 1, "z": 1, "h": 0.79, "lift": 0, "w": 1.2, "d": 0.6, "yaw": 90, "kind": "desk"}
    light = {"x": 1.34, "z": 0.96, "h": 0.4, "lift": 0.72, "w": 0.2, "d": 0.2, "yaw": 0, "kind": "lamp"}
    rest_on_surfaces([light, base], [lamp, desk], room)
    assert (light["lift"], light["x"], light["z"]) == (0.79, 1.2, 0.96)
    assert base["lift"] == 0


def glb(uri=None):
    body = {
        "asset": {"version": "2.0"},
        "accessors": [{"min": [-0.4, -0.3, -0.25], "max": [0.4, 0.3, 0.25]}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
    }
    if uri:
        body["images"] = [{"uri": uri}]
    doc = json.dumps(body).encode()
    doc += b" " * (-len(doc) % 4)
    return (
        struct.pack("<4sIII4s", b"glTF", 2, len(doc) + 32, len(doc), b"JSON")
        + doc
        + struct.pack("<I4sI", 4, b"BIN\x00", 0)
    )


def test_alignment_and_bad_assets(tmp_path):
    model = tmp_path / "object.glb"
    model.write_bytes(glb())
    c, size = mesh_bounds(model)
    transform = np.array([[0, 0, 2, 1], [0, 2, 0, 0.6], [-2, 0, 0, -1], [0, 0, 0, 1]])
    p, dims, yaw = solved_pose(transform @ GLB_TO_CCM.T, c, size)
    assert np.allclose(p, [1, -1]) and np.allclose(dims, [1.6, 1.2, 1])
    assert yaw == pytest.approx(np.pi / 2)
    points, angle = register([[1, 3], [1, 4]], [[0, 0], [1, 0]])
    assert np.allclose(points, [[0, 0], [1, 0]]) and angle == pytest.approx(np.pi / 2)
    for invalid in [glb("https://invalid.test/outside"), b"corrupt"]:
        model.write_bytes(invalid)
        with pytest.raises(SceneError):
            mesh_bounds(model)


def test_no_external_key_in_workers(monkeypatch, tmp_path):
    for key in ("GEMINI_API_KEY", "CODEX_API_KEY", "HF_TOKEN", "ROOMCRAFT_ACCESS_KEY"):
        monkeypatch.setenv(key, "private")
    for stage in ("geometry", "ccm", "segmentation", "trellis2"):
        child = environment(tmp_path, stage)
        assert "private" not in child.values()
        assert child["HF_HUB_OFFLINE"] == "1"


@pytest.mark.parametrize("floor", ["ok", "missing", "unsolved"])
def test_mira_scripts_and_retry(settings, tmp_path, sample, monkeypatch, floor):
    engine = MiraEngine(settings)
    called = []

    def execute(stage, args, root, stop, progress):
        called.append(stage)
        args = list(map(str, args))
        progress(1234)
        case = root / "view-0"
        if stage == "segmentation":
            (case / "kept.json").write_text("[0,1]")
            (case / "cuts").mkdir()
            for i in range(2):
                Image.new("RGBA", (128, 128), "red").save(case / "cuts" / f"{i:03d}.png")
            Image.new("L", (64, 64), 255).save(case / "input" / "floor_mask.png")
        elif stage == "ccm":
            (case / "CCM").mkdir()
            for i in range(2):
                (case / "CCM" / f"voxel_coords_{i:03d}.npy").touch()
            assert "--ckpt_dir" in args and "--use_cropped_condition" in args
        elif stage == "trellis2":
            folder = case / "mesh" / "trellis2"
            if args[args.index("--resolution") + 1] == "1024":
                folder.mkdir(parents=True)
                (folder / "000.glb").write_bytes(glb())
                raise MemoryLimit()
            assert (folder / "000.glb").is_file()
            assert args[-1] == "512"
            (folder / "001.glb").write_bytes(glb())
        elif "1_estimation_depth" in args[0]:
            assert args[args.index("--method") + 1] == "moge2"
            folder = case / "depth" / "moge2"
            folder.mkdir(parents=True)
            (folder / "depth.npy").touch()
        elif "4_estimate_floor" in args[0]:
            if floor == "missing":
                raise StageFailure("floor not found")
            (case / "floor").mkdir()
            (case / "floor" / "floor_alignment.json").touch()
        else:
            assert "5_construct_scene" in args[0] and "trellis2" in args
            if floor == "unsolved":
                raise StageFailure("could not solve")
            folder = case / "scene" / "trellis2" / "moge2_depth"
            folder.mkdir(parents=True)
            objects = []
            for n in range(2):
                mat = GLB_TO_CCM.T.copy()
                mat[0, 3] = 2 * n - 1
                objects.append({"id": f"object_{n:03d}", "transforms": {"final_floor": mat.tolist()}})
            (folder / "scene_optimization.json").write_text(json.dumps({"objects": objects}))

    monkeypatch.setattr(engine, "execute", execute)
    path = tmp_path / "view.jpg"
    path.write_bytes(sample)
    room = Room(width=4, depth=5, height=3, wall="#ffffff", floor="#ffffff")
    items = [
        {
            "photo": "one",
            "position": [n, 0.5],
            "dimensions": [1, 1, 1],
            "name": "Meja",
            "kind": "desk",
            "color": "#abcdef",
            "yaw": 0,
        }
        for n in (0.25, 0.75)
    ]
    updates = []
    parts, warnings = engine.reconstruct(
        {"one": path}, room, items, tmp_path, lambda *args: updates.append(args), Event()
    )
    assert called == ["segmentation", "geometry", "ccm", "trellis2", "trellis2", "geometry"] + (
        [] if floor == "missing" else ["geometry"]
    )
    assert warnings and len(parts) == 2 and parts[0]["id"] != parts[1]["id"]
    assert parts[0]["x"] == -1 and parts[1]["x"] == 1 and parts[0]["h"] == (0.6 if floor == "ok" else 1)
    assert any("Gemini" in issue for issue in warnings) == (floor != "ok")
    assert any(1234 in args for args in updates)
    assert all(isinstance(p["mesh"], Path) and p["image"].is_file() for p in parts)


def test_ccm_oom_retries_one_at_a_time_in_original_order(settings, tmp_path, sample, monkeypatch):
    engine = MiraEngine(settings)
    case = tmp_path / "view-0"
    report = []

    def run(stage, args, root, stop, progress):
        if stage == "segmentation":
            (case / "kept.json").write_text("[0,1,2,3,4]")
            (case / "cuts").mkdir()
            Image.new("L", (64, 64), 0).save(case / "input" / "floor_mask.png")
            for i in range(5):
                (case / "input" / f"mask_{i:03d}.png").write_bytes(bytes([i]))
                Image.new("RGBA", (64, 64), "red").save(case / "cuts" / f"{i:03d}.png")
        elif stage == "geometry":
            target = case / "depth" / "moge2"
            target.mkdir(parents=True)
            (target / "depth.npy").touch()
        elif stage == "ccm":
            work = args[args.index("--demo_dir") + 1]
            batches = sorted(work.glob("view-*"))
            report.append([len(list((b / "input").glob("mask_*.png"))) for b in batches])
            if len(report) == 1:
                raise MemoryLimit()
            for b in batches:
                idx = (b / "input" / "mask_000.png").read_bytes()[0]
                out = b / "CCM"
                out.mkdir()
                (out / "rgb_mask.png").touch()
                (out / "voxel_coords_000.npy").write_bytes(bytes([idx]))
                (out / "canonical_pcd_000.ply").write_bytes(bytes([idx]))
                np.save(out / "canonical_coord_map_restored.npy", np.full((1, 3, 4, 4), idx))
        else:
            dest = case / "mesh" / "trellis2"
            dest.mkdir(parents=True)
            for i in range(5):
                assert (case / "CCM" / f"voxel_coords_{i:03d}.npy").read_bytes() == bytes([i])
                assert (case / "CCM" / f"canonical_pcd_{i:03d}.ply").read_bytes() == bytes([i])
                assert np.all(np.load(case / "CCM" / f"canonical_coord_map_restored_{i:03d}.npy") == i)
                (dest / f"{i:03d}.glb").write_bytes(glb())

    monkeypatch.setattr(engine, "execute", run)
    path = tmp_path / "photo.jpg"
    path.write_bytes(sample)
    room = Room(width=6, depth=5, height=3, wall="#ffffff", floor="#ffffff")
    detections = [
        {
            "photo": "photo",
            "name": str(i),
            "kind": "chair",
            "yaw": 0,
            "color": "#eeeeee",
            "dimensions": [0.6, 0.8, 0.6],
            "position": [(i + 1) / 6, 0.5],
        }
        for i in range(5)
    ]
    result, warnings = engine.reconstruct(
        {"photo": path}, room, detections, tmp_path, lambda *_: None, Event()
    )
    assert report == [[3, 2], [1, 1, 1, 1, 1]]
    assert [item["name"] for item in result] == list("01234")
    assert any("Mira-CCM" in note for note in warnings)
