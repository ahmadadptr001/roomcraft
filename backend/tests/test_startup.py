"""Launch and recovery checks. Neither external models nor real tunnels are created."""

import asyncio
import hashlib
import io
import sys
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

import download_models as models
import main as launcher
from app import server


def test_cached_models_and_incomplete_file(tmp_path, monkeypatch, settings):
    content = b"weights"
    full = hashlib.sha256(content).hexdigest()
    settings.roomcraft_models = tmp_path
    settings.hf_token = "test-account"
    monkeypatch.setattr(
        models,
        "IDOL_REPOS",
        {
            "idol": ("test/main", "v1", {"config.json": 2, "model.safetensors": full}),
            "dinov3": ("test/dino", "v2", {"weights": full}),
            "flux2_vae": ("test/flux", "v3", {"vae/weights": full}),
        },
    )
    calls = []

    def fetch(**kw):
        assert kw["token"] == settings.hf_token
        calls.append((kw["filename"], kw["force_download"]))
        path = kw["local_dir"] / kw["filename"]
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(b"{}" if kw["filename"] == "config.json" else content)

    paths = models.download_idol(settings, fetch)
    assert set(paths) == {"idol", "dinov3", "flux2_vae"}
    assert len(calls) == 4
    calls.clear()
    assert models.download_idol(settings, fetch) == paths
    assert not calls
    (tmp_path / "idol" / "dinov3" / "v2" / "weights").write_bytes(b"partial")
    models.download_idol(settings, fetch)
    assert calls == [("weights", True)]


def test_gated_files_reported_without_credential_leaks(settings, monkeypatch, tmp_path, capsys):
    settings.roomcraft_models = tmp_path
    settings.hf_token = "token-for-test-only"
    settings.roomcraft_idol = "auto"
    monkeypatch.setattr(models, "FILES", {})
    monkeypatch.setattr(models, "IDOL_REPOS", {"dinov3": ("test/privat", "v1", {"file": 1})})

    def deny(**kwargs):
        raise PermissionError(settings.hf_token)

    monkeypatch.setitem(sys.modules, "huggingface_hub", SimpleNamespace(hf_hub_download=deny))
    assert models.prepare_models(settings) is None
    message = capsys.readouterr().out
    assert "test/privat" in message and settings.hf_token not in message
    settings.roomcraft_idol = "required"
    with pytest.raises(RuntimeError, match="HF_TOKEN"):
        models.prepare_models(settings)


def test_installer_rejects_changed_binary(monkeypatch, tmp_path):
    monkeypatch.setattr(launcher.urllib.request, "urlopen", lambda *a, **kw: io.BytesIO(b"bad"))
    with pytest.raises(RuntimeError, match="Checksum"):
        launcher.download_verified("https://example.invalid", "wrong", tmp_path / "download")


def test_existing_tool_is_reused(monkeypatch, tmp_path):
    monkeypatch.setattr(launcher, "BIN", tmp_path)
    monkeypatch.setattr(launcher.shutil, "which", lambda name: "/usr/bin/" + name)
    monkeypatch.setattr(launcher, "available", lambda path: str(path).startswith("/usr/bin"))
    assert launcher.ensure_tool("cloudflared") == "/usr/bin/cloudflared"
    assert launcher.ensure_tool("uv") == "/usr/bin/uv"


def test_environment_installs_only_when_needed(monkeypatch, tmp_path):
    req = tmp_path / "requirements.txt"
    req.write_text("example==1\n")
    monkeypatch.setattr(launcher, "REQUIREMENTS", req)
    monkeypatch.setattr(launcher, "VENV", tmp_path)
    monkeypatch.setattr(launcher, "available", lambda p: True)
    monkeypatch.setattr(launcher, "ensure_tool", lambda n: "uv")
    steps = []
    needs_repair = False

    def command(args, **kwargs):
        steps.append(args)
        return SimpleNamespace(returncode=int(needs_repair and "-I" in args))

    monkeypatch.setattr(launcher.subprocess, "run", command)
    launcher.prepare_environment()
    assert sum("install" in args for args in steps) == 1
    launcher.prepare_environment()
    assert sum("install" in args for args in steps) == 1
    needs_repair = True
    launcher.prepare_environment()
    assert sum("install" in args for args in steps) == 2
    assert sum("check" in args for args in steps) == 3


