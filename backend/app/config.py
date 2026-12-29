from pathlib import Path
from urllib.parse import urlsplit

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")
    roomcraft_data: Path = ROOT / "data"
    roomcraft_models: Path = ROOT / ".cache" / "models"
    roomcraft_device: str = "cpu"
    roomcraft_secure_cookie: bool = False
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    idol_url: str = ""
    idol_token: str = ""
    frontend: Path = ROOT.parent / "frontend" / "dist"

    @property
    def can_use_idol(self):
        try:
            service = urlsplit(self.idol_url)
            private = service.scheme == "http" and service.hostname in ("127.0.0.1", "localhost", "::1")
            return bool(
                len(self.idol_token) >= 24
                and service.hostname
                and not (service.username or service.password or service.query or service.fragment)
                and (service.scheme == "https" or private)
            )
        except ValueError:
            return False
