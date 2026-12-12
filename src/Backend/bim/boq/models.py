"""Pydantic v2 schemas for the master BOQ (POST /api/bim/full-boq)."""
from __future__ import annotations

from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class CanonicalEntity(BaseModel):
    """One canonical BIM model entity, reduced to what quantity measurement needs.

    All lengths are metres, areas m², volumes m³. Unknown properties on the
    source row are ignored so richer BIM entities load without changes.
    """

    model_config = ConfigDict(extra="ignore")

    id: str
    type: str
    storey: str = "Ground Floor"
    count: int = Field(1, ge=1)

    length: Optional[float] = Field(None, gt=0)
    width: Optional[float] = Field(None, gt=0)
    height: Optional[float] = Field(None, gt=0)
    thickness: Optional[float] = Field(None, gt=0)
    depth: Optional[float] = Field(None, gt=0)
    diameter: Optional[float] = Field(None, gt=0)  # circular column, m
    area: Optional[float] = Field(None, gt=0)
    volume: Optional[float] = Field(None, gt=0)

    grade: str = "G25"  # concrete grade, G20 / G25 / G30
    rebar_dia: Optional[int] = Field(None, gt=0)  # mm, 8 / 10 / 12 / 16 / 20
    rebar_kg_per_m3: Optional[float] = Field(None, ge=0)

    kind: Optional[str] = None  # sub-type, meaning depends on `type` (see measure.py)
    material: Optional[str] = None
    host_id: Optional[str] = None  # door / window -> the wall it opens in
    finished_faces: int = Field(2, ge=0, le=2)  # wall faces that are plastered and painted
    floor_finish: str = "tiles"  # room: tiles | screed | none

    diameter_mm: Optional[float] = Field(None, gt=0)  # pipe
    mass_per_m: Optional[float] = Field(None, gt=0)  # steel member, kg/m
    mass_kg: Optional[float] = Field(None, gt=0)  # steel member, each


class ProjectInfo(BaseModel):
    id: str
    name: str = "Untitled Project"
    client: Optional[str] = None
    location: Optional[str] = None
    qs_firm: Optional[str] = None
    nca_reg_no: Optional[str] = None


class MeasuredLine(BaseModel):
    """Output of a measurement rule, before rates are applied."""

    entity_id: str
    storey: str
    rate_key: str
    quantity: float


class BoqWarning(BaseModel):
    entity_id: Optional[str] = None
    message: str


class BoqItem(BaseModel):
    ref: str  # e.g. D003
    section: str  # CSMM letter
    rate_key: str
    description: str
    unit: str
    quantity: float
    rate_KES: float
    amount_KES: float
    storey: str
    entity_ids: list[str] = Field(default_factory=list)


class BoqSection(BaseModel):
    code: str
    title: str
    sheet_name: str
    items: list[BoqItem] = Field(default_factory=list)
    total_KES: float = 0.0


class RateTableInfo(BaseModel):
    version: str
    currency: str
    market: str
    effective_year: int
    basis: str


class Boq(BaseModel):
    project: ProjectInfo
    generated_at: datetime
    currency: str = "KES"
    rate_table: RateTableInfo
    preliminaries_pct: float
    storeys: list[str]  # every storey that has measured quantities (unfiltered)
    applied_storeys: list[str] = Field(default_factory=list)  # filter used, empty = all
    applied_sections: list[str] = Field(default_factory=list)  # filter used, empty = all
    sections: list[BoqSection]  # always A..P in CSMM order; filtered-out sections are empty
    grand_total_KES: float
    entity_count: int
    measured_entity_count: int
    warnings: list[BoqWarning] = Field(default_factory=list)


class FullBoqRequest(BaseModel):
    project_id: str
    storeys: Optional[list[str]] = None  # restrict to these storeys
    sections: Optional[list[str]] = None  # show only these CSMM letters
    preliminaries_pct: Optional[float] = Field(None, ge=0, le=100)
