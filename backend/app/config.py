from pathlib import Path
from typing import Literal

from pydantic import Field, field_validator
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
    roomcraft_mira: Literal["auto", "required", "off"] = "auto"
    roomcraft_mira_home: Path = ROOT / ".cache" / "mira"
    roomcraft_texture_size: Literal[512, 1024, 2048] = 1024
    roomcraft_stage_timeout: int = Field(default=1800, ge=30, le=43200)
    hf_token: str = ""

    @field_validator("roomcraft_texture_size", mode="before")
    @classmethod
    def texture_from_env(cls, value):
        return int(value) if isinstance(value, str) else value
