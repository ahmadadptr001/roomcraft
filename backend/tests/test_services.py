import json
import time
from pathlib import Path
from threading import Event

from fastapi.testclient import TestClient

from app import gemini
from app.jobs import SceneError
from app.main import build_app


def test_public_backend_requires_private_access(settings):
    settings.roomcraft_access_key = "p" * 43
    with TestClient(build_app(settings)) as client:
        assert client.get("/api/health").json() == {"ok": True}
        assert client.get("/docs").status_code == 404
        assert client.get("/").status_code == 404
        assert client.get("/api/status").status_code == 401
        assert "rc_space" not in client.cookies
        client.headers["Authorization"] = "Bearer wrong"
        assert client.post("/api/reconstruct", json={"mask": "abc"}).status_code == 401
        assert client.get("/api/assets/abc").status_code == 401
        client.headers["Authorization"] = "Bearer " + settings.roomcraft_access_key
        assert client.get("/api/status").is_success
        assert client.get("/api/projects").json() == []
        assert client.cookies["rc_space"]


def wait_job(client, jid):
    for _ in range(160):
        job = client.get("/api/jobs/" + jid).json()
        if job["status"] in ("ready", "failed", "cancelled"):
            return job
        time.sleep(0.015)
    raise AssertionError("job did not end")


def mock_gemini(monkeypatch, settings):
    calls = []
    settings.gemini_api_key = "private"

    class Reply:
        status_code = 200

        def raise_for_status(self):
            pass

        def json(self):
            result = {
                "room": {
                    "width": 4,
                    "depth": 5,
                    "height": 3,
                    "wall": "#ccdddd",
                    "floor": "#eeddaa",
                    "flooring": "wood",
                    "window_wall": "front",
                    "window_position": 0.34,
                    "door_position": 3,
                    "window": True,
                    "door": False,
                },
                "items": [
                    {
                        "name": "Kursi",
                        "kind": "chair",
                        "photo": 0,
                        "box": [10, 20, 800, 900],
                        "position": [0.2, 0.4],
                        "dimensions": [0.6, 0.8, 0.5],
                        "color": "#001122",
                        "yaw": -90,
                    }
                ],
            }
            return {"candidates": [{"content": {"parts": [{"text": json.dumps(result)}]}}]}

    def post(url, **kw):
        assert url.startswith("https://generativelanguage.googleapis.com/")
        assert kw["headers"]["x-goog-api-key"] == "private"
        calls.append(kw["json"])
        return Reply()

    monkeypatch.setattr(gemini.httpx, "post", post)
    return calls


class SampleEngine:
    def reconstruct(self, paths, room, items, folder, report, stop):
        assert room.width == 6 and room.depth == 5
        assert items[0]["box"] == [0.02, 0.01, 0.9, 0.8] and items[0]["yaw"] == 270
        assert items[0]["photo"] in paths
        report("Working", 60, 4567)
        mesh = Path(folder) / "object.glb"
        mesh.write_bytes(b"glTF")
        thumbnail = Path(folder) / "cut.png"
        thumbnail.write_bytes(b"cut")
        return [
            {
                "name": "Kursi",
                "kind": "chair",
                "id": "a",
                "x": 0,
                "z": 0,
                "w": 0.6,
                "d": 0.5,
                "h": 0.8,
                "yaw": 270,
                "color": "#112233",
                "mesh": mesh,
                "image": thumbnail,
            }
        ], []


def test_room_consent_dedup_and_mesh_isolation(monkeypatch, settings, sample):
    calls = mock_gemini(monkeypatch, settings)
    api = build_app(settings, engine=SampleEngine())
    with TestClient(api) as client:
        other = TestClient(api)
        aid = client.post("/api/photos", files={"file": ("example.png", sample)}).json()["id"]
        data = {"photos": [aid], "consent": True, "width": 6}
        path = "/api/reconstruct"
        assert client.post(path, json={**data, "consent": False}).status_code == 422
        assert client.post(path, json={**data, "consent": 1}).status_code == 422
        assert other.post(path, json=data).status_code == 404
        assert not calls
        assert client.get("/api/status").json()["mira"]
        jid = client.post(path, json=data).json()["id"]
        assert client.post(path, json=data).json()["id"] == jid
        job = wait_job(client, jid)
        assert job["status"] == "ready" and job["peak_mib"] == 4567
        assert len(calls) == 1 and "private" not in str(job)
        assert other.get("/api/jobs/" + jid).status_code == 404
        assert other.delete("/api/jobs/" + jid).status_code == 404
        assert client.get("/api/assets/" + aid).status_code == 404
        assert len(client.get("/api/projects").json()) == 1
        doc = client.get("/api/projects/" + job["project_id"]).json()
        assert doc["room"]["width"] == 6 and doc["room"]["height"] == 3
        assert doc["room"]["window_wall"] == "front"
        assert doc["room"]["window_position"] == 0.34
        assert "door_position" not in doc["room"]
        mesh = "/api/assets/" + doc["items"][0]["mesh"]
        api.state.store.clean(age=0)
        assert client.get(mesh).headers["content-type"] == "model/gltf-binary"
        assert other.get(mesh).status_code == 404
        assert (
            other.post("/api/projects", json={k: doc[k] for k in ("room", "items", "name")}).status_code
            == 422
        )


def test_cancelled_or_failed_never_saves_partial_room(monkeypatch, settings, sample):
    mock_gemini(monkeypatch, settings)
    entered = Event()

    class Engine:
        def reconstruct(self, paths, room, items, folder, report, stop):
            if not entered.is_set():
                entered.set()
                stop.wait(4)
                report("stop", 12)
            raise SceneError("VRAM tidak cukup")

    with TestClient(build_app(settings, engine=Engine())) as client:
        aid = client.post("/api/photos", files={"file": ("example.jpg", sample)}).json()["id"]
        data = {"photos": [aid], "consent": True}
        jid = client.post("/api/reconstruct", json=data).json()["id"]
        assert entered.wait(3)
        client.delete("/api/jobs/" + jid)
        assert wait_job(client, jid)["status"] == "cancelled"
        jid = client.post("/api/reconstruct", json=data).json()["id"]
        job = wait_job(client, jid)
        assert job["status"] == "failed" and "VRAM" in job["error"]
        assert not client.get("/api/projects").json()
        assert not list(settings.roomcraft_data.glob("mira-*"))


def test_not_ready(client, photo):
    assert client.post("/api/reconstruct", json={"photos": [photo], "consent": True}).status_code == 503
    assert client.get("/api/status").json()["mira"] is False
