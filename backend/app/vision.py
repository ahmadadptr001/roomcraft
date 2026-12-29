"""Local inference for SAM 2.1 Hiera Tiny and Depth Anything 3 Small."""

import io
import threading
from collections.abc import Callable

import numpy as np
from fastapi import HTTPException
from PIL import Image, ImageOps, UnidentifiedImageError

from .config import Settings
from .schema import DepthRequest, Segment

try:
    import onnxruntime as ort
except (ImportError, OSError):
    ort = None

SAM_FILES = ("encoder.onnx", "decoder.onnx")
DA3_FILE = "depth-anything-3-small.onnx"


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


def tensor(image: Image.Image, size):
    pixels = np.asarray(image.resize(size, Image.Resampling.BILINEAR), dtype=np.float32) / 255.0
    pixels -= np.array([0.485, 0.456, 0.406], dtype=np.float32)
    pixels /= np.array([0.229, 0.224, 0.225], dtype=np.float32)
    return np.ascontiguousarray(pixels.transpose(2, 0, 1))


def object_color(crop: Image.Image) -> str:
    """Estimate the finish from opaque pixels only, excluding the cutout padding."""
    sample = crop.copy()
    sample.thumbnail((160, 160), Image.Resampling.NEAREST)
    rgba = np.asarray(sample)
    pixels = rgba[rgba[..., 3] >= 128, :3]
    if not pixels.size:
        return "#a5b6ab"
    red, green, blue = np.median(pixels, axis=0).round().astype(int)
    return f"#{red:02x}{green:02x}{blue:02x}"


def projection(depth, intrinsics, extrinsics):
    """Project image points to the room plane in the coordinate system of the first view."""
    h, w = depth.shape
    y, x = np.mgrid[:h, :w]
    uv = np.stack([x, y, np.ones_like(x)], axis=-1).astype("float32")
    camera = (uv @ np.linalg.inv(intrinsics).T) * depth[..., None]
    world = (camera - extrinsics[:3, 3]) @ extrinsics[:3, :3]
    return np.stack((world[..., 0], -world[..., 2]), axis=2)


def heatmap(depth, low, high):
    # Near surfaces are warm. Distant surfaces are dark blue.
    lut = np.array([[252, 222, 154], [222, 161, 91], [79, 154, 146], [56, 90, 132], [21, 35, 65]])
    z = np.clip((depth - low) / max(1.0e-6, high - low), 0.0, 1.0) * 4.0
    rgb = np.stack([np.interp(z, np.arange(5), lut[:, i]) for i in range(3)], axis=-1)
    return encoded(Image.fromarray(rgb.astype(np.uint8)), "PNG")


def estimate_center(surface, item, room_depth):
    """Fuse the visible surface with the semantic center for objects seen from the front."""
    if item.position is None:
        return surface
    # A surface measurement is a worse approximation of the center for deep furniture.
    weight = 0.45
    if room_depth and item.object_depth:
        weight = min(weight, 0.35 * room_depth / (3 * item.object_depth))
    anchor = np.asarray(item.position)
    return anchor + (surface - anchor) * weight


