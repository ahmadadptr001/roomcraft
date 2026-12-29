"""Fetch only the inference weights used by Roomcraft. Reuse complete local files."""

import shutil
from pathlib import Path

from app.config import Settings


def trellis_files():
    files = {"pipeline.json": 4186}
    for name, size in {
        "shape_dec_next_dc_f16c32_fp16": 948490494,
        "tex_dec_next_dc_f16c32_fp16": 948458812,
        "slat_flow_img2shape_dit_1_3B_512_bf16": 2584574424,
        "slat_flow_img2shape_dit_1_3B_1024_bf16": 2584574424,
        "slat_flow_imgshape2tex_dit_1_3B_512_bf16": 2584672728,
        "slat_flow_imgshape2tex_dit_1_3B_1024_bf16": 2584672728,
    }.items():
        files[f"ckpts/{name}.json"] = (
            678 if name.startswith("shape_dec") else (705 if name.startswith("tex_dec") else 458)
        )
        files[f"ckpts/{name}.safetensors"] = size
    return files


# The gated repositories come first, before multi-gigabyte public downloads.
MODELS = {
    "sam3": ("facebook/sam3", "3c879f39826c281e95690f02c7821c4de09afae7", {"sam3.pt": 3450062241}),
    "dinov3": (
        "facebook/dinov3-vitl16-pretrain-lvd1689m",
        "ea8dc2863c51be0a264bab82070e3e8836b02d51",
        {"config.json": 745, "preprocessor_config.json": 585, "model.safetensors": 1212559808},
    ),
    "moge2": (
        "microsoft/moge-2-vitl",
        "5d29d9b5bfe84bf9bb6426e0222894818865d5a8",
        {"model.pt": 1305030700},
    ),
    "mira": (
        "Yang-Tian/Mira-Scene",
        "e0bc99eec6ec6e2a22b81a8af1f323dd07dbdde6",
        {
            "pipeline/model_index.json": 688,
            "pipeline/feature_extractor/preprocessor_config.json": 436,
            "pipeline/image_encoder/config.json": 1178,
            "pipeline/scheduler/scheduler_config.json": 504,
            "pipeline/transformer/config.json": 981,
            "pipeline/vae/config.json": 442,
            "pipeline/image_encoder/model.safetensors": 1217539376,
            "pipeline/transformer/diffusion_pytorch_model.safetensors": 4663285104,
            "pipeline/vae/diffusion_pytorch_model.safetensors": 531892572,
        },
    ),
    "trellis2": ("microsoft/TRELLIS.2-4B", "af44b45f2e35a493886929c6d786e563ec68364d", trellis_files()),
}


def missing_files(folder: Path, files):
    return [
        name
        for name, size in files.items()
        if not (folder / name).is_file() or (folder / name).stat().st_size != size
    ]


def check_access(settings, missing, metadata, url):
    """Check both gated files before committing to the first large transfer."""
    denied = []
    for key in ("sam3", "dinov3"):
        if not missing.get(key):
            continue
        repo, revision, files = MODELS[key]
        name = max(missing[key], key=files.get)
        try:
            metadata(
                url(repo_id=repo, filename=name, revision=revision), token=settings.hf_token or None
            )
        except Exception:  # noqa: BLE001 - do not print signed download URLs or tokens
            denied.append("https://huggingface.co/" + repo)
    if denied:
        raise RuntimeError(
            "Akses model belum terverifikasi. Periksa koneksi, HF_TOKEN dan izin model di "
            + " dan ".join(denied)
        )


def prepare_models(settings: Settings, fetch=None):
    root = settings.roomcraft_models.resolve()
    root.mkdir(parents=True, exist_ok=True)
    missing = {key: missing_files(root / key, files) for key, (_, _, files) in MODELS.items()}
    total = sum(MODELS[key][2][path] for key, paths in missing.items() for path in paths)
    if total:
        print(f"Ukuran model yang belum lengkap {total / 2**30:.2f} GiB.", flush=True)
        if shutil.disk_usage(root).free < total:
            print("Ruang kosong mungkin tidak cukup. Periksa juga lokasi cache paket GPU.", flush=True)
    else:
        print("Seluruh bobot model sudah tersedia.", flush=True)
        return
    if fetch is None:
        from huggingface_hub import get_hf_file_metadata, hf_hub_download, hf_hub_url

        check_access(settings, missing, get_hf_file_metadata, hf_hub_url)

        fetch = hf_hub_download
    for key, (repo, revision, files) in MODELS.items():
        dest = root / key
        pending = missing[key]
        print(repo, "· siap" if not pending else f"· mengunduh {len(pending)} berkas", flush=True)
        for name in pending:
            try:
                fetch(
                    repo_id=repo,
                    revision=revision,
                    filename=name,
                    token=settings.hf_token or None,
                    local_dir=dest,
                    force_download=(dest / name).exists(),
                )
            except Exception:  # noqa: BLE001 - never echo authenticated Hub errors
                hint = " Periksa HF_TOKEN dan hak akses model." if key in ("sam3", "dinov3") else ""
                raise RuntimeError(
                    f"Gagal mengunduh https://huggingface.co/{repo} · {name}.{hint}"
                ) from None
            if missing_files(dest, {name: files[name]}):
                raise RuntimeError(f"Berkas {repo}/{name} belum lengkap. Jalankan kembali.")


if __name__ == "__main__":
    prepare_models(Settings())
