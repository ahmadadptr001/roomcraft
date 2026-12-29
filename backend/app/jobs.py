"""Serialize whole-room jobs. Only a completed, validated room enters the project list."""

import logging
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from threading import Event, Lock

from fastapi import HTTPException

from . import gemini
from .schema import Project
from .store import key

log = logging.getLogger("roomcraft")


class SceneError(Exception):
    """Public, redacted status message produced by a stage."""


class Cancelled(Exception):
    pass


class SceneQueue:
    def __init__(self, settings, store, engine=None):
        self.settings = settings
        self.store = store
        self.engine = engine
        self.jobs = {}
        self.guard = Lock()
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="mira")

    def submit(self, owner, request):
        if not self.engine or not self.settings.gemini_api_key:
            raise HTTPException(
                503, "Gemini dan Mira-Scene harus siap di backend untuk membuat ruangan."
            )
        with self.guard:
            now = time.monotonic()
            self.jobs = {
                k: v for k, v in self.jobs.items() if not v.get("end") or now - v["end"] < 86400
            }
            active = 0
            for job in self.jobs.values():
                if (
                    job["owner"] == owner
                    and job["request"] == request
                    and job["status"] not in ("failed", "cancelled")
                ):
                    return {"id": job["id"]}
                active += job["status"] in ("running", "queued")
            if active >= 8:
                raise HTTPException(429, "Antrean GPU penuh. Coba lagi nanti.")
            paths = [self.store.asset(owner, photo, "photo")[0] for photo in request.photos]
            jid = key()
            self.jobs[jid] = {
                "id": jid,
                "owner": owner,
                "request": request,
                "cancel": Event(),
                "status": "queued",
                "stage": "Menunggu giliran GPU",
                "progress": 0,
                "peak_mib": 0,
                "duration_ms": 0,
            }
            self.pool.submit(self.run, jid, paths)
            return {"id": jid}

    def _job(self, owner, jid):
        job = self.jobs.get(jid)
        if not job or owner != job["owner"]:
            raise HTTPException(404, "Tugas tidak ditemukan atau kedaluwarsa.")
        return job

    def status(self, owner, jid):
        with self.guard:
            job = self._job(owner, jid)
            return {k: v for k, v in job.items() if k not in {"owner", "cancel", "request", "end"}}

    def cancel(self, owner, jid):
        with self.guard:
            job = self._job(owner, jid)
            if job["status"] in ("queued", "running"):
                job["cancel"].set()
                job["stage"] = "Menghentikan proses"
                if job["status"] == "queued":
                    job.update(status="cancelled", end=time.monotonic())
            return {"status": job["status"]}

    def run(self, jid, paths):
        with self.guard:
            job = self.jobs.get(jid)
            if not job or job["cancel"].is_set():
                return
            job["status"] = "running"
        start = time.monotonic()
        owner, request, stop = job["owner"], job["request"], job["cancel"]
        created = []

        def report(stage, progress, peak_mib=0):
            if stop.is_set():
                raise Cancelled()
            with self.guard:
                job.update(
                    stage=stage,
                    progress=progress,
                    peak_mib=max(job["peak_mib"], peak_mib),
                    duration_ms=int(1000 * (time.monotonic() - start)),
                )

        try:
            report("Gemini membaca ruangan", 3)
            room, detections = gemini.analyze(self.settings, request, paths)
            if not detections:
                raise SceneError(
                    "Belum ada furnitur yang terdeteksi. Pilih foto yang memperlihatkan isi ruangan."
                )
            report("Menyiapkan rekonstruksi", 8)
            with tempfile.TemporaryDirectory(dir=self.store.base.parent, prefix="mira-") as folder:
                parts, warnings = self.engine.reconstruct(
                    dict(zip(request.photos, paths, strict=True)), room, detections, folder, report, stop
                )
                if not parts:
                    raise SceneError("Ruangan belum berhasil dibuat. Coba foto dari sudut lain.")
                report("Menyimpan furnitur", 98)
                items = []
                for part in parts:
                    item = part.copy()
                    for field, kind in (("image", "mask"), ("mesh", "mesh")):
                        aid = self.store.add_asset(owner, kind, item[field].read_bytes())
                        created.append(aid)
                        item[field] = aid
                    items.append(item)
                project = Project(name=request.name, room=room, items=items)
                with self.guard:
                    if stop.is_set():
                        raise Cancelled()
                    stamp = self.store.save(owner, project)
                    job.update(
                        status="ready",
                        progress=100,
                        stage="Ruangan siap",
                        project_id=stamp["id"],
                        warnings=warnings,
                        count=len(items),
                    )
            for photo in request.photos:
                self.store.drop_source(owner, photo)
        except Exception as exc:  # noqa: BLE001 - never leave a polling client stuck after a worker failure
            if job["status"] != "ready":
                if isinstance(exc, SceneError):
                    message = str(exc)
                elif isinstance(exc, HTTPException):
                    message = exc.detail
                else:
                    message = "Rekonstruksi gagal. Periksa log Mira-Scene di backend."
                    log.error("Rekonstruksi gagal pada %s (%s)", job["stage"], type(exc).__name__)
                with self.guard:
                    if stop.is_set() or isinstance(exc, Cancelled):
                        job.update(status="cancelled", stage="Dibatalkan")
                    else:
                        job.update(status="failed", error=message)
                self.store.discard_generated(owner, created)
        finally:
            with self.guard:
                job.update(end=time.monotonic(), duration_ms=int(1000 * (time.monotonic() - start)))

    def close(self):
        with self.guard:
            for job in self.jobs.values():
                job["cancel"].set()
        self.pool.shutdown(wait=False, cancel_futures=True)
