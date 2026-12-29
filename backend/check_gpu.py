"""Operator preflight. This command never opens a public tunnel or uploads photos."""

import argparse
import os
import subprocess
import sys
from pathlib import Path

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Cek runtime GPU Roomcraft tanpa membuka port.")
    parser.add_argument(
        "--sample",
        action="store_true",
        help="Kirim foto contoh bawaan ke Gemini dan ukur penggunaan GPU untuk maksimal tiga furnitur.",
    )
    args = parser.parse_args()
    base = Path(__file__).resolve().parent
    env = dict(os.environ, ROOMCRAFT_MIRA="required")
    mode = "--sample" if args.sample else "--prepare-only"
    raise SystemExit(
        subprocess.call([sys.executable, str(base / "main.py"), mode, "--no-tunnel"], env=env)
    )
