"""Shared Pydantic v2 contracts for the Fundi Studio drawing intelligence subsystem.

Layer mapping
-------------
Layer A  SourceDocument, RawSheet, RawEntity, IngestResult   (immutable facts about an upload)
Layer B  StructuralProposal                                  (interpretations awaiting review)
Layer C  CanonicalRef                                        (provenance pointer only; the
                                                              canonical model is owned elsewhere)

Drawing intelligence is a processing service. Nothing in this module represents the
authoritative building model.

All models are JSON-serialisable via ``model_dump_json()`` / ``model_validate_json()``.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class DrawingUnits(str, Enum):
    """Length units a drawing may be authored in."""

    MM = "mm"
    CM = "cm"
    M = "m"
    INCH = "inch"
    FEET = "feet"
    UNKNOWN = "unknown"


class ProposalStatus(str, Enum):
    """Review lifecycle of a Layer B proposal."""

    PENDING = "pending"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    NEEDS_REVIEW = "needs_review"
    MANUAL_REQUIRED = "manual_required"
    INSUFFICIENT = "insufficient"


# --------------------------------------------------------------------------- #
# Layer A: source documents
# --------------------------------------------------------------------------- #


class SourceDocument(BaseModel):
    """An uploaded file. Immutable once created; identified by its SHA-256."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(default_factory=uuid4)
    path: str
    sha256: str
    format: str
    uploaded_at: datetime = Field(default_factory=_utcnow)

    def __repr__(self) -> str:
        return (
            f"SourceDocument(id={self.id}, format={self.format!r}, "
            f"sha256={self.sha256[:12]!r}, path={self.path!r})"
        )


class RawEntity(BaseModel):
    """A single geometric or textual entity as found in the source, before interpretation.

    ``geometry`` and ``properties`` must contain JSON-compatible values only.
    ``source_ref`` is the pointer back into the source file (DXF handle, PDF page/path id, ...).
    """

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(default_factory=uuid4)
    source_doc_id: UUID
    entity_type: str
    layer: str
    geometry: dict = Field(default_factory=dict)
    properties: dict = Field(default_factory=dict)
    source_ref: str

    def __repr__(self) -> str:
        return (
            f"RawEntity(id={self.id}, type={self.entity_type!r}, "
            f"layer={self.layer!r}, ref={self.source_ref!r})"
        )


class RawSheet(BaseModel):
    """One drawing sheet: a DXF layout, a PDF page or a raster frame.

    ``units`` holds a ``DrawingUnits`` value for DXF, ``"pt"`` for PDF user space and
    ``"px"`` for raster images.
    ``scale`` is the drawing scale denominator (1:100 -> 100.0); 1.0 when not known.
    """

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(default_factory=uuid4)
    source_doc_id: UUID
    sheet_name: str
    units: str = DrawingUnits.UNKNOWN.value
    scale: float = 1.0
    entities: list[RawEntity] = Field(default_factory=list)

    def __repr__(self) -> str:
        return (
            f"RawSheet(id={self.id}, name={self.sheet_name!r}, units={self.units!r}, "
            f"scale={self.scale}, entities={len(self.entities)})"
        )


class IngestResult(BaseModel):
    """Outcome of ingesting one file. Failures are reported in ``errors``, never raised."""

    source_doc: SourceDocument
    sheets: list[RawSheet] = Field(default_factory=list)
    entity_count: int = 0
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)

    def __repr__(self) -> str:
        return (
            f"IngestResult(doc={self.source_doc.id}, format={self.source_doc.format!r}, "
            f"sheets={len(self.sheets)}, entities={self.entity_count}, "
            f"warnings={len(self.warnings)}, errors={len(self.errors)})"
        )


# --------------------------------------------------------------------------- #
# Unit detection
# --------------------------------------------------------------------------- #


