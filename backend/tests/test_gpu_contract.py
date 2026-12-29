"""Validate the worker HTTP contract without importing or downloading CUDA weights."""

import sys
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace

from fastapi.testclient import TestClient
from PIL import Image

from app.vision import encoded
from gpu.idol_service import app


def test_worker_auth_image_format_and_headers(monkeypatch):
    secret = "A" * 32
    monkeypatch.setenv("IDOL_TOKEN", secret)
    cuda = SimpleNamespace(
        is_available=lambda: True,
        synchronize=lambda: None,
        reset_peak_memory_stats=lambda: None,
        max_memory_allocated=lambda: 400 * 2**20,
        max_memory_reserved=lambda: 600 * 2**20,
    )
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=cuda, inference_mode=nullcontext))

    def run(image, mode, num_gaussians, steps, seed):
        assert image.mode == "RGBA"
        assert (mode, num_gaussians, steps, seed) == ("real", 65536, 50, 42)
        return SimpleNamespace(save_ply=lambda name: Path(name).write_bytes(b"ply test"))

    pipeline = SimpleNamespace(from_pretrained=lambda *a, **kw: run)
    monkeypatch.setitem(sys.modules, "idol", SimpleNamespace(IdolPipeline=pipeline))
    with TestClient(app) as server:
        assert server.get("/health").status_code == 401
        server.headers["Authorization"] = "Bearer " + secret
        assert server.get("/health").json() == {"ready": True}

        def send(mode):
            photo = encoded(Image.new(mode, (80, 100), "red"))
            return server.post(
                "/generate", files={"file": ("crop.png", photo)}, data={"detail": "65536"}
            )

        assert send("RGB").status_code == 422
        response = send("RGBA")
        assert response.content == b"ply test"
        assert response.headers["X-Idol-Allocated-MiB"] == "400"
        assert response.headers["X-Idol-Reserved-MiB"] == "600"
        assert int(response.headers["X-Idol-Time-Ms"]) >= 0