class Vision:
    def __init__(self, settings: Settings, lock=None):
        self.root = settings.roomcraft_models
        self.device = settings.roomcraft_device
        self._sessions = {}
        self._embedding = None
        self._last = None
        self._lock = lock if lock is not None else threading.Lock()

    def warmup(self):
        if self.device == "cuda" and not self.cuda:
            raise RuntimeError("ONNX Runtime belum memiliki CUDAExecutionProvider.")
        with self._lock:
            for name in (*SAM_FILES, DA3_FILE):
                session = self._session(name)
                if self.device == "cuda" and "CUDAExecutionProvider" not in session.get_providers():
                    raise RuntimeError(f"CUDA tidak aktif pada {name}. Periksa driver dan cuDNN.")

    def ready(self, *names):
        return ort is not None and all((self.root / n).is_file() for n in names)

    def status(self):
        return {
            "sam": self.ready(*SAM_FILES),
            "depth": self.ready(DA3_FILE),
            "device": "cuda" if self.cuda else "cpu",
        }

    @property
    def cuda(self):
        return (
            self.device == "cuda"
            and bool(ort)
            and "CUDAExecutionProvider" in ort.get_available_providers()
        )

    def _session(self, name):
        if name not in self._sessions:
            if not self.ready(name):
                raise HTTPException(
                    503, "Model lokal belum siap. Jalankan download_models.py di backend."
                )
            options = ort.SessionOptions()
            options.intra_op_num_threads = 4
            options.inter_op_num_threads = 1
            options.enable_mem_pattern = False
            options.enable_cpu_mem_arena = False
            providers = ["CPUExecutionProvider"]
            if self.cuda:
                providers.insert(
                    0, ("CUDAExecutionProvider", {"arena_extend_strategy": "kSameAsRequested"})
                )
            self._sessions[name] = ort.InferenceSession(
                str(self.root / name), sess_options=options, providers=providers
            )
        return self._sessions[name]

    def segment(self, request: Segment, path):
        with self._lock, Image.open(path) as photo:
            if self._last != request.photo:
                session = self._session(SAM_FILES[0])
                result = session.run(None, {"image": tensor(photo, (1024, 1024))[None]})
                self._embedding = dict(zip((a.name for a in session.get_outputs()), result))
                self._last = request.photo
            coords = []
            labels = []
            if request.box:
                x, y, r, b = request.box
                coords.extend([(x, y), (r, b)])
                labels.extend([2, 3])
            for x, y, label in request.points:
                coords.append((x, y))
                labels.append(label)
            inputs = dict(
                self._embedding,
                point_coords=np.array([coords], dtype=np.float32) * 1024.0,
                point_labels=np.array([labels], dtype=np.int64),
            )
            logits, scores = self._session(SAM_FILES[1]).run(["mask_logits", "iou"], inputs)
            index = 0 if request.box or len(labels) > 1 else 1 + int(np.argmax(scores[0, 1:]))
            alpha = (
                np.asarray(
                    Image.fromarray(logits[0, index]).resize(photo.size, Image.Resampling.BILINEAR)
                )
                > 0
            )
            if alpha.sum() < 32:
                raise HTTPException(
                    422, "Furnitur belum terpisah. Buat kotak lebih rapat di sekeliling objek."
                )
            mask = Image.fromarray(alpha.astype(np.uint8) * 255)
            x1, y1, x2, y2 = mask.getbbox()
            w, h = photo.size
            part = photo.convert("RGBA")
            part.putalpha(mask)
            # Remove invisible RGB pixels as well. Source furniture is the only content sent to Idol.
            crop = part.crop((x1, y1, x2, y2))
            isolated = Image.new("RGBA", (crop.width + 8, crop.height + 8))
            isolated.alpha_composite(crop, (4, 4))
            return (
                encoded(isolated),
                [x1 / w, y1 / h, x2 / w, y2 / h],
                round(float(scores[0, index]), 3),
                object_color(crop),
            )

    def depth(self, request: DepthRequest, paths, save: Callable):
        with self._lock:
            # One multi-view call, all image coordinates are normalized to their respective rasters.
            # Bound attention memory as users add more views.
            side = 378 if len(paths) <= 3 else (308 if len(paths) <= 5 else 252)
            with Image.open(paths[0]) as first:
                ratio = np.clip(first.width / first.height, 0.55, 1.82)
            size = (
                (side, round(side / ratio / 14) * 14)
                if ratio >= 1
                else (round(side * ratio / 14) * 14, side)
            )
            batch = []
            for path in paths:
                with Image.open(path) as im:
                    batch.append(tensor(im, size))
            session = self._session(DA3_FILE)
            depth, confidence, extrinsics, intrinsics = [
                a[0]
                for a in session.run(
                    ["predicted_depth", "confidence", "extrinsics", "intrinsics"],
                    {"pixel_values": np.stack(batch)[None]},
                )
            ]
            if any(not np.isfinite(x).all() for x in (depth, confidence, extrinsics, intrinsics)):
                raise HTTPException(422, "Kedalaman belum terbaca. Coba foto lain yang lebih terang.")
            low, high = np.percentile(depth, [2, 98])
            views = []
            projections = {}
            sample = []
            for pid, d, c, k, ext in zip(request.photos, depth, confidence, intrinsics, extrinsics):
                views.append(
                    {
                        "photo": pid,
                        "map": save(heatmap(d, low, high)),
                        "intrinsics": k.tolist(),
                        "extrinsics": ext.tolist(),
                    }
                )
                try:
                    plane = projection(d, k, ext)
                except np.linalg.LinAlgError:
                    continue
                projections[pid] = plane
                sample.append(plane[c >= np.percentile(c, 20)][::16])
            placements = {}
            if sample:
                low2, high2 = np.percentile(np.concatenate(sample), [2, 98], axis=0)
                for item in request.objects:
                    if item.photo not in projections:
                        continue
                    plane = projections[item.photo]
                    h, w = plane.shape[:2]
                    x, y, r, b = item.box
                    cx = (x + r) / 2
                    cy = y + 0.68 * (b - y)
                    dx = max((r - x) * 0.15, 0.012)
                    dy = max((b - y) * 0.15, 0.012)
                    sub = plane[
                        max(0, int((cy - dy) * h)) : int((cy + dy) * h) + 1,
                        max(0, int((cx - dx) * w)) : int((cx + dx) * w) + 1,
                    ]
                    if sub.size and np.all(high2 - low2 > 1.0e-5):
                        center = np.median(sub.reshape(-1, 2), axis=0)
                        surface = np.clip((center - low2) / (high2 - low2), 0.04, 0.96)
                        placements[item.id] = (
                            estimate_center(surface, item, request.room_depth).round(4).tolist()
                        )
            return {"views": views, "placements": placements}
