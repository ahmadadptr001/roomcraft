"""Exercise the actual adapters with deterministic doubles at external boundaries."""

import base64
import hashlib
import io
import json
import time
from contextlib import contextmanager

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.main import build_app


def test_gemini_consent_and_normalization(settings, monkeypatch, sample):
    settings.gemini_api_key = "dummy-key"
    seen = []

    def generate(url, headers, json, timeout):
        seen.append(url)
        assert settings.gemini_api_key not in url
        assert headers["x-goog-api-key"] == settings.gemini_api_key
        images = [part["inlineData"] for part in json["contents"][0]["parts"] if "inlineData" in part]
        assert len(images) == 2
        for item in images:
            assert item["mimeType"] == "image/jpeg"
            raw = base64.b64decode(item["data"])
            with Image.open(io.BytesIO(raw)) as src:
                assert max(src.size) <= 1280
        assert json["generationConfig"]["responseMimeType"] == "application/json"
        return httpx.Response(200, request=httpx.Request("POST", url), json=response)

    chair = {
        "kind": "armchair",
        "name": "Kursi",
        "photo": 1,
        "box": [490, 740, 910, 995],
        "color": "#876543",
        "position": [0.7, 0.4],
        "dimensions": [0.8, 0.96, 0.77],
        "yaw": 91,
    }
    result = {
        "items": [
            chair,
            {**chair, "photo": 8},
            {**chair, "box": [6, 6, 6, 6]},
            {**chair, "kind": "madeup"},
        ]
    }
    response = {"candidates": [{"content": {"parts": [{"text": json.dumps(result)}]}}]}
    monkeypatch.setattr(httpx, "post", generate)
    with TestClient(build_app(settings)) as client:
        photos = [
            client.post("/api/photos", files={"file": ("sample.webp", sample)}).json()["id"]
            for _ in range(2)
        ]
        args = {"width": 4, "depth": 3, "photos": photos}
        assert client.post("/api/analyze", json=args).status_code == 422
        assert client.post("/api/analyze", json={**args, "consent": False}).status_code == 422
        assert not seen
        r = client.post("/api/analyze", json={**args, "consent": True})
        assert r.is_success and len(seen) == 1
        assert r.json()["items"] == [
            {**chair, "photo": photos[1], "box": [0.74, 0.49, 0.995, 0.91], "yaw": 90}
        ]
        assert settings.gemini_api_key not in client.get("/api/status").text
        monkeypatch.setattr(httpx, "post", lambda *args, **kwargs: httpx.Response(429))
        assert client.post("/api/analyze", json={**args, "consent": True}).status_code == 429


def test_worker_address(settings):
    settings.idol_token = "x" * 32
    for url in ("http://example.com", "http://127.0.0.1:88@outside.invalid", "invalid", "https://"):
        settings.idol_url = url
        assert not settings.can_use_idol
    settings.idol_url = "http://127.0.0.1:8790"
    assert settings.can_use_idol


def wait_job(client, jid):
    for _ in range(200):
        result = client.get("/api/jobs/" + jid).json()
        if result["status"] in ("ready", "failed"):
            return result
        time.sleep(0.01)
    pytest.fail("Queue stalled")


def test_worker_serial_and_isolated(settings, monkeypatch):
    settings.idol_token = "x" * 32
    settings.idol_url = "http://127.0.0.1:8790"
    payload = b"ply\nformat binary_little_endian 1.0\nelement vertex 1\nend_header\n" + bytes(68)
    activity = []

    @contextmanager
    def gpu(method, url, headers, files, data, timeout):
        assert headers["Authorization"] == "Bearer " + settings.idol_token
        assert method == "POST" and url.endswith("/generate")
        key = files["file"][1].read()
        activity.append(("start", key))
        time.sleep(0.06)
        body = payload if key != b"broken" else b"corrupt"
        yield httpx.Response(
            200,
            request=httpx.Request("POST", url),
            content=body,
            headers={
                "X-Idol-Allocated-MiB": "8123",
                "X-Idol-Reserved-MiB": "8456",
                "X-Idol-Time-Ms": "15670",
            },
        )
        activity.append(("end", key))

    monkeypatch.setattr(httpx, "stream", gpu)
    monkeypatch.setattr(httpx, "get", lambda *a, **kw: httpx.Response(200, json={"ready": True}))
    with TestClient(build_app(settings)) as client:
        assert client.get("/api/status").json()["idol"] is True
        owner = hashlib.sha256(client.cookies["rc_space"].encode()).hexdigest()
        masks = [
            client.app.state.store.add_asset(owner, "mask", data) for data in (b"one", b"two", b"broken")
        ]
        assert client.post("/api/generate", json={"mask": masks[0], "detail": 10}).status_code == 422

        def submit(key):
            r = client.post("/api/generate", json={"mask": key, "detail": 65536})
            assert r.status_code == 202
            return r.json()["id"]

        jid = submit(masks[0])
        assert submit(masks[0]) == jid
        assert TestClient(client.app).get("/api/jobs/" + jid).status_code == 404
        second = submit(masks[1])
        for key in (jid, second):
            job = wait_job(client, key)
            assert job["status"] == "ready"
            assert job["metrics"] == {"allocated_mib": 8123, "reserved_mib": 8456, "duration_ms": 15670}
            assert client.get("/api/assets/" + job["splat"]).content == payload
        assert activity == [("start", b"one"), ("end", b"one"), ("start", b"two"), ("end", b"two")]
        assert wait_job(client, submit(masks[2]))["status"] == "failed"
