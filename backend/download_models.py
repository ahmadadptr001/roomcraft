"""Fetch the three ONNX files from pinned revisions. No user data leaves the server."""

import hashlib
import os
import time
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent
MODEL_DIR = Path(os.getenv("ROOMCRAFT_MODELS", ROOT / ".cache" / "models"))
SAM = "cstr/sam2.1-hiera-tiny-ONNX/resolve/12bdf0f712731bd0b52ccbff807683ce49b726b9"
DEPTH = "isaacfx/depth-anything-3-small-onnx/resolve/63da72cf7c1a2065a1412cc213aa36de9b46b310"
FILES = {
    "encoder.onnx": (SAM, "4fda6e68561e27808cedffa8689749a622bba5f11ba66f4ca4e3a8a9f6360db5"),
    "decoder.onnx": (SAM, "0ae944e08e55814c19afa4d143ef07b1a3dbad2decd77c15ec3ab220b9f57247"),
    "depth-anything-3-small.onnx": (
        DEPTH,
        "b622801c69643a7e32fafbba4190b3c6de0a3f06b6d8cc566d4a582035003b65",
    ),
}


def correct(path: Path, digest: str):
    if not path.is_file():
        return False
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest() == digest


def download(name: str):
    base, digest = FILES[name]
    target = MODEL_DIR / name
    if correct(target, digest):
        print(name, "sudah siap")
        return
    part = target.with_suffix(".part")
    for attempt in range(3):
        try:
            print("Mengunduh", name, flush=True)
            with httpx.stream(
                "GET", f"https://huggingface.co/{base}/{name}", follow_redirects=True, timeout=100
            ) as response:
                response.raise_for_status()
                with part.open("wb") as f:
                    for chunk in response.iter_bytes(1024 * 1024):
                        f.write(chunk)
            if not correct(part, digest):
                raise ValueError("Berkas tidak cocok dengan SHA-256 model")
            part.replace(target)
            print(name, "terverifikasi", flush=True)
            return
        except (httpx.HTTPError, ValueError) as error:
            print("Unduhan gagal", name, type(error).__name__, flush=True)
            if attempt == 2:
                raise RuntimeError(f"Periksa jaringan dan ulangi unduhan {name}.") from None
            time.sleep(2 * (attempt + 1))


if __name__ == "__main__":
    MODEL_DIR.mkdir(exist_ok=True, parents=True)
    for name in FILES:
        download(name)
