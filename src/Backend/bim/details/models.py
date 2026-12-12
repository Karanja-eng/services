from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Point = tuple[float, float]


class Strict(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)


class BoundingBox(Strict):
    min_x: float
    min_y: float
    max_x: float
    max_y: float

    @model_validator(mode="after")
    def has_area(self):
        if self.max_x <= self.min_x or self.max_y <= self.min_y:
            raise ValueError("region must have positive width and height")
        return self


class Entity(Strict):
    id: str
    kind: Literal["line", "polyline", "circle"]
    points: list[Point] = Field(min_length=1)
    radius: float | None = Field(default=None, gt=0)
    closed: bool = False
    layer: str = ""
    category: str = ""
    material_type: str | None = None
    properties: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def shape(self):
        if self.kind == "circle" and self.radius is None:
            raise ValueError("circle needs a radius")
        if self.kind != "circle" and len(self.points) < 2:
            raise ValueError("line/polyline needs two or more points")
        return self


class CreateDetailRequest(Strict):
    project_id: str = Field(min_length=1)
    source_view_id: str = Field(min_length=1)
    region: BoundingBox
    scale: Literal[5, 10, 20, 50]


class Note(Strict):
    point: Point
    text: str


class Dimension(Strict):
    start: Point
    end: Point
    value_mm: int
    cut_by_region: bool  # extent ends at the crop box, not at a real edge


class CreateDetailResponse(Strict):
    detail_id: str
    number: int
    entities: list[Entity]
    dimensions: list[Dimension]
    leader_notes: list[Note]
    label_suggestions: list[str]


class AnnotateDetailRequest(Strict):
    detail_id: str = Field(min_length=1)
    entities: list[Entity] = Field(max_length=20_000)


class AnnotateDetailResponse(Strict):
    annotations: list[Note]
    warnings: list[str]
