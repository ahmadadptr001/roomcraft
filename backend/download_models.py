"""Install the model files on ModelScope. Check cached files before fetching anything."""

import errno
import hashlib
import os
import time
from pathlib import Path

import httpx

from app.config import Settings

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


def download(name: str, target_dir=None):
    base, digest = FILES[name]
    target = (target_dir or MODEL_DIR) / name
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
        except (httpx.HTTPError, OSError, ValueError) as error:
            part.unlink(missing_ok=True)
            if isinstance(error, OSError) and error.errno in {errno.ENOSPC, errno.EACCES, errno.EROFS}:
                raise RuntimeError(
                    f"Tidak dapat menulis {target}. Periksa ruang dan izin penyimpanan."
                ) from error
            print("Unduhan gagal", name, type(error).__name__, flush=True)
            if attempt == 2:
                raise RuntimeError(f"Periksa jaringan dan ulangi unduhan {name}.") from None
            time.sleep(2 * (attempt + 1))


IDOL_REPOS = {
    "idol": (
        "speridlabs/idol",
        "2731c2291fc65a797c5cb627a5e5526fc1490902",
        {
            "config.json": 1335,
            "birefnet.safetensors": "44bbc97b041f879975d0d6d538b8e66a25eb04d1f49aab40697544cdd97eaa8e",
            "decoder.safetensors": "9da4d7676bfcadb1c3fdfbff796e6257dadf82d26ec05be7717c79b2b13a1c4e",
            "decoder_gs.safetensors": "3087eb8ee5763206a53e4078acf2a1bf382dab5147d407ec13a2cf39c04cc544",
            "denoiser.safetensors": "ded2cacf671bf3978ebc62729087abdbd318ef4752e6805b4c9fc8ffa51fe716",
        },
    ),
    "dinov3": (
        "facebook/dinov3-vith16plus-pretrain-lvd1689m",
        "c807c9eeea853df70aec4069e6f56b28ddc82acc",
        {
            "config.json": 744,
            "model.safetensors": "3e1d4d18b9bfa9f28fad8e9de6a783f1313532d3460efa4cd0b12521d81d1a4d",
        },
    ),
    "flux2_vae": (
        "black-forest-labs/FLUX.2-dev",
        "e8af80c9dd820ab07ee4171d024f03e5c4b3024b",
        {
            "vae/config.json": 770,
            "vae/diffusion_pytorch_model.safetensors": "d64f3a68e1cc4f9f4e29b6e0da38a0204fe9a49f2d4053f0ec1fa1ca02f9c4b5",
        },
    ),
}


def valid_file(path, expected):
    if isinstance(expected, int):
        return path.is_file() and path.stat().st_size == expected
    return correct(path, expected)


def download_idol(settings, fetch=None):
    """Only fetch the gated image encoders needed by Idol, including just the VAE of FLUX.2."""
    locations = {}
    for key, (repo, revision, files) in IDOL_REPOS.items():
        folder = settings.roomcraft_models / "idol" / key / revision
        locations[key] = str(folder.resolve())
        for name, expected in files.items():
            path = folder / name
            if valid_file(path, expected):
                continue
            if fetch is None:
                from huggingface_hub import hf_hub_download

                fetch = hf_hub_download
            print(f"Mengunduh {repo}/{name}", flush=True)
            try:
                fetch(
                    repo_id=repo,
                    filename=name,
                    revision=revision,
                    local_dir=folder,
                    token=settings.hf_token or None,
                    force_download=path.exists(),
                )
            except (httpx.HTTPError, OSError, ValueError, RuntimeError) as exc:
                raise RuntimeError(
                    f"Unduhan {repo}/{name} gagal ({type(exc).__name__}). "
                    f"Periksa jaringan, ruang penyimpanan, dan akses HF_TOKEN ke https://huggingface.co/{repo}."
                ) from None
            if not valid_file(path, expected):
                raise RuntimeError(f"Berkas {repo}/{name} tidak lolos pemeriksaan. Jalankan ulang.")
        print(repo, "terverifikasi", flush=True)
    return locations


def prepare_models(settings: Settings, include_idol=True):
    settings.roomcraft_models.mkdir(exist_ok=True, parents=True)
    for name in FILES:
        download(name, settings.roomcraft_models)
    if include_idol and settings.roomcraft_idol != "off":
        try:
            return download_idol(settings)
        except (ImportError, RuntimeError) as exc:
            if settings.roomcraft_idol == "required":
                raise
            print(f"Idol belum aktif. {exc}", flush=True)
    return None


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Siapkan model Roomcraft di backend.")
    parser.add_argument(
        "--vision-only", action="store_true", help="Hanya SAM dan Depth Anything 3 untuk pengujian CPU"
    )
    args = parser.parse_args()
    prepare_models(Settings(), include_idol=not args.vision_only)
