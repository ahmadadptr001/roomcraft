"""Optional local benchmark inside the A10 environment. No API or tunnel is opened."""

import argparse
import json
import tempfile
from pathlib import Path
from threading import Lock

from app.config import ROOT, Settings
from app.schema import Segment
from app.vision import Vision, sanitize
from download_models import prepare_models
from gpu.idol_service import IdolEngine


def main():
    parser = argparse.ArgumentParser(description="Uji SAM dan Idol langsung pada GPU backend.")
    parser.add_argument("--detail", choices=(65536, 262144), type=int, default=65536)
    parser.add_argument("--photo", type=Path, default=ROOT.parent / "frontend/public/contoh-kamar.webp")
    parser.add_argument(
        "--box",
        nargs=4,
        type=float,
        default=[0.74, 0.49, 0.995, 0.91],
        metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"),
    )
    args = parser.parse_args()
    if not args.photo.is_file():
        parser.error("Pilih foto dengan --photo dan tentukan --box dalam skala 0 sampai 1.")
    settings = Settings(roomcraft_idol="required", roomcraft_device="cuda")
    paths = prepare_models(settings)
    lock = Lock()
    engine = IdolEngine(paths, lock)
    vision = Vision(settings, lock)
    vision.warmup()
    with tempfile.TemporaryDirectory() as folder:
        photo = Path(folder) / "input.jpg"
        photo.write_bytes(sanitize(args.photo.read_bytes())[0])
        crop, *_ = vision.segment(Segment(photo="sample", box=args.box), photo)
        mask = Path(folder) / "mask.png"
        mask.write_bytes(crop)
        output, metrics = engine.generate(mask, args.detail)
        print(json.dumps(dict(detail=args.detail, ply_bytes=len(output), **metrics), indent=2))


if __name__ == "__main__":
    main()