class UnitDetectionResult(BaseModel):
    """Calibrated unit detection outcome."""

    detected: DrawingUnits
    confidence: float = Field(ge=0.0, le=1.0)
    signals: list[str] = Field(default_factory=list)
    requires_calibration: bool = False

    def __repr__(self) -> str:
        return (
            f"UnitDetectionResult(detected={self.detected.value!r}, "
            f"confidence={self.confidence:.2f}, signals={len(self.signals)}, "
            f"requires_calibration={self.requires_calibration})"
        )


# --------------------------------------------------------------------------- #
# Layer B: proposals
# --------------------------------------------------------------------------- #


class StructuralProposal(BaseModel):
    """A machine-made interpretation awaiting engineer review. Not authoritative."""

    proposal_id: UUID = Field(default_factory=uuid4)
    proposal_type: str
    confidence: float = Field(ge=0.0, le=1.0)
    evidence: list[str] = Field(default_factory=list)
    source_refs: list[UUID] = Field(default_factory=list)
    geometry: dict = Field(default_factory=dict)
    status: ProposalStatus = ProposalStatus.PENDING
    engineer_note: str = ""
    created_at: datetime = Field(default_factory=_utcnow)
    reviewed_at: datetime | None = None
    reviewed_by: str | None = None

    def __repr__(self) -> str:
        return (
            f"StructuralProposal(id={self.proposal_id}, type={self.proposal_type!r}, "
            f"confidence={self.confidence:.2f}, status={self.status.value!r}, "
            f"sources={len(self.source_refs)})"
        )


# --------------------------------------------------------------------------- #
# Layer C provenance pointer
# --------------------------------------------------------------------------- #


class CanonicalRef(BaseModel):
    """Provenance link from a canonical (Layer C) object back to Layers B and A."""

    layer_c_id: UUID
    source_proposal_ids: list[UUID] = Field(default_factory=list)
    source_doc_ids: list[UUID] = Field(default_factory=list)

    def __repr__(self) -> str:
        return (
            f"CanonicalRef(layer_c_id={self.layer_c_id}, "
            f"proposals={len(self.source_proposal_ids)}, docs={len(self.source_doc_ids)})"
        )


# --------------------------------------------------------------------------- #
# Layer B intermediate objects produced by spatial interpretation
#
# All coordinates and lengths are in metres, in the sheet's own coordinate frame.
# Polygons/lines are plain lists of [x, y] so they serialise without custom encoders.
# --------------------------------------------------------------------------- #


@dataclass
class WallPair:
    """Two near-parallel, overlapping lines interpreted as the faces of one wall."""

    id: UUID
    entity_ids: list[UUID]
    thickness_m: float
    midline: list[list[float]]
    length_m: float
    overlap_ratio: float
    angle_deg: float

    def __repr__(self) -> str:
        return (
            f"WallPair(id={self.id}, thickness_m={self.thickness_m:.3f}, "
            f"length_m={self.length_m:.3f}, angle_deg={self.angle_deg:.1f})"
        )


@dataclass
class ColumnFootprint:
    """A closed rectangle in the plausible column size range."""

    id: UUID
    entity_ids: list[UUID]
    centroid: list[float]
    bbox: list[float]  # [min_x, min_y, max_x, max_y]
    width_m: float
    depth_m: float
    aspect_ratio: float
    rotation_deg: float
    source: str  # "polyline" | "line_group"

    def __repr__(self) -> str:
        return (
            f"ColumnFootprint(id={self.id}, centroid=({self.centroid[0]:.3f}, "
            f"{self.centroid[1]:.3f}), size={self.width_m:.3f}x{self.depth_m:.3f} m, "
            f"source={self.source!r})"
        )


@dataclass
class GridLine:
    """A long orthogonal line that spans a large part of the drawing."""

    id: UUID
    entity_ids: list[UUID]
    orientation: str  # "horizontal" (constant y) | "vertical" (constant x)
    position_m: float
    start_m: float
    end_m: float
    label: str | None = None
    label_entity_id: UUID | None = None

    def __repr__(self) -> str:
        return (
            f"GridLine(id={self.id}, orientation={self.orientation!r}, "
            f"position_m={self.position_m:.3f}, label={self.label!r})"
        )


