from __future__ import annotations

import re
from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

MarkupType = Literal["pin", "cloud", "arrow", "stamp"]
STAMPS = ("APPROVED", "REVISION REQUIRED", "FOR INFORMATION")

_PATH_RE = re.compile(r"^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]+$")
_COLOUR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")


class MarkupIn(BaseModel):
    # id is client-generated so offline replays are idempotent
    id: Optional[str] = Field(None, min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    project_id: str = Field(..., min_length=1, max_length=64)
    view_id: str = Field(..., min_length=1, max_length=128)
    type: MarkupType
    geometry: str = Field(..., min_length=1, max_length=20000)  # SVG path `d`
    text: Optional[str] = Field(None, max_length=2000)
    colour: str = "#E53935"
    timestamp: Optional[datetime] = None  # client capture time (offline-safe)

    @field_validator("geometry")
    @classmethod
    def _geometry(cls, v: str) -> str:
        if not _PATH_RE.match(v) or not v.lstrip().upper().startswith("M"):
            raise ValueError("geometry must be an SVG path starting with M")
        return v

    @field_validator("colour")
    @classmethod
    def _colour(cls, v: str) -> str:
        if not _COLOUR_RE.match(v):
            raise ValueError("colour must be #RRGGBB")
        return v

    @model_validator(mode="after")
    def _by_type(self):
        t = (self.text or "").strip()
        if self.type == "pin" and not t:
            raise ValueError("pin comments need text")
        if self.type == "stamp" and t not in STAMPS:
            raise ValueError(f"stamp text must be one of {STAMPS}")
        return self


class MarkupOut(BaseModel):
    id: str
    project_id: str
    view_id: str
    type: MarkupType
    geometry: str
    text: Optional[str] = None
    colour: str
    author: str
    timestamp: str
    resolved: bool = False
    resolved_by: Optional[str] = None
    resolved_at: Optional[str] = None
