"""One in-process queue for the A10. Persist only completed outputs."""

import logging
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from time import monotonic

from fastapi import HTTPException

from .store import key

logger = logging.getLogger("roomcraft")


class Queue:
    def __init__(self, store, engine=None):
        self.engine = engine
        self.store = store
        self.jobs = {}
        self.guard = Lock()
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="idol")

    def ready(self):
        return self.engine is not None

    def submit(self, owner, request):
        if not self.ready():
            raise HTTPException(503, "Idol belum siap di backend. Gunakan model katalog dahulu.")
        path, _ = self.store.asset(owner, request.mask, "mask")
        with self.guard:
            now = monotonic()
            self.jobs = {
                k: j
                for k, j in self.jobs.items()
                if now - j["time"] < 3600 or j["status"] in ("queued", "running")
            }
            active = 0
            for job in self.jobs.values():
                if job["owner"] == owner and job["request"] == request and job["status"] != "failed":
                    return {"id": job["id"]}
                active += job["status"] in ("queued", "running")
            if active >= 32:
                raise HTTPException(429, "Antrean GPU penuh. Coba lagi sesaat lagi.")
            jid = key()
            self.jobs[jid] = {
                "id": jid,
                "owner": owner,
                "status": "queued",
                "time": now,
                "request": request,
            }
        self.pool.submit(self.run, jid, path)
        return {"id": jid}

    def run(self, jid, path):
        with self.guard:
            job = self.jobs[jid]
            job["status"] = "running"
        try:
            data, metrics = self.engine.generate(path, job["request"].detail)
            if not data.startswith(b"ply") or b"end_header" not in data[:4096]:
                raise ValueError("Invalid PLY")
            aid = self.store.add_asset(job["owner"], "splat", data)
            with self.guard:
                job.update(status="ready", splat=aid, metrics=metrics, time=monotonic())
        except Exception as exc:
            # A failed SDK call must leave a terminal state for the polling browser.
            logger.exception("Idol gagal memproses objek (%s)", type(exc).__name__)
            with self.guard:
                job.update(
                    status="failed",
                    error="Generasi gagal. Periksa Idol di backend lalu coba lagi.",
                    time=monotonic(),
                )

    def status(self, owner, jid):
        with self.guard:
            job = self.jobs.get(jid)
            if not job or job["owner"] != owner:
                raise HTTPException(404, "Tugas tidak ditemukan atau kedaluwarsa.")
            return {k: v for k, v in job.items() if k not in {"owner", "request", "time"}}
