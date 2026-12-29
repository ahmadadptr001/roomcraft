"""Local Playwright fixture. Exercise the real queue, project store and binary asset downloads."""

import json
import os
import struct
from pathlib import Path
from unittest.mock import patch

from PIL import Image

from app import gemini
from app.config import Settings
from app.main import build_app
from app.schema import Room
from app.vision import encoded


def glb():
    # Magenta cube with no external dependencies. This color is absent from the catalog.
    positions = struct.pack("<24f", *(k for n in range(8) for k in (n & 1, n >> 1 & 1, n >> 2)))
    indices = bytes(
        [
            0,
            2,
            3,
            0,
            3,
            1,
            4,
            5,
            7,
            4,
            7,
            6,
            0,
            4,
            6,
            0,
            6,
            2,
            1,
            3,
            7,
            1,
            7,
            5,
            0,
            1,
            5,
            0,
            5,
            4,
            2,
            6,
            7,
            2,
            7,
            3,
        ]
    )
    # Match the embedded EXT_texture_webp textures exported by TRELLIS.2.
    uvs = struct.pack("<16f", *(v for n in range(8) for v in (n & 1, n >> 1 & 1)))
    texture = encoded(Image.new("RGB", (8, 8), "magenta"), "WEBP", lossless=True)
    binary = positions + indices + uvs + texture
    binary += b"\0" * (-len(binary) % 4)
    doc = {
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [
            {
                "primitives": [
                    {"attributes": {"POSITION": 0, "TEXCOORD_0": 2}, "indices": 1, "material": 0}
                ]
            }
        ],
        "extensionsUsed": ["EXT_texture_webp"],
        "extensionsRequired": ["EXT_texture_webp"],
        "textures": [{"extensions": {"EXT_texture_webp": {"source": 0}}}],
        "images": [{"mimeType": "image/webp", "bufferView": 3}],
        "materials": [
            {
                "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0},
                "emissiveFactor": [1, 1, 1],
                "emissiveTexture": {"index": 0},
            }
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": 8,
                "type": "VEC3",
                "min": [0, 0, 0],
                "max": [1, 1, 1],
            },
            {"bufferView": 1, "componentType": 5121, "count": 36, "type": "SCALAR"},
            {"bufferView": 2, "componentType": 5126, "count": 8, "type": "VEC2"},
        ],
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": [
            {"buffer": 0, "byteLength": len(positions)},
            {"buffer": 0, "byteOffset": len(positions), "byteLength": len(indices)},
            {"buffer": 0, "byteOffset": len(positions + indices), "byteLength": len(uvs)},
            {"buffer": 0, "byteOffset": len(positions + indices + uvs), "byteLength": len(texture)},
        ],
    }
    raw = json.dumps(doc).encode()
    raw += b" " * (-len(raw) % 4)
    head = struct.pack("<4sIII4s", b"glTF", 2, 28 + len(raw) + len(binary), len(raw), b"JSON")
    return head + raw + struct.pack("<I4s", len(binary), b"BIN\0") + binary


def analyze(_settings, request, paths):
    room = Room(
        width=request.width or 5,
        depth=request.depth or 4,
        height=request.height or 2.7,
        wall="#efe4db",
        floor="#c3976c",
        decor=False,
    )
    return room, [{"name": "Kursi foto"}, {"name": "Lemari foto"}]


class Engine:
    def reconstruct(self, paths, room, items, folder, report, stop):
        report("Menyusun dua furnitur", 73, 15488)
        mesh, image = Path(folder) / "test.glb", Path(folder) / "test.png"
        mesh.write_bytes(glb())
        Image.new("RGB", (64, 64), "magenta").save(image)
        return [
            {
                **item,
                "id": f"object{n}",
                "kind": "wardrobe" if n else "chair",
                "x": 1.4 * n,
                "z": -n,
                "yaw": 0,
                "w": 0.9,
                "h": 1.95 if n else 1.55,
                "d": 0.6,
                "color": "#bebebe",
                "mesh": mesh,
                "image": image,
            }
            for n, item in enumerate(items)
        ], []


def build():
    settings = Settings(
        _env_file=None, roomcraft_data=os.environ["ROOMCRAFT_DATA"], gemini_api_key="test"
    )
    patch.object(gemini, "analyze", analyze).start()
    return build_app(settings, engine=Engine())
