"""Run on the A10 only. Bind to loopback and reach through SSH, or use a TLS proxy."""

import os
import secrets
import tempfile
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import Depends, FastAPI, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response
from PIL import Image

guard = threading.Lock()


def check(authorization: str = Header(default="")):
    token = os.environ.get("IDOL_TOKEN", "")
    if len(token) < 24 or not secrets.compare_digest(authorization, "Bearer " + token):
        raise HTTPException(401, "Akses ditolak.")


@asynccontextmanager
async def boot(app):
    if len(os.getenv("IDOL_TOKEN", "")) < 24:
        raise RuntimeError("Set IDOL_TOKEN terlebih dahulu (minimal 24 karakter).")
    import torch
    from idol import IdolPipeline

    if not torch.cuda.is_available():
        raise RuntimeError("Worker membutuhkan GPU CUDA.")
    app.state.pipe = IdolPipeline.from_pretrained("speridlabs/idol", device="cuda", optimize=False)
    yield
    del app.state.pipe


app = FastAPI(title="Roomcraft • Idol", dependencies=[Depends(check)], lifespan=boot)


@app.get("/health")
def health():
    return {"ready": hasattr(app.state, "pipe")}


@app.post("/generate")
def generate(file: UploadFile, detail: int = Form(65536)):
    if detail not in (65536, 262144) or (file.size or 0) > 16 * 1024 * 1024:
        raise HTTPException(422, "Detail atau ukuran objek tidak sesuai.")
    with guard, tempfile.TemporaryDirectory() as folder:
        import torch

        with Image.open(file.file, formats=["PNG"]) as photo:
            if max(photo.size) > 2080 or photo.mode != "RGBA":
                raise HTTPException(422, "Gunakan potongan PNG transparan.")
            target = Path(folder) / "item.ply"
            torch.cuda.synchronize()
            torch.cuda.reset_peak_memory_stats()
            started = time.perf_counter()
            with torch.inference_mode():
                result = app.state.pipe(photo, mode="real", num_gaussians=detail, steps=50, seed=42)
                result.save_ply(str(target))
                del result
            torch.cuda.synchronize()
            metrics = {
                "X-Idol-Allocated-MiB": str(torch.cuda.max_memory_allocated() // 1048576),
                "X-Idol-Reserved-MiB": str(torch.cuda.max_memory_reserved() // 1048576),
                "X-Idol-Time-Ms": str(round((time.perf_counter() - started) * 1000)),
            }
        return Response(
            content=target.read_bytes(), media_type="application/octet-stream", headers=metrics
        )
