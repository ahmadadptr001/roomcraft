from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT = Path(__file__).resolve().parents[1]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT / ".env", extra="ignore")
    roomcraft_data: Path = ROOT / "data"
    roomcraft_models: Path = ROOT / ".cache" / "models"
    roomcraft_device: str = "cpu"
    roomcraft_secure_cookie: bool = False
    roomcraft_access_key: str = ""
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    roomcraft_idol: Literal["auto", "required", "off"] = "auto"
    hf_token: str = ""
