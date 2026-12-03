"""SQLAlchemy 2.0 ORM models for the seven Fundi representation layers.

Portability: JSON columns are ``JSON().with_variant(JSONB, "postgresql")`` and timestamps are
``DateTime(timezone=True)`` so the same models run on SQLite (tests) and PostgreSQL.
GIN indexes on the JSONB columns exist only in the Alembic migration, on PostgreSQL.

Additions beyond the written spec (all additive and nullable or defaulted):
  * ``fundi_source_documents.ingest_summary``   sheets / units / unit detection / warnings from ingestion
  * ``fundi_structural_proposals.deleted_at``   soft delete for ``DELETE /proposals/{id}``
  * ``fundi_sections.dimension_units``          explicit unit for every ``dimensions`` number (default ``'mm'``)
  * ``fundi_materials.properties_units``        explicit units for ``properties`` (e.g. ``{"E": "MPa"}``)
  * ``fundi_design_records.units``              explicit units for ``input_data`` / ``result_data``
  * canonical ``object_type`` additionally allows ``'grid'`` (GRID proposals map to a canonical grid entry)
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (JSON, BigInteger, CheckConstraint, DateTime, Float, ForeignKey, Index, Integer, Text,
                        UniqueConstraint, Uuid)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

JSONType = JSON().with_variant(JSONB(), "postgresql")

PROPOSAL_STATUSES = ("pending", "accepted", "rejected", "needs_review", "manual_required", "insufficient")
CANONICAL_OBJECT_TYPES = ("column", "beam", "slab", "wall", "foundation", "grid")


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> uuid.UUID:
    return uuid.uuid4()


def _in_list(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


class Base(DeclarativeBase):
    pass


# --------------------------------------------------------------------------- Layer C: project scaffolding
class Project(Base):
    __tablename__ = "fundi_projects"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    description: Mapped[str | None] = mapped_column(Text)
    design_standard: Mapped[str | None] = mapped_column(Text)            # 'BS8110', 'EC2', 'ACI318'
    default_units: Mapped[str | None] = mapped_column(Text, default="metric", server_default="metric")
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (Index("ix_fundi_projects_created_at", "created_at"),)


class Storey(Base):
    __tablename__ = "fundi_storeys"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_projects.id"), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    level_metres: Mapped[float] = mapped_column(Float, nullable=False)    # absolute level, m
    height_metres: Mapped[float | None] = mapped_column(Float)            # storey height, m
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)         # 0 = lowest
    __table_args__ = (Index("ix_fundi_storeys_project_id", "project_id"),)


class Grid(Base):
    __tablename__ = "fundi_grids"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_projects.id"), nullable=False)
    label: Mapped[str] = mapped_column(Text, nullable=False)
    direction: Mapped[str] = mapped_column(Text, nullable=False)          # 'X' (line at constant x) or 'Y'
    position_metres: Mapped[float] = mapped_column(Float, nullable=False)
    __table_args__ = (
        CheckConstraint("direction IN ('X', 'Y')", name="ck_fundi_grids_direction"),
        Index("ix_fundi_grids_project_id", "project_id"),
    )


class Material(Base):
    __tablename__ = "fundi_materials"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_projects.id"), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    material_type: Mapped[str] = mapped_column(Text, nullable=False)      # concrete/steel/timber/masonry
    grade: Mapped[str | None] = mapped_column(Text)
    properties: Mapped[dict[str, Any] | None] = mapped_column(JSONType)
    properties_units: Mapped[dict[str, Any] | None] = mapped_column(JSONType)
    __table_args__ = (Index("ix_fundi_materials_project_id", "project_id"),)


class Section(Base):
    __tablename__ = "fundi_sections"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_projects.id"), nullable=False)
    name: Mapped[str] = mapped_column(Text, nullable=False)
    section_type: Mapped[str] = mapped_column(Text, nullable=False)       # rectangular/circular/I/RHS/T
    dimensions: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)   # {'b': 300, 'h': 600}
    dimension_units: Mapped[str] = mapped_column(Text, nullable=False, default="mm", server_default="mm")
    material_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_materials.id"))
    __table_args__ = (Index("ix_fundi_sections_project_id", "project_id"),)


# --------------------------------------------------------------------------- Layer A: source documents
class SourceDocument(Base):
    __tablename__ = "fundi_source_documents"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_projects.id"))
    filename: Mapped[str] = mapped_column(Text, nullable=False)
    original_format: Mapped[str] = mapped_column(Text, nullable=False)    # dxf/dwg/pdf/png/ifc ...
    sha256: Mapped[str] = mapped_column(Text, nullable=False)
    file_size_bytes: Mapped[int | None] = mapped_column(BigInteger)
    storage_path: Mapped[str] = mapped_column(Text, nullable=False)       # relative to project file store
    uploaded_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    uploaded_by: Mapped[str | None] = mapped_column(Text)
    ingest_summary: Mapped[dict[str, Any] | None] = mapped_column(JSONType)
    __table_args__ = (
        UniqueConstraint("sha256", name="uq_fundi_source_documents_sha256"),
        Index("ix_fundi_source_documents_project_id", "project_id"),
        Index("ix_fundi_source_documents_uploaded_at", "uploaded_at"),
    )


class RawEntity(Base):
    __tablename__ = "fundi_raw_entities"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    source_doc_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_source_documents.id", ondelete="CASCADE"), nullable=False)
    sheet_name: Mapped[str | None] = mapped_column(Text)
    entity_handle: Mapped[str | None] = mapped_column(Text)
    entity_type: Mapped[str] = mapped_column(Text, nullable=False)
    layer_name: Mapped[str | None] = mapped_column(Text)
    geometry: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)   # raw drawing units, see sheet units
    properties: Mapped[dict[str, Any] | None] = mapped_column(JSONType)
    __table_args__ = (
        UniqueConstraint("source_doc_id", "entity_handle", name="uq_fundi_raw_entities_doc_handle"),
        Index("ix_fundi_raw_entities_source_doc_id", "source_doc_id"),
    )


# --------------------------------------------------------------------------- Layer B: proposals
class StructuralProposal(Base):
    __tablename__ = "fundi_structural_proposals"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    source_doc_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_source_documents.id"), nullable=False)
    project_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_projects.id"))
    proposal_type: Mapped[str] = mapped_column(Text, nullable=False)
    confidence: Mapped[float] = mapped_column(Float, nullable=False)     # unitless 0..1
    evidence: Mapped[list[str]] = mapped_column(JSONType, nullable=False)
    source_entity_ids: Mapped[list[str] | None] = mapped_column(JSONType)
    geometry: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)   # metres
    status: Mapped[str] = mapped_column(Text, nullable=False, default="pending", server_default="pending")
    engineer_note: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reviewed_by: Mapped[str | None] = mapped_column(Text)
    canonical_object_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_canonical_objects.id", ondelete="SET NULL"))
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        CheckConstraint(_in_list("status", PROPOSAL_STATUSES), name="ck_fundi_structural_proposals_status"),
        Index("ix_fundi_structural_proposals_project_id", "project_id"),
        Index("ix_fundi_structural_proposals_created_at", "created_at"),
        Index("ix_fundi_structural_proposals_source_doc_id", "source_doc_id"),
        Index("ix_fundi_structural_proposals_status", "status"),
    )


class CanonicalObject(Base):
    __tablename__ = "fundi_canonical_objects"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_projects.id"), nullable=False)
    object_type: Mapped[str] = mapped_column(Text, nullable=False)
    storey_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_storeys.id"))
    grid_ref: Mapped[str | None] = mapped_column(Text)
    geometry: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)   # metres; carries "units": "m"
    material_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_materials.id"))
    section_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_sections.id"))
    source_proposal_ids: Mapped[list[str] | None] = mapped_column(JSONType)
    source_doc_ids: Mapped[list[str] | None] = mapped_column(JSONType)
    ifc_global_id: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utcnow)
    created_by: Mapped[str | None] = mapped_column(Text)
    modified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    __table_args__ = (
        CheckConstraint(_in_list("object_type", CANONICAL_OBJECT_TYPES), name="ck_fundi_canonical_objects_object_type"),
        Index("ix_fundi_canonical_objects_project_id", "project_id"),
        Index("ix_fundi_canonical_objects_created_at", "created_at"),
        Index("ix_fundi_canonical_objects_storey_id", "storey_id"),
    )


# --------------------------------------------------------------------------- Layer D: analytical
class AnalysisRun(Base):
    __tablename__ = "fundi_analysis_runs"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_projects.id"), nullable=False)
    model_snapshot_hash: Mapped[str | None] = mapped_column(Text)
    solver: Mapped[str] = mapped_column(Text, nullable=False)             # pynite/opensees
    analysis_type: Mapped[str | None] = mapped_column(Text)
    load_combination_ids: Mapped[list[str] | None] = mapped_column(JSONType)
    status: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    error_message: Mapped[str | None] = mapped_column(Text)
    __table_args__ = (
        Index("ix_fundi_analysis_runs_project_id", "project_id"),
        Index("ix_fundi_analysis_runs_created_at", "created_at"),
    )


class AnalysisResult(Base):
    __tablename__ = "fundi_analysis_results"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    run_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_analysis_runs.id", ondelete="CASCADE"), nullable=False)
    canonical_object_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_canonical_objects.id"))
    result_type: Mapped[str | None] = mapped_column(Text)                 # forces/reactions/displacements
    result_data: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)
    units: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)   # explicit unit label per field
    __table_args__ = (
        Index("ix_fundi_analysis_results_run_id", "run_id"),
        Index("ix_fundi_analysis_results_canonical_object_id", "canonical_object_id"),
    )


# --------------------------------------------------------------------------- Layer E: design
class DesignRecord(Base):
    __tablename__ = "fundi_design_records"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    analysis_run_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_analysis_runs.id"))
    canonical_object_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_canonical_objects.id"))
    design_engine: Mapped[str] = mapped_column(Text, nullable=False)
    design_standard: Mapped[str] = mapped_column(Text, nullable=False)
    input_data: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)
    result_data: Mapped[dict[str, Any]] = mapped_column(JSONType, nullable=False)
    units: Mapped[dict[str, Any] | None] = mapped_column(JSONType)
    utilisation: Mapped[float | None] = mapped_column(Float)              # unitless ratio
    status: Mapped[str | None] = mapped_column(Text)                      # pass/fail/not_checked
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (
        Index("ix_fundi_design_records_created_at", "created_at"),
        Index("ix_fundi_design_records_canonical_object_id", "canonical_object_id"),
        Index("ix_fundi_design_records_analysis_run_id", "analysis_run_id"),
    )


# --------------------------------------------------------------------------- Layer F: QS
class QSTakeoff(Base):
    __tablename__ = "fundi_qs_takeoffs"
    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=new_id)
    project_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("fundi_projects.id"), nullable=False)
    canonical_object_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_canonical_objects.id"))
    source_proposal_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("fundi_structural_proposals.id"))
    item_description: Mapped[str] = mapped_column(Text, nullable=False)
    quantity: Mapped[float] = mapped_column(Float, nullable=False)
    unit: Mapped[str] = mapped_column(Text, nullable=False)               # m, m2, m3, nr, kg
    measurement_basis: Mapped[str | None] = mapped_column(Text)
    source_geometry: Mapped[dict[str, Any] | None] = mapped_column(JSONType)
    measurement_rule: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), default=utcnow)
    __table_args__ = (
        Index("ix_fundi_qs_takeoffs_project_id", "project_id"),
        Index("ix_fundi_qs_takeoffs_created_at", "created_at"),
    )


# Creation order that satisfies every foreign key (mirrored by the Alembic migration).
TABLE_ORDER = (
    "fundi_projects", "fundi_storeys", "fundi_grids", "fundi_materials", "fundi_sections",
    "fundi_source_documents", "fundi_raw_entities", "fundi_canonical_objects", "fundi_structural_proposals",
    "fundi_analysis_runs", "fundi_analysis_results", "fundi_design_records", "fundi_qs_takeoffs",
)
