"""Local persistence. Each browser has its own opaque workspace cookie."""

import json
import secrets
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from fastapi import HTTPException

from .schema import Project


def key():
    return secrets.token_hex(16)


class Store:
    def __init__(self, root: Path):
        self.base = root / "assets"
        self.base.mkdir(parents=True, exist_ok=True)
        self.path = root / "roomcraft.sqlite3"
        with self.db() as db:
            db.executescript("""
              PRAGMA journal_mode=WAL;
              CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, data TEXT NOT NULL,
                revision INTEGER NOT NULL, updated INTEGER NOT NULL
              );
              CREATE INDEX IF NOT EXISTS projects_by_owner ON projects(owner,updated DESC);
              CREATE TABLE IF NOT EXISTS assets (
                id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL
              );
              CREATE INDEX IF NOT EXISTS assets_by_owner ON assets(owner);
            """)

    @contextmanager
    def db(self):
        connection = sqlite3.connect(self.path, timeout=10)
        connection.row_factory = sqlite3.Row
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def projects(self, owner):
        with self.db() as db:
            return [
                dict(row)
                for row in db.execute(
                    """
              SELECT id, revision, updated, json_extract(data,'$.name') AS name,
              json_extract(data,'$.room.width') AS width, json_extract(data,'$.room.depth') AS depth,
              json_array_length(data,'$.items') AS count
              FROM projects WHERE owner=? ORDER BY updated DESC""",
                    (owner,),
                )
            ]

    def get(self, owner, pid):
        with self.db() as db:
            row = db.execute("SELECT * FROM projects WHERE id=? AND owner=?", (pid, owner)).fetchone()
            if row is None:
                raise HTTPException(404, "Proyek tidak ditemukan.")
            return dict(
                id=row["id"], updated=row["updated"], revision=row["revision"], **json.loads(row["data"])
            )

    def save(self, owner, project: Project, pid=None, revision=0):
        now = time.time_ns() // 1_000_000
        data = project.model_dump_json(exclude={"revision"}, exclude_none=True)
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            for item in project.items:
                for aid, kind in [(item.image, "mask"), (item.splat, "splat"), (item.mesh, "mesh")]:
                    if (
                        aid
                        and not db.execute(
                            "SELECT 1 FROM assets WHERE id=? AND owner=? AND kind=?", (aid, owner, kind)
                        ).fetchone()
                    ):
                        raise HTTPException(422, "Aset furnitur tidak tersedia di ruang kerja ini.")
            if pid:
                result = db.execute(
                    """UPDATE projects SET data=?,updated=?,revision=revision+1
                  WHERE owner=? AND id=? AND revision=?""",
                    (data, now, owner, pid, revision),
                )
                if result.rowcount == 0:
                    if not db.execute(
                        "SELECT 1 FROM projects WHERE id=? AND owner=?", (pid, owner)
                    ).fetchone():
                        raise HTTPException(404, "Proyek tidak ditemukan.")
                    raise HTTPException(
                        409,
                        "Proyek telah berubah di tab lain. Simpan sebagai salinan untuk menjaga perubahanmu.",
                    )
            else:
                pid = key()
                db.execute("INSERT INTO projects VALUES(?,?,?,?,?)", (pid, owner, data, 1, now))
        return {"id": pid, "updated": now, "revision": revision + 1}

    def delete(self, owner, pid):
        with self.db() as db:
            if not db.execute("DELETE FROM projects WHERE id=? AND owner=?", (pid, owner)).rowcount:
                raise HTTPException(404, "Proyek tidak ditemukan.")

    def add_asset(self, owner, kind, raw: bytes, aid=None):
        aid = aid or key()
        dest = self.base / aid
        dest.write_bytes(raw)
        try:
            with self.db() as db:
                db.execute("INSERT INTO assets VALUES(?,?,?,?)", (aid, owner, kind, int(time.time())))
        except Exception:
            dest.unlink(missing_ok=True)
            raise
        return aid

    def asset(self, owner, aid, kind=None):
        with self.db() as db:
            row = db.execute("SELECT * FROM assets WHERE id=? AND owner=?", (aid, owner)).fetchone()
        if row is None or (kind and row["kind"] != kind) or not (self.base / row["id"]).is_file():
            raise HTTPException(404, "Berkas tidak ditemukan.")
        return self.base / row["id"], row["kind"]

    def clean(self, owner=None, age=86400):
        """Keep referenced masks and models. Source photos are short-lived staging files."""
        with self.db() as db:
            db.execute("BEGIN IMMEDIATE")
            refs = set()
            for row in db.execute(
                "SELECT data FROM projects WHERE (? IS NULL OR owner=?)", (owner, owner)
            ):
                for item in json.loads(row["data"])["items"]:
                    refs.update((item.get("image"), item.get("splat"), item.get("mesh")))
            assets = db.execute(
                "SELECT id FROM assets WHERE created<=? AND (? IS NULL OR owner=?)",
                (int(time.time()) - age, owner, owner),
            ).fetchall()
            for row in assets:
                aid = row["id"]
                if aid not in refs:
                    (self.base / aid).unlink(missing_ok=True)
                    db.execute("DELETE FROM assets WHERE id=?", (aid,))

    def discard_generated(self, owner, ids):
        """Roll back the private assets of an unpublished result."""
        with self.db() as db:
            for aid in ids:
                if db.execute(
                    "DELETE FROM assets WHERE id=? AND owner=? AND kind IN ('mask','mesh')", (aid, owner)
                ).rowcount:
                    (self.base / aid).unlink(missing_ok=True)

    def drop_source(self, owner, aid):
        with self.db() as db:
            row = db.execute(
                "SELECT id FROM assets WHERE id=? AND owner=? AND kind IN ('photo','depth')",
                (aid, owner),
            ).fetchone()
            if row:
                db.execute("DELETE FROM assets WHERE id=?", (row["id"],))
                (self.base / row["id"]).unlink(missing_ok=True)
