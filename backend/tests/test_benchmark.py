from pathlib import Path
from types import SimpleNamespace

import pytest

from app.jobs import SceneError
from gpu import benchmark


@pytest.mark.parametrize("fails", [False, True])
def test_sample_uses_only_builtin_photo_and_cleans_up(settings, monkeypatch, capsys, fails):
    settings.gemini_api_key = "private"
    files = []

    def analyze(runtime, request, paths):
        assert request.consent and request.photos == ["sample"]
        assert len(paths) == 1 and paths[0].read_bytes().startswith(b"\xff\xd8")
        files.extend(paths)
        return object(), [{"box": [0, 0, width, 1]} for width in (0.2, 0.7, 0.1, 0.3, 0.6)]

    def reconstruct(paths, room, items, folder, report, stop):
        assert [item["box"][2] for item in items] == [0.7, 0.6, 0.3]
        assert list(paths.values()) == files
        assert not stop.is_set()
        (Path(folder) / "sample.glb").write_bytes(b"temporary")
        report("Model", 63, 12288)
        report("Model", 66, 2048)
        if fails:
            raise SceneError("VRAM tidak cukup")
        return items, []

    monkeypatch.setattr(benchmark, "prepare_mira", lambda s: SimpleNamespace(reconstruct=reconstruct))
    monkeypatch.setattr(benchmark.gemini, "analyze", analyze)
    if fails:
        with pytest.raises(SceneError):
            benchmark.benchmark(settings)
    else:
        benchmark.benchmark(settings)
    output = capsys.readouterr().out
    assert "12.00 GiB" in output and "private" not in output
    assert not files[0].parent.exists()
    assert not (settings.roomcraft_data / "roomcraft.sqlite3").exists()


def test_sample_requires_key_before_preparation(settings, monkeypatch):
    monkeypatch.setattr(benchmark, "prepare_mira", lambda s: pytest.fail("must not install"))
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        benchmark.benchmark(settings)
