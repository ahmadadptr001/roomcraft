"""Contracts shared by the editor, photo workflow, and GPU queue."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

ID = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
Color = Annotated[str, Field(pattern=r"^#[a-fA-F0-9]{6}$")]
Size = Annotated[float, Field(ge=0.05, le=30)]
Kind = Literal[
    "bed",
    "wardrobe",
    "desk",
    "chair",
    "sofa",
    "armchair",
    "plant",
    "lamp",
    "rug",
    "table",
    "shelf",
    "nightstand",
    "dresser",
    "tv",
    "bench",
    "custom",
]


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False, str_strip_whitespace=True)


Wall = Literal["back", "left", "front", "right"]
Relative = Annotated[float, Field(ge=0, le=1)]


class Room(Record):
    width: float = Field(ge=2, le=20)
    depth: float = Field(ge=2, le=20)
    height: float = Field(ge=2, le=6)
    wall: Color
    floor: Color
    flooring: Literal["wood", "tile", "plain"] = "wood"
    window: bool = True
    door: bool = True
    decor: bool = True
    door_wall: Wall | None = None
    window_wall: Wall | None = None
    door_position: Relative | None = None
    window_position: Relative | None = None


class Furniture(Record):
    id: ID
    kind: Kind
    name: str = Field(min_length=1, max_length=60)
    x: float = Field(ge=-20, le=20)
    z: float = Field(ge=-20, le=20)
    yaw: float = Field(ge=-360, le=360)
    w: Size
    h: Size
    d: Size
    color: Color
    locked: bool = False
    image: ID | None = None
    # Stored by older clients. Keep the reference intact when opening a legacy room.
    splat: ID | None = None
    mesh: ID | None = None
    lift: float = Field(default=0, ge=0, le=6)


class Project(Record):
    name: str = Field(min_length=1, max_length=64)
    room: Room
    items: list[Furniture] = Field(max_length=150)

    @model_validator(mode="after")
    def unique_objects(self):
        if len({item.id for item in self.items}) != len(self.items):
            raise ValueError("ID furnitur harus unik")
        return self


class ProjectUpdate(Project):
    revision: int = Field(ge=1)


class Photos(Record):
    photos: list[ID] = Field(min_length=1, max_length=8)

    @model_validator(mode="after")
    def distinct_views(self):
        if len(self.photos) != len(set(self.photos)):
            raise ValueError("Gunakan foto yang berbeda")
        return self


class Reconstruction(Photos):
    consent: Literal[True]
    name: str = Field(default="Kamar dari foto", min_length=1, max_length=64)
    width: float | None = Field(default=None, ge=2, le=20)
    depth: float | None = Field(default=None, ge=2, le=20)
    height: float | None = Field(default=None, ge=2, le=6)

    @field_validator("consent", mode="before")
    @classmethod
    def explicit_consent(cls, value):
        if value is not True:
            raise ValueError("Perlu persetujuan untuk mengirim foto.")
        return value
