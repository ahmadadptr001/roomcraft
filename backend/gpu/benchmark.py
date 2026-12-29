"""Opt-in A10 sample run with the bundled demonstration photo, never a user's room."""

import tempfile
import time
from pathlib import Path
from threading import Event

from fastapi import HTTPException

from app import gemini
from app.config import ROOT, Settings
from app.jobs import SceneError
from app.schema import Reconstruction
from app.vision import sanitize

from .setup import prepare_mira

SAMPLE = ROOT.parent / "frontend" / "public" / "contoh-kamar.webp"


def benchmark(settings):
    if not settings.gemini_api_key:
        raise RuntimeError("Lengkapi GEMINI_API_KEY di backend/.env untuk uji foto contoh.")
    if not SAMPLE.is_file():
        raise RuntimeError("Foto contoh tidak ditemukan. Gunakan repo lengkap dengan frontend/public.")
    engine = prepare_mira(settings)
    if not engine:
        raise RuntimeError("GPU belum siap.")

    peaks = {}
    start = time.monotonic()

    def report(stage, percent, peak_mib=0):
        if stage not in peaks:
            print(f"{percent:3}% · {stage}", flush=True)
        peaks[stage] = max(peaks.get(stage, 0), peak_mib)

    def area(item):
        x0, y0, x1, y1 = item["box"]
        return (x1 - x0) * (y1 - y0)

    try:
        with tempfile.TemporaryDirectory(prefix="roomcraft-sample-") as folder:
            source = Path(folder) / "sample.jpg"
            source.write_bytes(sanitize(SAMPLE.read_bytes())[0])
            report("Gemini membaca satu foto contoh", 3)
            data = Reconstruction(photos=["sample"], consent=True)
            room, items = gemini.analyze(settings, data, [source])
            if not items:
                raise SceneError("Gemini tidak mendeteksi furnitur pada foto contoh.")
            parts, warnings = engine.reconstruct(
                {"sample": source},
                room,
                sorted(items, key=area, reverse=True)[:3],
                folder,
                report,
                Event(),
            )
            if not parts:
                raise SceneError("Tidak ada furnitur yang berhasil dibentuk.")
            for warning in warnings:
                print(warning)
            print(f"100% · {len(parts)} model 3D berhasil dibuat. Berkas uji akan dihapus.")
    finally:
        print(f"Durasi inferensi {time.monotonic() - start:.1f} detik.")
        for stage, peak in peaks.items():
            if peak:
                print(f"{peak / 1024:.2f} GiB · {stage}")
        highest = max(peaks.values(), default=0)
        print(
            f"Sampel puncak seluruh GPU {highest / 1024:.2f} GiB."
            if highest
            else "Tidak ada sampel VRAM."
        )


if __name__ == "__main__":
    try:
        benchmark(Settings(roomcraft_mira="required", roomcraft_device="cuda"))
    except (HTTPException, SceneError, OSError, RuntimeError) as exc:
        message = exc.detail if isinstance(exc, HTTPException) else str(exc)
        raise SystemExit(f"Uji gagal. {message}") from None
