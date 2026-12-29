"""Exercise the embedded SDK against local paths, without downloading CUDA packages."""

import sys
from contextlib import nullcontext
from pathlib import Path
from threading import Lock
from types import SimpleNamespace

import pytest
from PIL import Image

from gpu.idol_service import IdolEngine


def test_local_encoder_paths_alpha_and_vram(monkeypatch, tmp_path):
    cuda = SimpleNamespace(
        is_available=lambda: True,
        synchronize=lambda: None,
        reset_peak_memory_stats=lambda: None,
        max_memory_allocated=lambda: 400 * 2**20,
        max_memory_reserved=lambda: 600 * 2**20,
    )
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=cuda, inference_mode=nullcontext))
    lock = Lock()

    def run(image, mode, num_gaussians, steps, seed):
        assert image.mode == "RGBA" and lock.locked()
        assert (mode, num_gaussians, steps, seed) == ("real", 65536, 50, 42)
        return SimpleNamespace(save_ply=lambda name: Path(name).write_bytes(b"ply test"))

    def load(repo, device, optimize, image_encoders):
        assert repo == "local/weights"
        assert device == "cuda" and not optimize
        assert image_encoders == {"dinov3": "local/dino", "flux2_vae": "local/vae"}
        return run

    pipeline = SimpleNamespace(from_pretrained=load)
    monkeypatch.setitem(sys.modules, "idol", SimpleNamespace(IdolPipeline=pipeline))
    engine = IdolEngine(
        {"idol": "local/weights", "dinov3": "local/dino", "flux2_vae": "local/vae"}, lock
    )
    path = tmp_path / "cut.png"
    Image.new("RGB", (80, 100), "red").save(path)
    with pytest.raises(ValueError):
        engine.generate(path, 65536)
    Image.new("RGBA", (80, 100), "red").save(path)
    with pytest.raises(ValueError):
        engine.generate(path, 1)
    result, stats = engine.generate(path, 65536)
    assert result == b"ply test"
    assert stats["allocated_mib"] == 400 and stats["reserved_mib"] == 600
    assert stats["duration_ms"] >= 0
    assert not lock.locked()
