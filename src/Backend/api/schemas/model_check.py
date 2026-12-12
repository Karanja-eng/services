"""Contracts for the BIM model checker. Lengths are millimetres, Z is up, ground is z = 0.

Every element is a vertical prism (plan footprint extruded from base_z_mm by height_mm).
"""
from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from shapely.geometry import Polygon

PROJECT_ID_PATTERN = r"^[A-Za-z0-9_-]{1,64}$"

Point = tuple[float, float]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


def _valid_ring(points: list[Point]) -> list[Point]:
    polygon = Polygon(points)
    if not polygon.is_valid or polygon.area <= 0:
        raise ValueError("polygon is degenerate or self-intersecting")
    return points


class Category(str, Enum):
    WALL = "wall"
    COLUMN = "column"
    BEAM = "beam"
    SLAB = "slab"
    FOUNDATION = "foundation"
    DOOR = "door"
    WINDOW = "window"
    DUCT = "duct"
    PIPE = "pipe"
    CONDUIT = "conduit"


class StructuralDesign(_Strict):
    """Output of structural design. Any missing value means that check is not designed yet."""

    cover_mm: float | None = Field(None, ge=0)
    exposure: Literal["internal", "external"] | None = None
    cast_against: Literal["formwork", "blinding", "earth"] = "formwork"
    effective_depth_mm: float | None = Field(None, gt=0)
    span_mm: float | None = Field(None, gt=0)
    support: Literal["cantilever", "simply_supported", "continuous"] | None = None
    effective_length_mm: float | None = Field(None, gt=0)
    braced: bool | None = None


class Element(_Strict):
    id: str = Field(min_length=1)
    category: Category
    footprint: list[Point] = Field(min_length=3)
    base_z_mm: float
    height_mm: float = Field(gt=0)
    host_id: str | None = None
    penetrates: list[str] = Field(default_factory=list)  # coordinated sleeves (walls/slabs only)
    is_boundary_wall: bool = False
    design: StructuralDesign | None = None

    _ring = field_validator("footprint")(_valid_ring)


class Room(_Strict):
    id: str
    name: str = ""
    room_type: str
    polygon: list[Point] = Field(min_length=3)
    base_z_mm: float = 0
    ceiling_height_mm: float | None = Field(None, gt=0)

    _ring = field_validator("polygon")(_valid_ring)


class Stair(_Strict):
    id: str
    riser_mm: float = Field(gt=0)
    going_mm: float = Field(gt=0)
    width_mm: float = Field(gt=0)
    position: tuple[float, float, float] = (0, 0, 0)


class Entrance(_Strict):
    id: str
    threshold_height_mm: float | None = Field(None, ge=0)
    ramp_gradient: float | None = Field(None, gt=0)  # rise / run, e.g. 0.0833 for 1:12
    position: tuple[float, float, float] = (0, 0, 0)


class BoundaryEdge(_Strict):
    kind: Literal["front", "side", "rear"]
    start: Point
    end: Point


class Site(_Strict):
    """Plot boundary as an ordered, closed chain of classified edges."""

    edges: list[BoundaryEdge] = Field(min_length=3)

    @model_validator(mode="after")
    def _closed(self) -> "Site":
        for current, following in zip(self.edges, self.edges[1:] + self.edges[:1]):
            if max(abs(a - b) for a, b in zip(current.end, following.start)) > 1:
                raise ValueError("site edges must form a closed chain in order")
        _valid_ring([e.start for e in self.edges])
        return self


class BIMModel(_Strict):
    project_id: str
    elements: list[Element] = Field(default_factory=list)
    rooms: list[Room] = Field(default_factory=list)
    stairs: list[Stair] = Field(default_factory=list)
    entrances: list[Entrance] = Field(default_factory=list)
    site: Site | None = None

    @model_validator(mode="after")
    def _unique_ids(self) -> "BIMModel":
        ids = [x.id for x in [*self.elements, *self.rooms, *self.stairs, *self.entrances]]
        repeated = sorted({i for i in ids if ids.count(i) > 1}) if len(ids) != len(set(ids)) else []
        if repeated:
            raise ValueError(f"duplicate ids: {repeated}")
        return self


class CheckerRules(_Strict):
    """Thresholds. Defaults are project rules: confirm them against the adopted code."""

    soft_clearance_mm: float = 50
    duct_structure_clearance_mm: float = 150
    slenderness_braced: float = 15
    slenderness_unbraced: float = 10
    # BS8110-1:1997 Table 3.9, rectangular sections
    span_depth_cantilever: float = 7
    span_depth_simply_supported: float = 20
    span_depth_continuous: float = 26
    cover_internal_mm: float = 25
    cover_external_mm: float = 40
    cover_foundation_mm: float = 50
    cover_against_blinding_mm: float = 40  # cl. 3.3.1.4
    cover_against_earth_mm: float = 75  # cl. 3.3.1.4
    min_area_bedroom_m2: float = 9
    min_area_living_m2: float = 11
    min_area_kitchen_m2: float = 5
    min_ceiling_mm: float = 2400
    max_riser_mm: float = 220
    min_going_mm: float = 220
    min_stair_width_mm: float = 900
    max_level_threshold_mm: float = 15
    max_ramp_gradient: float = 1 / 12
    setback_front_mm: float = 4500
    setback_side_mm: float = 1500
    setback_rear_mm: float = 3000


class CheckType(str, Enum):
    HARD = "HARD"
    SOFT = "SOFT"
    DUPLICATE = "DUPLICATE"
    MEP = "MEP"
    STRUCTURAL = "STRUCTURAL"
    BUILDING_CODE = "BUILDING_CODE"


class BoundingBox(BaseModel):
    min: tuple[float, float, float]
    max: tuple[float, float, float]


class ClashResult(BaseModel):
    clash_id: str
    type: CheckType
    rule: str
    entity_a: str | None
    entity_b: str | None = None
    overlap_volume_m3: float = 0
    severity: Literal["error", "warning"]
    message: str
    bbox: BoundingBox | None = None  # zoom target; None for project-wide findings


class CheckModelRequest(_Strict):
    project_id: str = Field(pattern=PROJECT_ID_PATTERN)


class CheckModelResponse(BaseModel):
    total_clashes: int
    errors: list[ClashResult]
    warnings: list[ClashResult]
    compliance_score: int = Field(ge=0, le=100)
    summary: str
    not_checked: list[str]
