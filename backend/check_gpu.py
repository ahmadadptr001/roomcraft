"""Send the generated sample armchair to the configured Idol worker after an explicit CLI request."""

import argparse
import json
import time

from app.config import ROOT, Settings
from app.idol import Queue
from app.schema import Generation, Segment
from app.store import Store, key
from app.vision import Vision, sanitize


def main():
    parser = argparse.ArgumentParser(description="Uji worker Idol dengan kursi dari foto contoh.")
    parser.add_argument("--detail", choices=(65536, 262144), type=int, default=65536)
    args = parser.parse_args()
    settings = Settings()
    store = Store(settings.roomcraft_data)
    service = Queue(settings, store)
    if not service.ready():
        raise SystemExit("Server Idol belum siap. Periksa IDOL_URL, IDOL_TOKEN, dan terowongan SSH.")
    owner = key()
    data, _ = sanitize((ROOT.parent / "frontend" / "public" / "contoh-kamar.webp").read_bytes())
    photo = store.add_asset(owner, "photo", data)
    try:
        crop, *_ = Vision(settings).segment(
            Segment(photo=photo, box=(0.74, 0.49, 0.995, 0.91)), store.asset(owner, photo)[0]
        )
        mask = store.add_asset(owner, "mask", crop)
        jid = service.submit(owner, Generation(mask=mask, detail=args.detail))["id"]
        while True:
            job = service.status(owner, jid)
            if job["status"] == "failed":
                raise SystemExit(job["error"])
            if job["status"] == "ready":
                size = store.asset(owner, job["splat"])[0].stat().st_size
                print(json.dumps(dict(detail=args.detail, ply_bytes=size, **job["metrics"]), indent=2))
                break
            time.sleep(1)
    finally:
        service.pool.shutdown()
        store.clean(owner, age=0)


if __name__ == "__main__":
    main()