@dataclass
class RoomBoundary:
    """A candidate room polygon."""

    id: UUID
    entity_ids: list[UUID]
    polygon: list[list[float]]
    area_m2: float
    label: str | None
    source: str  # "closed_polyline" | "gap_closed_polyline" | "wall_pairs" | "line_loop"
    suspicious: bool = False

    def __repr__(self) -> str:
        return (
            f"RoomBoundary(id={self.id}, area_m2={self.area_m2:.2f}, "
            f"label={self.label!r}, source={self.source!r}, suspicious={self.suspicious})"
        )


@dataclass
class SlabBoundary:
    """The outermost closed boundary at a level."""

    id: UUID
    entity_ids: list[UUID]
    polygon: list[list[float]]
    area_m2: float
    level: str | None
    source: str

    def __repr__(self) -> str:
        return (
            f"SlabBoundary(id={self.id}, area_m2={self.area_m2:.2f}, "
            f"level={self.level!r}, source={self.source!r})"
        )


@dataclass
class SpatialInterpretation:
    """Everything spatial.py found on one sheet. Layer B input for classification."""

    wall_pairs: list[WallPair] = field(default_factory=list)
    column_footprints: list[ColumnFootprint] = field(default_factory=list)
    grid_lines: list[GridLine] = field(default_factory=list)
    room_boundaries: list[RoomBoundary] = field(default_factory=list)
    slab_boundaries: list[SlabBoundary] = field(default_factory=list)
    unmatched_entities: list[UUID] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def __repr__(self) -> str:
        return (
            f"SpatialInterpretation(walls={len(self.wall_pairs)}, "
            f"columns={len(self.column_footprints)}, grids={len(self.grid_lines)}, "
            f"rooms={len(self.room_boundaries)}, slabs={len(self.slab_boundaries)}, "
            f"unmatched={len(self.unmatched_entities)}, warnings={len(self.warnings)})"
        )


# --------------------------------------------------------------------------- #
# Fundi Pulse end-to-end result models
# --------------------------------------------------------------------------- #
from typing import Any  # noqa: E402

from ..boq.boq_generator import BOQ  # noqa: E402
from ..classifiers.sheet_classifier import SheetClassification  # noqa: E402
from ..classifiers.storey_detector import StoreyStack  # noqa: E402
from ..spatial.aperture_detector import Aperture  # noqa: E402
from ..spatial.room_classifier import Room  # noqa: E402


class StructuralModel(BaseModel):
    """Summary and analytical representation of the structural model."""

    model_id: str = ""
    members_count: int = 0
    nodes_count: int = 0
    supports_count: int = 0
    max_moment: float = 0.0
    warnings: list[str] = Field(default_factory=list)
    errors: list[str] = Field(default_factory=list)
    nodes: list[dict[str, Any]] = Field(default_factory=list)
    elements: list[dict[str, Any]] = Field(default_factory=list)
    supports: list[dict[str, Any]] = Field(default_factory=list)
    canonical_map: dict[str, str] = Field(default_factory=dict)


class FundiPulseResult(BaseModel):
    """Complete output of the Fundi Pulse cad_intelligence pipeline."""

    job_id: str
    file_count: int = 0
    sheets: list[SheetClassification] = Field(default_factory=list)
    storey_stack: StoreyStack | None = None
    rooms: list[Room] = Field(default_factory=list)
    apertures: list[Aperture] = Field(default_factory=list)
    mep: dict[str, Any] = Field(default_factory=dict)
    boq: BOQ | None = None
    structural_model: StructuralModel = Field(default_factory=StructuralModel)
    cross_sheet_links: list[dict[str, Any]] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)

