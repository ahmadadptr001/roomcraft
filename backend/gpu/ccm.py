"""Bound Mira-CCM inference batches while keeping original view and object indices."""

import shutil
from pathlib import Path

import numpy as np

from app.jobs import SceneError


def stage_batches(root, views, batch_size):
    """Split masks only. Each batch still sees the same full-resolution scene."""
    chunks = []
    for case, items in views.items():
        for offset in range(0, len(items), batch_size):
            count = min(batch_size, len(items) - offset)
            folder = root / f"{case.name}-{offset:03d}"
            source = folder / "input"
            source.mkdir(parents=True)
            shutil.copyfile(case / "input" / "scene.png", source / "scene.png")
            for i in range(count):
                shutil.copyfile(
                    case / "input" / f"mask_{offset + i:03d}.png", source / f"mask_{i:03d}.png"
                )
            chunks.append((folder, case, offset, count))
    return chunks


def combine_batches(chunks):
    """Step 5 accepts separate restored maps in original mask order."""
    for folder, case, offset, count in chunks:
        src = folder / "CCM"
        out = case / "CCM"
        out.mkdir(exist_ok=True)
        if not offset:
            # Discard incomplete combined maps left by an interrupted larger batch.
            for name in ("canonical_coord_map_restored.npy", "canonical_coord_map.npy"):
                (out / name).unlink(missing_ok=True)
            shutil.copyfile(src / "rgb_mask.png", out / "rgb_mask.png")
        with (src / "canonical_coord_map_restored.npy").open("rb") as data:
            maps = np.load(data, allow_pickle=False)
        if maps.ndim != 4 or maps.shape[:2] != (count, 3):
            raise SceneError("Jumlah peta Mira-CCM tidak sesuai dengan potongan furnitur.")
        for i in range(count):
            index = offset + i
            np.save(out / f"canonical_coord_map_restored_{index:03d}.npy", maps[i])
            for stem, ext in [("voxel_coords", "npy"), ("canonical_pcd", "ply")]:
                source = src / f"{stem}_{i:03d}.{ext}"
                if source.exists():
                    source.replace(out / f"{stem}_{index:03d}.{ext}")
        del maps


def run_ccm(root: Path, views, scripts, models, stage, batch_size=3):
    split = any(len(items) > batch_size for items in views.values())
    work = root / f"ccm-{batch_size}" if split else root
    chunks = stage_batches(work, views, batch_size) if split else []
    cases = [chunk[0] for chunk in chunks] if split else list(views)
    stage(
        "ccm",
        [
            scripts / "2_inference_CCM.py",
            "--demo_dir",
            work,
            "--ckpt_dir",
            models / "mira" / "pipeline",
            "--use_cropped_condition",
            *[arg for case in cases for arg in ("--case", case.name)],
        ],
        "Mira-Scene memetakan bentuk 3D",
        34,
    )
    if split:
        combine_batches(chunks)
    for case, items in views.items():
        files = sorted((case / "CCM").glob("voxel_coords_*.npy"))
        if [p.name for p in files] != [f"voxel_coords_{i:03d}.npy" for i in range(len(items))]:
            raise SceneError("Hasil Mira-CCM belum lengkap. Periksa potongan dan model di server.")
