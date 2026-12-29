"""Contracts shared by the editor, photo workflow, and GPU queue."""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ID = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
Color = Annotated[str, Field(pattern=r"^#[a-fA-F0-9]{6}$")]
Size = Annotated[float, Field(ge=0.05, le=30)]
Unit = Annotated[float, Field(ge=0, le=1)]
Box = tuple[Unit, Unit, Unit, Unit]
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
    splat: ID | None = None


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


class Analysis(Photos):
    consent: Literal[True]
    width: float = Field(ge=2, le=20)
    depth: float = Field(ge=2, le=20)


class Segment(Record):
    photo: ID
    box: Box | None = None
    points: list[tuple[Unit, Unit, Literal[0, 1]]] = Field(default_factory=list, max_length=32)

    @model_validator(mode="after")
    def has_hints(self):
        if self.box:
            x0, y0, x1, y1 = self.box
            if x1 - x0 < 0.005 or y1 - y0 < 0.005:
                raise ValueError("Area pilihan terlalu kecil")
        elif not any(p[2] for p in self.points):
            raise ValueError("Tandai satu objek terlebih dulu")
        return self


class DepthObject(Record):
    id: ID
    photo: ID
    box: Box
    position: tuple[Unit, Unit] | None = None
    object_depth: Size | None = None


class DepthRequest(Photos):
    objects: list[DepthObject] = Field(default_factory=list, max_length=40)
    room_depth: float | None = Field(default=None, ge=2, le=20)

    @model_validator(mode="after")
    def validate_choices(self):
        if len({item.id for item in self.objects}) != len(self.objects):
            raise ValueError("ID pilihan harus unik")
        for item in self.objects:
            x, y, right, bottom = item.box
            if item.photo not in self.photos or right <= x or bottom <= y:
                raise ValueError("Pilihan harus berada pada satu foto yang disertakan")
        return self


class Generation(Record):
    mask: ID
    detail: Literal[65536, 262144] = 65536
