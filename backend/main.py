"""One-command launcher for a ModelScope Linux A10 notebook. Requires only Python to start."""

import argparse
import hashlib
import os
import platform
import shutil
import subprocess
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
BIN = ROOT / ".cache" / "bin"
VENV = ROOT / ".venv-roomcraft"
REQUIREMENTS = ROOT / "requirements.txt"

UV_WHEEL = "https://files.pythonhosted.org/packages/93/22/dacc9a0bc8604187a1ba954a3aef8329e4104eb0af772d2c3c634893bd9b/uv-0.12.5-py3-none-manylinux_2_17_x86_64.manylinux2014_x86_64.whl"
UV_HASH = "3e195ccf1ed60c8bb24a6447ce306441a4181d54b602407e09bc56e963911c15"
CLOUDFLARED_URL = (
    "https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-linux-amd64"
)
CLOUDFLARED_HASH = "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2"


def download_verified(url, digest, dest):
    with urllib.request.urlopen(url, timeout=120) as source, dest.open("wb") as out:
        checksum = hashlib.sha256()
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            checksum.update(chunk)
            out.write(chunk)
    if checksum.hexdigest() != digest:
        raise RuntimeError(f"Checksum {dest.name} tidak cocok. Unduhan tidak akan dijalankan.")


def available(executable):
    try:
        return (
            subprocess.run(
                [str(executable), "--version"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=10,
                check=False,
            ).returncode
            == 0
        )
    except (OSError, subprocess.TimeoutExpired):
        return False


def ensure_tool(name):
    if name not in {"uv", "cloudflared"}:
        raise ValueError(name)
    local = BIN / name
    for path in [local, shutil.which(name)]:
        if path and available(path):
            return str(path)
    print(f"Memasang {name} di folder backend…", flush=True)
    BIN.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=BIN) as temp:
        candidate = Path(temp) / name
        if name == "uv":
            wheel = Path(temp) / "uv.whl"
            download_verified(UV_WHEEL, UV_HASH, wheel)
            with zipfile.ZipFile(wheel) as archive:
                entry = next((n for n in archive.namelist() if n.endswith("/scripts/uv")), None)
                if not entry:
                    raise RuntimeError("Biner uv tidak ditemukan di paket.")
                with archive.open(entry) as src, candidate.open("wb") as out:
                    shutil.copyfileobj(src, out)
        else:
            download_verified(CLOUDFLARED_URL, CLOUDFLARED_HASH, candidate)
        candidate.chmod(0o755)
        if not available(candidate):
            raise RuntimeError(f"{name} tidak bisa dijalankan di mesin ini.")
        candidate.replace(local)
    return str(local)


VERIFY_PACKAGES = """
from importlib.metadata import version, PackageNotFoundError
from pathlib import Path
import sys
for spec in Path(sys.argv[1]).read_text().splitlines():
    if '==' not in spec:
        continue
    package, pinned = spec.split('==', 1)
    try:
        if version(package.strip()) != pinned.strip():
            sys.exit(1)
    except PackageNotFoundError:
        sys.exit(1)
"""


def prepare_environment():
    uv = ensure_tool("uv")
    python = VENV / "bin" / "python"
    if not available(python):
        subprocess.run([uv, "venv", "--python", "3.11", "--allow-existing", str(VENV)], check=True)
    digest = hashlib.sha256(REQUIREMENTS.read_bytes()).hexdigest()
    marker = VENV / ".roomcraft-packages"
    if (
        not marker.exists()
        or marker.read_text().strip() != digest
        or subprocess.run(
            [str(python), "-I", "-c", VERIFY_PACKAGES, str(REQUIREMENTS)], check=False
        ).returncode
    ):
        print("Memasang dependensi backend yang belum sesuai…", flush=True)
        subprocess.run(
            [uv, "pip", "install", "--python", str(python), "-r", str(REQUIREMENTS)], check=True
        )
    else:
        print("Dependensi A10 sudah sesuai.", flush=True)
    subprocess.run([uv, "pip", "check", "--python", str(python)], check=True)
    marker.write_text(digest)
    return python


def main():
    parser = argparse.ArgumentParser(
        description="Roomcraft · A10 ModelScope. Siapkan dependensi, model, API dan URL publik."
    )
    parser.add_argument("--port", default=8077, type=int, help="Port API lokal di A10")
    parser.add_argument(
        "--no-tunnel", action="store_true", help="Jalankan API di loopback tanpa Cloudflared"
    )
    parser.add_argument(
        "--prepare-only", action="store_true", help="Cek dependensi dan model tanpa membuka port"
    )
    parser.add_argument(
        "--sample",
        action="store_true",
        help="Uji GPU dengan foto contoh bawaan melalui Gemini tanpa menjalankan server.",
    )
    options = parser.parse_args()
    if not 1024 <= options.port <= 65535:
        parser.error("Gunakan port 1024 sampai 65535.")
    if platform.system() != "Linux" or platform.machine().lower() not in {"x86_64", "amd64"}:
        parser.error("Jalankan backend ini di notebook Linux x86_64 dengan GPU A10 ModelScope.")
    os.chdir(ROOT)
    if not Path("/dev/nvidia0").exists() and not shutil.which("nvidia-smi"):
        parser.error("GPU belum terdeteksi. Aktifkan runtime GPU di ModelScope.")
    print("Roomcraft · Memeriksa alat dan paket di A10…", flush=True)
    python = prepare_environment()
    cmd = [str(python), "-m", "app.server", "--port", str(options.port)]
    if options.sample:
        cmd = [str(python), "-m", "gpu.benchmark"]
    elif not options.no_tunnel and not options.prepare_only:
        cmd.extend(["--cloudflared", ensure_tool("cloudflared")])
    if options.prepare_only and not options.sample:
        cmd.append("--prepare-only")
    # Notebook images sometimes export the host Python path into every subprocess.
    env = os.environ.copy()
    for var in ("PYTHONHOME", "PYTHONPATH", "VIRTUAL_ENV"):
        env.pop(var, None)
    env["PYTHONNOUSERSITE"] = "1"
    env["ROOMCRAFT_UV"] = ensure_tool("uv")
    os.execve(str(python), cmd, env)


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as exc:
        raise SystemExit(f"Persiapan Roomcraft gagal. {exc}") from None
