import pytest
from fastapi.testclient import TestClient

from app.config import ROOT, Settings
from app.main import build_app


@pytest.fixture
def settings(tmp_path):
    # Never contact an operator's real services, even when backend/.env exists.
    return Settings(
        _env_file=None,
        roomcraft_data=tmp_path,
        roomcraft_models=ROOT / ".cache" / "models",
        roomcraft_device="cpu",
        roomcraft_secure_cookie=False,
        gemini_api_key="",
        roomcraft_access_key="",
        hf_token="",
        roomcraft_mira="off",
    )


@pytest.fixture
def client(settings):
    with TestClient(build_app(settings)) as api:
        yield api


@pytest.fixture
def sample():
    return (ROOT.parent / "frontend" / "public" / "contoh-kamar.webp").read_bytes()


@pytest.fixture
def photo(client, sample):
    r = client.post("/api/photos", files={"file": ("kamar.webp", sample, "image/webp")})
    assert r.status_code == 201
    return r.json()["id"]


@pytest.fixture
def project():
    return {
        "name": "Kamar A",
        "room": {"width": 4, "depth": 3, "height": 2.8, "floor": "#b87e6a", "wall": "#fafafa"},
        "items": [
            {
                "id": "one",
                "name": "Kursi",
                "kind": "chair",
                "x": -0.2,
                "z": 0.3,
                "w": 0.5,
                "d": 0.6,
                "h": 0.99,
                "yaw": 90,
                "color": "#ffddaa",
            }
        ],
    }
