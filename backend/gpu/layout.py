"""Convert Mira-Scene's solved floor frame into movable objects in Roomcraft metres."""

import json
import math
import struct

import numpy as np

from app.jobs import SceneError
from app.store import key

# Upstream first aligns a canonical Y-up glTF to CCM's Z-up space in load_instance_glbs.
GLB_TO_CCM = np.array([[1, 0, 0, 0], [0, 0, -1, 0], [0, 1, 0, 0], [0, 0, 0, 1]], dtype=float)


def mesh_bounds(path):
    try:
        return _mesh_bounds(path)
    except (KeyError, IndexError, TypeError, ValueError, OSError, struct.error) as exc:
        raise SceneError("Model GLB hasil Mira-Scene rusak atau tidak lengkap.") from exc


def _mesh_bounds(path):
    """Inspect the standalone binary exported by o-voxel without decoding its textures."""
    size = path.stat().st_size
    if not 28 <= size <= 64 * 1024**2:
        raise SceneError("Ukuran model 3D di luar batas. Kurangi detail tekstur.")
    with path.open("rb") as src:
        magic, version, total, length, kind = struct.unpack("<4sIII4s", src.read(20))
        if (magic, version, total, kind) != (b"glTF", 2, size, b"JSON") or not 0 < length < min(
            size - 20, 4 * 1024**2
        ):
            raise SceneError("Berkas GLB hasil Mira-Scene rusak.")
        data = json.loads(src.read(length))
        if any("uri" in obj for obj in data.get("images", []) + data.get("buffers", [])):
            raise SceneError("Model harus menyertakan seluruh tekstur di dalam GLB.")
        binary, kind = struct.unpack("<I4s", src.read(8))
        if kind != b"BIN\x00" or binary + 28 + length != size:
            raise SceneError("Data geometri GLB tidak lengkap.")
    positions = [
        data["accessors"][p["attributes"]["POSITION"]] for m in data["meshes"] for p in m["primitives"]
    ]
    lower = np.min([p["min"] for p in positions], axis=0)
    upper = np.max([p["max"] for p in positions], axis=0)
    if lower.shape != (3,) or not np.isfinite([lower, upper]).all() or np.any(upper <= lower):
        raise SceneError("Mira-Scene menghasilkan geometri tanpa volume.")
    return (lower + upper) / 2, upper - lower


def solved_pose(matrix, center, size):
    raw = np.asarray(matrix, dtype=float)
    if raw.shape != (4, 4) or not np.isfinite(raw).all():
        raise ValueError("Invalid floor transform")
    aligned = raw @ GLB_TO_CCM
    point = (aligned @ np.append(center, 1))[[0, 2]]
    scaled = size * np.linalg.norm(aligned[:3, :3], axis=0)
    facing = math.atan2(aligned[0, 2], aligned[2, 2])
    return point, scaled, facing


def register(points, targets):
    """Best yaw and translation from this camera's floor to the common multi-photo plan."""
    a, b = np.array(points), np.array(targets)
    ac, bc = a - a.mean(axis=0), b - b.mean(axis=0)
    cross = (ac[:, 1] * bc[:, 0] - ac[:, 0] * bc[:, 1]).sum()
    dot = (ac * bc).sum()
    rotation = math.atan2(cross, dot) if math.hypot(dot, cross) > 0.03 else 0
    c, s = math.cos(rotation), math.sin(rotation)
    calibrated = ac @ np.array([[c, -s], [s, c]]) + b.mean(axis=0)
    # Secondary views may have a different scale. Keep a bad registration near its anchor.
    return b + np.clip(calibrated - b, -0.65, 0.65), rotation


