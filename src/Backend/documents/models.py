"""Pydantic v2 models for the BIM Document Compiler."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from enum import StrEnum
from typing import Any, Literal

from pydantic import BaseModel, Field

from cad_intelligence.boq.boq_generator import BOQItem
from structure.bar_bending_schedule import BarBendingSchedule


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class BlockType(StrEnum):
    TITLE_BLOCK = "TITLE_BLOCK"
    HEADING = "HEADING"
    PARAGRAPH = "PARAGRAPH"
    TABLE = "TABLE"
    NUMBERED_LIST = "NUMBERED_LIST"
    BULLET_LIST = "BULLET_LIST"
    NOTE = "NOTE"
    DRAWING_PANEL = "DRAWING_PANEL"
    BOQ_TABLE = "BOQ_TABLE"
    BBS_TABLE = "BBS_TABLE"
    IMAGE = "IMAGE"
    SPACER = "SPACER"
    PAGE_BREAK = "PAGE_BREAK"
    SIGNATURE_BLOCK = "SIGNATURE_BLOCK"


class Position(BaseModel):
    x: float = 10.0
    y: float = 10.0
    width: float = 180.0
    height: float = 40.0


class TitleBlockContent(BaseModel):
    project_name: str = ""
    project_no: str = ""
    client: str = ""
    drawn_by: str = ""
    checked_by: str = ""
    date: str = ""
    scale: str = "1:100"
    revision: str = "R0"
    drawing_no: str = "A-01"
    north_point: bool = True


class DrawingPanelContent(BaseModel):
    source: Literal["cad_generator", "cad_intelligence", "upload"] = "cad_intelligence"
    source_ref: str = ""
    drawing_type: str = "floor_plan"
    dxf_url: str | None = None
    viewport: dict[str, float] = Field(default_factory=lambda: {"x": 0.0, "y": 0.0, "width": 100.0, "height": 100.0})


class BOQTableContent(BaseModel):
    job_id: str | None = None
    items: list[BOQItem] = Field(default_factory=list)
    show_rates: bool = True
    show_amounts: bool = True
    currency: str = "KES"


class BBSTableContent(BaseModel):
    member_ref: str | None = None
    bbs: BarBendingSchedule | None = None


class ContentBlock(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    block_type: BlockType
    content: dict[str, Any] = Field(default_factory=dict)
    position: Position = Field(default_factory=Position)
    page: int = Field(default=1, ge=1)
    z_index: int = 0
    locked: bool = False
    metadata: dict[str, Any] = Field(default_factory=dict)


class Document(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    project_id: str = "default"
    title: str = "Untitled Document"
    pages: int = Field(default=1, ge=1)
    page_size: Literal["A1", "A2", "A3", "A4"] = "A4"
    orientation: Literal["portrait", "landscape"] = "portrait"
    blocks: list[ContentBlock] = Field(default_factory=list)
    created_at: datetime = Field(default_factory=_utcnow)
    updated_at: datetime = Field(default_factory=_utcnow)
    compiled_pdf_url: str | None = None


class DrawingRef(BaseModel):
    ref: str
    label: str
    thumbnail_url: str | None = None
    dxf_url: str | None = None
