"""A bounded per-server queue with a single consumer. No CUDA dependency in the web API."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from time import monotonic

import httpx
from fastapi import HTTPException

from .store import key


class Queue:
    def __init__(self, settings, store):
        self.settings = settings
        self.store = store
        self.jobs = {}
        self.guard = Lock()
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="idol")

    def headers(self):
        return {"Authorization": "Bearer " + self.settings.idol_token}

    def ready(self):
        if not self.settings.can_use_idol:
            return False
        try:
            r = httpx.get(
                self.settings.idol_url.rstrip("/") + "/health", headers=self.headers(), timeout=3
            )
            return r.is_success and r.json().get("ready") is True
        except (httpx.HTTPError, ValueError, AttributeError):
            return False

    def submit(self, owner, request):
        if not self.settings.can_use_idol:
            raise HTTPException(503, "Worker Idol belum terhubung. Gunakan model katalog dahulu.")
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
            data = bytearray()
            with (
                path.open("rb") as handle,
                httpx.stream(
                    "POST",
                    self.settings.idol_url.rstrip("/") + "/generate",
                    headers=self.headers(),
                    files={"file": ("object.png", handle, "image/png")},
                    data={"detail": str(job["request"].detail)},
                    timeout=600,
                ) as r,
            ):
                r.raise_for_status()
                metrics = {}
                for header, name in [
                    ("X-Idol-Allocated-MiB", "allocated_mib"),
                    ("X-Idol-Reserved-MiB", "reserved_mib"),
                    ("X-Idol-Time-Ms", "duration_ms"),
                ]:
                    value = r.headers.get(header, "")
                    if value.isdecimal() and len(value) <= 10:
                        metrics[name] = int(value)
                for chunk in r.iter_bytes(1_048_576):
                    data.extend(chunk)
                    if len(data) > 32 * 1024 * 1024:
                        raise ValueError("Invalid file")
            if not data.startswith(b"ply") or b"end_header" not in data[:4096]:
                raise ValueError("Invalid PLY")
            aid = self.store.add_asset(job["owner"], "splat", bytes(data))
            with self.guard:
                job.update(status="ready", splat=aid, metrics=metrics, time=monotonic())
        except (httpx.HTTPError, OSError, ValueError, sqlite3.Error):
            with self.guard:
                job.update(
                    status="failed",
                    error="Generasi gagal. Periksa layanan Idol dan coba lagi.",
                    time=monotonic(),
                )

    def status(self, owner, jid):
        with self.guard:
            job = self.jobs.get(jid)
            if not job or job["owner"] != owner:
                raise HTTPException(404, "Tugas tidak ditemukan atau kedaluwarsa.")
            return {k: v for k, v in job.items() if k not in {"owner", "request", "time"}}
