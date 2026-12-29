"""ModelScope runtime. Only the API port is exposed, and only after model checks."""

import argparse
import asyncio
import os
import re
import secrets
from contextlib import suppress
from threading import Lock

import uvicorn

from .config import Settings

PUBLIC_URL = re.compile(r"https://[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com(?=[\s/|]|$)")


def prepare(settings):
    # Import torch first to load the same CUDA and cuDNN libraries for ONNX Runtime.
    import torch

    if not torch.cuda.is_available():
        raise RuntimeError("CUDA belum siap. Pilih instance GPU A10 dan periksa nvidia-smi.")
    device = torch.cuda.get_device_properties(0)
    print(f"GPU {device.name} · {device.total_memory / 2**30:.1f} GiB", flush=True)

    from download_models import prepare_models
    from gpu.idol_service import IdolEngine

    from .main import build_app
    from .vision import Vision

    paths = prepare_models(settings)
    gate = Lock()
    vision = Vision(settings, gate)
    vision.warmup()
    print("SAM 2.1 dan Depth Anything 3 siap di CUDA.", flush=True)
    engine = None
    if paths:
        print("Memuat Idol di A10…", flush=True)
        engine = IdolEngine(paths, gate)
        print("Idol siap.", flush=True)
    else:
        print("Idol nonaktif. Studio dapat memakai katalog.", flush=True)
    if not settings.gemini_api_key:
        print("GEMINI_API_KEY belum diisi. Mode tandai sendiri tersedia.", flush=True)
    return build_app(settings, vision=vision, engine=engine)


def tunnel_environment():
    # The tunnel program doesn't need the service keys or the user's ModelScope credentials.
    keep = {
        "HOME",
        "PATH",
        "LANG",
        "TZ",
        "TMPDIR",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
        "HTTPS_PROXY",
        "NO_PROXY",
    }
    return {k: v for k, v in os.environ.items() if k in keep}


async def tunnel(binary, port, key):
    proc = await asyncio.create_subprocess_exec(
        binary,
        "tunnel",
        "--no-autoupdate",
        "--protocol",
        "http2",
        "--url",
        f"http://127.0.0.1:{port}",
        env=tunnel_environment(),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    try:
        url = None
        registered = False
        announced = False
        deadline = asyncio.get_running_loop().time() + 90
        while True:
            if not announced:
                remaining = deadline - asyncio.get_running_loop().time()
                try:
                    line = await asyncio.wait_for(proc.stdout.readline(), timeout=remaining)
                except TimeoutError:
                    raise RuntimeError(
                        "Cloudflared belum siap setelah 90 detik. Periksa koneksi keluar ke Cloudflare."
                    ) from None
            else:
                line = await proc.stdout.readline()
            if not line:
                code = await proc.wait()
                raise RuntimeError(f"Cloudflared berhenti (kode {code}). Jalankan ulang python main.py.")
            text = line.decode("utf-8", "replace")
            if announced:
                continue
            match = PUBLIC_URL.search(text)
            if match:
                url = match.group()
            if re.search(r"\bregistered tunnel connection\b", text, re.IGNORECASE):
                registered = True
            if url and registered:
                # A single setting is copied to the Vite process. The access value is never
                # transmitted as a query parameter to Cloudflare or exposed in the client bundle.
                print(
                    "\nRoomcraft siap. Salin baris berikut ke frontend/.env dan jalankan npm run dev.",
                    flush=True,
                )
                print(
                    "Nilai ini bersifat pribadi dan berubah saat backend dijalankan ulang.", flush=True
                )
                print(f"BACKEND_URL={url}?access={key}\n", flush=True)
                announced = True
    finally:
        if proc.returncode is None:
            with suppress(ProcessLookupError):
                proc.terminate()
            try:
                await asyncio.wait_for(proc.wait(), timeout=6)
            except TimeoutError:
                with suppress(ProcessLookupError):
                    proc.kill()
                await proc.wait()


async def serve(server, binary, port, key):
    api = asyncio.create_task(server.serve())
    public = None
    try:
        while not server.started:
            if api.done():
                await api
                raise RuntimeError("Backend belum siap. Periksa log startup.")
            await asyncio.sleep(0.05)
        if not binary:
            await api
            return
        print("API siap. Membuka Cloudflare Quick Tunnel…", flush=True)
        public = asyncio.create_task(tunnel(binary, port, key))
        done, _ = await asyncio.wait({api, public}, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            await task
    finally:
        server.should_exit = True
        if public is not None and not public.done():
            public.cancel()
            with suppress(asyncio.CancelledError):
                await public
        if not api.done():
            await api


def main():
    parser = argparse.ArgumentParser(
        description="Proses internal Roomcraft. Gunakan python main.py untuk memulai."
    )
    parser.add_argument("--cloudflared")
    parser.add_argument("--port", type=int, default=8077)
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    key = secrets.token_urlsafe(32) if args.cloudflared else ""
    settings = Settings(roomcraft_device="cuda", roomcraft_access_key=key)
    app = prepare(settings)
    if args.prepare_only:
        print("Pemeriksaan selesai. API dan tunnel tidak dijalankan.")
        return
    server = uvicorn.Server(
        uvicorn.Config(
            app, host="127.0.0.1", port=args.port, workers=1, access_log=False, proxy_headers=False
        )
    )
    asyncio.run(serve(server, args.cloudflared, args.port, key))


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (RuntimeError, OSError, ImportError) as exc:
        raise SystemExit(f"Backend berhenti. {exc}") from None
