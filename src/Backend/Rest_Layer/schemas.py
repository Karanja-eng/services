"""HTTP response schemas for the Fundi Pulse API.

Deliberately separate from the pipeline contracts in
``contracts/drawing_contract.py`` so the wire format can evolve independently
of the internal models.
"""

from typing import Any

from pydantic import BaseModel, Field

from cad_intelligence.api.job_store import JobStatus
from cad_intelligence.contracts.drawing_contract import BOQItem


class UploadResponse(BaseModel):
    job_id: str
    status: JobStatus
    file_count: int = Field(ge=1)
    estimated_seconds: int = Field(ge=0)


class StatusResponse(BaseModel):
    job_id: str
    status: JobStatus
    progress_pct: float = Field(ge=0.0, le=100.0)
    current_step: str
    error: str | None = None


class SheetSummary(BaseModel):
    index: int
    sheet_type: str
    confidence: float
    storey_label: str | None = None


class SheetsResponse(BaseModel):
    job_id: str
    sheets: list[SheetSummary]


class RoomSummary(BaseModel):
    id: str
    label: str
    room_type: str
    area_m2: float
    aperture_count: int = Field(ge=0)


class RoomsResponse(BaseModel):
    job_id: str
    storey_id: str | None = None
    rooms: list[RoomSummary]


class BOQResponse(BaseModel):
    job_id: str
    item_count: int = Field(ge=0)
    total_kes: float
    items: list[BOQItem]


class StructuralResponse(BaseModel):
    job_id: str
    member_count: int = Field(ge=0)
    node_count: int = Field(ge=0)
    analysis_ready: bool
    max_moment_knm: float
    max_deflection_mm: float
    warnings: list[str] = Field(default_factory=list)


class MEPSummary(BaseModel):
    id: str
    discipline: str
    entity_type: str
    layer: str
    confidence: float


class MEPResponse(BaseModel):
    job_id: str
    electrical_count: int = Field(ge=0)
    plumbing_count: int = Field(ge=0)
    mechanical_count: int = Field(ge=0)
    fire_count: int = Field(ge=0)
    entities: list[MEPSummary]


class DeleteResponse(BaseModel):
    deleted: bool


class ErrorResponse(BaseModel):
    code: str
    message: str
    detail: str | dict[str, Any] | None = None
