"""Launch and recovery checks. Neither external models nor real tunnels are created."""

import asyncio
import io
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

import download_models as models
import main as launcher
from app import server


def test_cached_models_and_incomplete_file(tmp_path, monkeypatch, settings):
    settings.roomcraft_models = tmp_path
    monkeypatch.setattr(models, "MODELS", {"mira": ("test", "revision", {"file": 7})})
    calls = []

    def fetch(**kw):
        calls.append(kw)
        kw["local_dir"].mkdir(exist_ok=True)
        (kw["local_dir"] / kw["filename"]).write_bytes(b"weights")

    models.prepare_models(settings, fetch)
    models.prepare_models(settings, fetch)
    assert len(calls) == 1 and calls[0]["revision"] == "revision"
    (tmp_path / "mira" / "file").write_bytes(b"bad")
    models.prepare_models(settings, fetch)
    assert len(calls) == 2 and calls[-1]["force_download"]


def test_gated_files_reported_without_credential_leaks(settings, tmp_path):
    settings.roomcraft_models = tmp_path
    settings.hf_token = "private"

    def deny(**kw):
        raise ValueError(kw["token"])

    with pytest.raises(RuntimeError, match="facebook/sam3") as failure:
        models.prepare_models(settings, deny)
    assert settings.hf_token not in str(failure.value)


def test_installer_rejects_changed_binary(monkeypatch, tmp_path):
    monkeypatch.setattr(launcher.urllib.request, "urlopen", lambda *a, **kw: io.BytesIO(b"bad"))
    with pytest.raises(RuntimeError, match="Checksum"):
        launcher.download_verified("https://example.invalid", "wrong", tmp_path / "download")


def test_checks_both_access_permissions_before_download(settings):
    settings.hf_token = "private"
    checked = []

    def lookup(url, token):
        checked.append(url)
        raise RuntimeError(token)

    pending = {"sam3": ["sam3.pt"], "dinov3": ["model.safetensors", "config.json"]}
    with pytest.raises(RuntimeError) as error:
        models.check_access(settings, pending, lookup, lambda **kw: kw["filename"])
    assert checked == ["sam3.pt", "model.safetensors"]
    assert "facebook/sam3" in str(error.value) and "dinov3-vitl16" in str(error.value)
    assert "private" not in str(error.value)
    models.check_access(settings, {}, lookup, None)
    assert len(checked) == 2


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
