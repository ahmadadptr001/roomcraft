"""Strip metadata, bound dimensions, and normalize the image before analysis."""

import io

from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError


def encoded(image: Image.Image, kind="PNG", **params):
    output = io.BytesIO()
    image.save(output, kind, **params)
    return output.getvalue()


def sanitize(raw: bytes):
    """Normalize orientation, limit decode dimensions and strip all location metadata."""
    try:
        with Image.open(io.BytesIO(raw), formats=["JPEG", "PNG", "WEBP"]) as src:
            w, h = src.size
            if min(w, h) < 64 or w * h > 36_000_000 or max(w, h) > 12000 or max(w, h) / min(w, h) > 6:
                raise HTTPException(
                    422, "Gunakan foto 64 piksel hingga 36 MP dengan rasio maksimal 6:1."
                )
            if getattr(src, "is_animated", False):
                raise HTTPException(422, "Pilih foto diam.")
            src.draft("RGB", (2400, 2400))
            image = ImageOps.exif_transpose(src).convert("RGB")
            image.thumbnail((2048, 2048), Image.Resampling.LANCZOS)
            image.info.clear()
            return encoded(image, "JPEG", quality=92), image.size
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError, SyntaxError):
        raise HTTPException(
            422, "Foto rusak atau format tidak didukung. Gunakan JPG, PNG, atau WebP."
        ) from None
