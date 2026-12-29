import io
import re

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import build_app
from app.schema import DepthObject
from app.vision import estimate_center, object_color, projection


def test_fuse_center_and_depth_on_backend():
    surface = np.array([0.9, 0.8])
    obj = DepthObject(id="bed", photo="one", box=(0, 0, 1, 1))
    np.testing.assert_allclose(estimate_center(surface, obj, 3), surface)
    obj.position = (0.4, 0.2)
    obj.object_depth = 2
    np.testing.assert_allclose(estimate_center(surface, obj, 3), [0.4875, 0.305])


def test_color_and_camera_geometry():
    crop = Image.new("RGBA", (100, 100), (10, 20, 200, 0))
    crop.paste((24, 33, 95, 255), (30, 40, 65, 53))
    assert object_color(crop) == "#18215f"
    extrinsic = np.eye(4)
    extrinsic[0, 3] = 2
    plane = projection(np.ones((3, 4)) * 2, np.eye(3), extrinsic)
    np.testing.assert_allclose(plane[0][0], [-2, -2])
    np.testing.assert_allclose(plane[0][3], [4, -2])


def test_prompts_must_be_valid(client, photo):
    for hints in (
        {},
        {"points": [[0.1, 0.3, 0]]},
        {"box": [0.4, 0.1, 0.1, 0.2]},
        {"box": [0, 0, 1.2, 1]},
    ):
        assert client.post("/api/segment", json={"photo": photo, **hints}).status_code == 422
    assert (
        client.post(
            "/api/depth",
            json={"photos": [photo], "objects": [{"photo": "missing", "box": [0, 0, 1, 1], "id": "a"}]},
        ).status_code
        == 422
    )


def test_without_local_weights(settings, sample, tmp_path):
    settings.roomcraft_models = tmp_path / "missing"
    with TestClient(build_app(settings)) as api:
        flags = api.get("/api/status").json()
        assert flags == {"device": "cpu", "sam": False, "gemini": False, "depth": False, "idol": False}
        pid = api.post("/api/photos", files={"file": ("sample.webp", sample)}).json()["id"]
        assert api.post("/api/segment", json={"photo": pid, "box": [0, 0, 1, 1]}).status_code == 503
        assert api.post("/api/depth", json={"photos": [pid]}).status_code == 503
        assert api.post("/api/generate", json={"mask": pid}).status_code == 503
        req = {"photos": [pid], "consent": True, "width": 4, "depth": 5}
        assert api.post("/api/analyze", json=req).status_code == 503


def test_real_sam_cut_and_correct(client, photo):
    if not client.get("/api/status").json()["sam"]:
        pytest.skip("Install extra sam and download_models.py")
    body = {"photo": photo, "box": [0.74, 0.49, 0.995, 0.91]}
    result = client.post("/api/segment", json=body)
    assert result.status_code == 200, result.text
    obj = result.json()
    assert obj["score"] > 0.7
    assert re.fullmatch("#[0-9a-f]{6}", obj["color"])
    assert 0.68 < obj["box"][0] < 0.82 and obj["box"][3] > 0.8
    res = client.get("/api/assets/" + obj["mask"])
    with Image.open(io.BytesIO(res.content)) as crop:
        assert crop.mode == "RGBA"
        assert min(crop.size) > 90
        rgba = np.asarray(crop)
        assert rgba[:, :, 3].max() == 255
        assert not rgba[rgba[:, :, 3] == 0, :3].any()
    assert client.post(
        "/api/segment", json={**body, "points": [[0.86, 0.7, 1], [0.755, 0.51, 0]]}
    ).is_success
    assert client.post("/api/segment", json={"photo": photo, "points": [[0.86, 0.7, 1]]}).is_success


def test_real_multi_view_depth(client, photo, sample):
    if not client.get("/api/status").json()["depth"]:
        pytest.skip("Install extra sam and download_models.py")
    # Reuse one generated photo to exercise the view axis, not to claim room accuracy.
    second = client.post("/api/photos", files={"file": ("second.webp", sample)}).json()["id"]
    body = {
        "photos": [photo, second],
        "objects": [
            {"id": "bed", "photo": photo, "box": [0.01, 0.44, 0.45, 0.89]},
            {"id": "chair", "photo": second, "box": [0.74, 0.49, 0.995, 0.91]},
        ],
    }
    response = client.post("/api/depth", json=body)
    assert response.status_code == 200, response.text
    results = response.json()
    assert len(results["views"]) == 2
    for p, v in zip(body["photos"], results["views"]):
        assert v["photo"] == p
        assert np.shape(v["intrinsics"]) == (3, 3)
        with Image.open(io.BytesIO(client.get("/api/assets/" + v["map"]).content)) as im:
            assert im.mode == "RGB"
            assert np.std(np.asarray(im)[:, :, 0]) > 5
    placements = results["placements"]
    assert placements["bed"][0] < placements["chair"][0]
    assert all(0 <= x <= 1 for v in placements.values() for x in v)