@pytest.mark.parametrize(
    ("text", "valid"),
    [
        ("https://round-house.trycloudflare.com  \nRegistered tunnel connection connIndex=0\n", True),
        ("https://round-house.trycloudflare.com.example.invalid\nRegistered tunnel connection\n", False),
        ("https://round-house.trycloudflare.com\nUnregistered tunnel connection\n", False),
        ("https://round-house.trycloudflare.com\n", False),
    ],
)
def test_tunnel_announces_only_after_registration(monkeypatch, capsys, text, valid):
    secret = "p" * 43
    monkeypatch.setenv("GEMINI_API_KEY", "private")
    monkeypatch.setenv("HF_TOKEN", "other")
    process = SimpleNamespace(
        returncode=2,
        stdout=SimpleNamespace(
            readline=AsyncMock(side_effect=[line.encode() for line in text.splitlines()] + [b""])
        ),
        wait=AsyncMock(return_value=2),
    )
    spawn = AsyncMock(return_value=process)
    monkeypatch.setattr(server.asyncio, "create_subprocess_exec", spawn)
    with pytest.raises(RuntimeError, match="Cloudflared berhenti"):
        asyncio.run(server.tunnel("fake-tunnel", 8077, secret))
    args, kw = spawn.call_args
    assert args[-1] == "http://127.0.0.1:8077"
    assert "GEMINI_API_KEY" not in kw["env"] and "HF_TOKEN" not in kw["env"]
    output = capsys.readouterr().out
    assert ("BACKEND_URL=https://round-house.trycloudflare.com?access=" + secret in output) is valid
    assert (secret in output) is valid


def test_tunnel_terminates_when_api_stops(monkeypatch):
    async def scenario():
        opened = asyncio.Event()
        closed = asyncio.Event()

        class API:
            started = False
            should_exit = False

            async def serve(self):
                await asyncio.sleep(0.01)
                self.started = True
                await opened.wait()

        api = API()

        async def fake(*args):
            assert api.started
            opened.set()
            try:
                await asyncio.Event().wait()
            finally:
                closed.set()

        monkeypatch.setattr(server, "tunnel", fake)
        await asyncio.wait_for(server.serve(api, "command", 8000, "secret"), 2)
        assert api.should_exit and closed.is_set()

    asyncio.run(scenario())


def test_tunnel_never_starts_if_api_did_not_start(monkeypatch):
    fake = AsyncMock()
    monkeypatch.setattr(server, "tunnel", fake)
    api = SimpleNamespace(started=False, should_exit=False, serve=AsyncMock())
    with pytest.raises(RuntimeError, match="Backend belum siap"):
        asyncio.run(server.serve(api, "fake", 8000, "key"))
    fake.assert_not_awaited()


def test_downloader_retries_interrupted_stream(tmp_path, monkeypatch):
    target = b"whole model"
    monkeypatch.setattr(models, "FILES", {"sam.onnx": ("test", hashlib.sha256(target).hexdigest())})
    monkeypatch.setattr(models.time, "sleep", lambda n: None)
    attempts = []

    class Stream:
        def __enter__(self):
            attempts.append(1)
            return self

        def __exit__(self, *args):
            return False

        def raise_for_status(self):
            pass

        def iter_bytes(self, *args):
            yield b"whole "
            if len(attempts) == 1:
                raise OSError("interrupted")
            yield b"model"

    monkeypatch.setattr(models.httpx, "stream", lambda *a, **kw: Stream())
    models.download("sam.onnx", tmp_path)
    assert (tmp_path / "sam.onnx").read_bytes() == target
    models.download("sam.onnx", tmp_path)
    assert len(attempts) == 2
