"""In-process Idol inference. No secondary service or GPU endpoint is needed."""

import tempfile
import time
from pathlib import Path

from PIL import Image


class IdolEngine:
    def __init__(self, paths, lock):
        import torch
        from idol import IdolPipeline

        if not torch.cuda.is_available():
            raise RuntimeError("Pilih runtime GPU A10 dengan CUDA di ModelScope.")
        self.lock = lock
        self.pipe = IdolPipeline.from_pretrained(
            paths["idol"],
            device="cuda",
            optimize=False,
            image_encoders={"dinov3": paths["dinov3"], "flux2_vae": paths["flux2_vae"]},
        )

    def generate(self, path: Path, detail: int):
        import torch

        if detail not in (65536, 262144):
            raise ValueError("Detail model tidak tersedia.")
        with (
            self.lock,
            tempfile.TemporaryDirectory() as folder,
            Image.open(path, formats=["PNG"]) as photo,
        ):
            if max(photo.size) > 2080 or photo.mode != "RGBA":
                raise ValueError("Gunakan potongan PNG transparan.")
            target = Path(folder) / "item.ply"
            torch.cuda.synchronize()
            torch.cuda.reset_peak_memory_stats()
            started = time.perf_counter()
            with torch.inference_mode():
                result = self.pipe(photo, mode="real", num_gaussians=detail, steps=50, seed=42)
                result.save_ply(str(target))
                del result
            torch.cuda.synchronize()
            metrics = {
                "allocated_mib": torch.cuda.max_memory_allocated() // 1048576,
                "reserved_mib": torch.cuda.max_memory_reserved() // 1048576,
                "duration_ms": round((time.perf_counter() - started) * 1000),
            }
            if target.stat().st_size > 32 * 1024 * 1024:
                raise ValueError("Hasil Idol terlalu besar.")
            return target.read_bytes(), metrics