def place_view(case, detections, room):
    report = case / "scene" / "trellis2" / "moge2_depth" / "scene_optimization.json"
    solved = json.loads(report.read_text(encoding="utf8"))["objects"] if report.exists() else []
    if solved and len(solved) != len(detections):
        raise ValueError("Mira-Scene instance mismatch")
    anchors, poses, results = [], [], []
    for index, det in enumerate(detections):
        path = case / "mesh" / "trellis2" / f"{index:03d}.glb"
        center, size = mesh_bounds(path)
        anchors.append(
            [(det["position"][0] - 0.5) * room.width, (det["position"][1] - 0.5) * room.depth]
        )
        if solved:
            if solved[index]["id"] != f"object_{index:03d}":
                raise ValueError("Mira-Scene object order mismatch")
            poses.append(solved_pose(solved[index]["transforms"]["final_floor"], center, size))
        results.append(
            {
                "id": key(),
                "mesh": path,
                "image": case / "cuts" / f"{index:03d}.png",
                "name": det["name"],
                "kind": det["kind"],
                "color": det["color"],
            }
        )
    points, angle = register([p[0] for p in poses], anchors) if poses else (anchors, 0)
    for index, item in enumerate(results):
        det = detections[index]
        dims = np.asarray(det["dimensions"])
        yaw = det["yaw"]
        if poses:
            _, measured, heading = poses[index]
            # Use solved metric dimensions when plausible. A corrupted depth estimate
            # must never produce a full-room-sized bedside table.
            ratio = measured / dims
            if np.all((ratio > 0.32) & (ratio < 2.5)) and 0.45 < max(measured) / max(dims) < 2:
                dims = measured
            if len(poses) > 1:
                yaw = math.degrees(heading + angle) % 360
        w, h, d = np.clip(dims, 0.05, [room.width, room.height, room.depth])
        if item["kind"] == "rug":
            h = 0.05
        s, c = abs(math.sin(math.radians(yaw))), abs(math.cos(math.radians(yaw)))
        scale = min(1, room.width / (w * c + d * s), room.depth / (d * c + w * s))
        w, d = max(0.05, w * scale), max(0.05, d * scale)
        bounds = np.maximum(0, [(room.width - w * c - d * s) / 2, (room.depth - w * s - d * c) / 2])
        x, z = np.clip(points[index], -bounds, bounds)
        item.update(
            lift=round(float(np.clip(det.get("lift", 0), 0, room.height - h)), 3),
            x=round(float(x), 3),
            z=round(float(z), 3),
            yaw=round(yaw, 2) % 360,
            w=round(float(w), 3),
            h=round(float(h), 3),
            d=round(float(d), 3),
        )
    return results


def rest_on_surfaces(parts, detections, room):
    """Place children after matching all views. Keep each resulting mesh independently editable."""
    by_index = {
        det["instance"]: (det, part)
        for part, det in zip(parts, detections, strict=True)
        if "instance" in det
    }
    for index, (det, part) in sorted(by_index.items()):
        supporter = det.get("support", -1)
        if supporter not in by_index or supporter >= index:
            continue
        _, base = by_index[supporter]
        lift = base["lift"] + base["h"]
        if base["kind"] == "rug" or lift + part["h"] > room.height:
            continue
        yaw = math.radians(base["yaw"])
        c, s = math.cos(yaw), math.sin(yaw)
        dx, dz = part["x"] - base["x"], part["z"] - base["z"]
        u, v = dx * c - dz * s, dx * s + dz * c
        # Do not teleport a mask across a room if the predicted relationship is implausible.
        if abs(u) > base["w"] / 2 + 0.35 or abs(v) > base["d"] / 2 + 0.35:
            continue
        angle = math.radians(part["yaw"] - base["yaw"])
        a, b = abs(math.cos(angle)), abs(math.sin(angle))
        free_x = (base["w"] - a * part["w"] - b * part["d"]) / 2
        free_z = (base["d"] - a * part["d"] - b * part["w"]) / 2
        if min(free_x, free_z) < -0.025:
            continue
        u = float(np.clip(u, -max(0, free_x), max(0, free_x)))
        v = float(np.clip(v, -max(0, free_z), max(0, free_z)))
        part.update(
            x=round(base["x"] + u * c + v * s, 3),
            z=round(base["z"] - u * s + v * c, 3),
            lift=round(lift, 3),
        )
