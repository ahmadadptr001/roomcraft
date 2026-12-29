import asyncio
import hashlib
import secrets
from contextlib import asynccontextmanager, suppress
from urllib.parse import urlparse

from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from starlette.concurrency import run_in_threadpool

from . import gemini
from .config import Settings
from .idol import Queue
from .schema import Analysis, DepthRequest, Generation, Project, ProjectUpdate, Segment
from .store import Store
from .vision import Vision, sanitize


def build_app(settings: Settings | None = None, *, vision=None, engine=None):
    settings = settings or Settings()
    store = Store(settings.roomcraft_data)
    vision = vision or Vision(settings)
    idol = Queue(store, engine)
    access = settings.roomcraft_access_key

    async def purge_staged():
        while True:
            await run_in_threadpool(store.clean)
            await asyncio.sleep(3600)

    @asynccontextmanager
    async def lifespan(api):
        task = asyncio.create_task(purge_staged())
        try:
            yield
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
            idol.pool.shutdown(wait=False, cancel_futures=True)

    api = FastAPI(
        title="Roomcraft",
        version="0.2.0",
        lifespan=lifespan,
        openapi_url=None if access else "/openapi.json",
    )
    api.state.vision = vision
    api.state.store = store
    api.state.idol = idol

    @api.middleware("http")
    async def workspace(request: Request, call_next):
        if not request.url.path.startswith("/api/"):
            return await call_next(request)
        if request.url.path == "/api/health":
            return await call_next(request)
        if access and not secrets.compare_digest(
            request.headers.get("authorization", "").encode(), ("Bearer " + access).encode()
        ):
            return JSONResponse(
                {"detail": "Akses sudah berubah. Perbarui BACKEND_URL di frontend."}, status_code=401
            )
        if request.method not in ("GET", "HEAD", "OPTIONS"):
            origin = request.headers.get("origin")
            if origin and urlparse(origin).netloc != request.headers.get("host"):
                return JSONResponse({"detail": "Permintaan lintas situs ditolak."}, status_code=403)
            size = request.headers.get("content-length", "0")
            if not size.isdecimal() or int(size) > 13 * 1024 * 1024:
                return JSONResponse({"detail": "Ukuran unggahan maksimal 12 MB."}, status_code=413)
        session = request.cookies.get("rc_space")
        new = not session or len(session) != 43
        if new:
            session = secrets.token_urlsafe(32)
        request.state.owner = hashlib.sha256(session.encode()).hexdigest()
        response = await call_next(request)
        if new:
            response.set_cookie(
                "rc_space",
                session,
                httponly=True,
                secure=settings.roomcraft_secure_cookie,
                samesite="lax",
                max_age=31_536_000,
            )
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @api.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse(
            {"detail": "Isian belum valid. Periksa nama, ukuran, atau area pilihan."}, status_code=422
        )

    @api.get("/api/health")
    def health():
        return {"ok": True}

    @api.get("/api/status")
    def status():
        return {**vision.status(), "gemini": bool(settings.gemini_api_key), "idol": idol.ready()}

    @api.get("/api/projects")
    def projects(request: Request):
        return store.projects(request.state.owner)

    @api.post("/api/projects", status_code=201)
    def create(request: Request, data: Project):
        return store.save(request.state.owner, data)

    @api.get("/api/projects/{pid}")
    def get_project(request: Request, pid: str):
        return store.get(request.state.owner, pid)

    @api.put("/api/projects/{pid}")
    def update(request: Request, pid: str, data: ProjectUpdate):
        return store.save(request.state.owner, data, pid, data.revision)

    @api.delete("/api/projects/{pid}")
    def delete(request: Request, pid: str):
        store.delete(request.state.owner, pid)
        return {"ok": True}

    @api.post("/api/photos", status_code=201)
    def photo(request: Request, file: UploadFile):
        raw = file.file.read(12 * 1024 * 1024 + 1)
        if len(raw) > 12 * 1024 * 1024:
            raise HTTPException(413, "Ukuran foto maksimal 12 MB.")
        clean, (w, h) = sanitize(raw)
        aid = store.add_asset(request.state.owner, "photo", clean)
        return {"id": aid, "width": w, "height": h}

    @api.get("/api/assets/{aid}")
    def asset(request: Request, aid: str):
        path, kind = store.asset(request.state.owner, aid)
        return FileResponse(
            path,
            media_type={
                "photo": "image/jpeg",
                "mask": "image/png",
                "depth": "image/png",
                "splat": "application/octet-stream",
            }[kind],
        )

    @api.delete("/api/assets/{aid}")
    def discard(request: Request, aid: str):
        store.drop_source(request.state.owner, aid)
        return {"ok": True}

    @api.post("/api/analyze")
    def analyze(request: Request, data: Analysis):
        paths = [store.asset(request.state.owner, id, "photo")[0] for id in data.photos]
        return gemini.analyze(settings, data, paths)

    @api.post("/api/segment")
    def segment(request: Request, data: Segment):
        owner = request.state.owner
        file, _ = store.asset(owner, data.photo, "photo")
        raw, box, score, color = vision.segment(data, file)
        return {"mask": store.add_asset(owner, "mask", raw), "box": box, "score": score, "color": color}

    @api.post("/api/depth")
    def depth(request: Request, data: DepthRequest):
        owner = request.state.owner
        paths = [store.asset(owner, id, "photo")[0] for id in data.photos]
        return vision.depth(data, paths, lambda image: store.add_asset(owner, "depth", image))

    @api.post("/api/generate", status_code=202)
    def generate(request: Request, data: Generation):
        return idol.submit(request.state.owner, data)

    @api.get("/api/jobs/{jid}")
    def progress(request: Request, jid: str):
        return idol.status(request.state.owner, jid)

    return api
