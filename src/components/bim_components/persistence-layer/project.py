"""Pydantic v2 schemas for the project and revision endpoints."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

SNAPSHOT_SCHEMA_ID = "fundi.workspace/1"
MAX_ELEMENTS = 100_000
MAX_STORIES = 500
MAX_NAME_LENGTH = 200

SnapshotSchemaId = Literal["fundi.workspace/1"]
Units = Literal["metric", "imperial"]


class WorkspaceDocument(BaseModel):
    """Workspace snapshot stored in `document_json` (wire format is camelCase)."""

    model_config = ConfigDict(extra="forbid", populate_by_name=True)

    schema_id: SnapshotSchemaId = Field(alias="schema")
    saved_at: datetime = Field(alias="savedAt")
    elements: list[dict[str, Any]] = Field(max_length=MAX_ELEMENTS)
    stories: list[Any] = Field(max_length=MAX_STORIES)
    grid: dict[str, Any]
    units: Units
    project_name: str = Field(alias="projectName", max_length=MAX_NAME_LENGTH)
    building_name: str = Field(alias="buildingName", max_length=MAX_NAME_LENGTH)


class ProjectCreate(BaseModel):
    """POST /projects body: creates the project and its first revision."""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=MAX_NAME_LENGTH)
    building_name: str | None = Field(default=None, max_length=MAX_NAME_LENGTH)
    document: WorkspaceDocument

    @field_validator("name")
    @classmethod
    def _name_not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("name must not be blank")
        return value

    @field_validator("building_name")
    @classmethod
    def _strip_building_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        return value.strip() or None


class RevisionCreate(BaseModel):
    """POST /projects/{id}/revisions body."""

    model_config = ConfigDict(extra="forbid")

    document: WorkspaceDocument


class RevisionSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    project_id: UUID
    revision_number: int
    created_at: datetime


class RevisionOut(RevisionSummary):
    document: WorkspaceDocument


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    building_name: str | None = None
    created_at: datetime
    updated_at: datetime
    revision_count: int
    latest_revision: RevisionSummary | None = None
