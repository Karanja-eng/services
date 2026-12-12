"""DXF -> BIM auto-build pipeline.

POST /api/bim/import-dxf

Pipeline (each step is recorded in ``PipelineContext.trace``):

    1  ingest            LibreDWG -> raw entity list
    2  classify_sheets   sheet_classifier
    3  detect_storeys    storey_detector (elevation_mm per storey)
    4  rooms_apertures   room_classifier + aperture_detector
    5  mep               mep_classifier
    6  structural        structural model_builder (PyNite)
    7  link_elements     element_linker -> canonical model (cad_ifc.canonical)
    8  ifc_export        ifcopenshell -> temp .ifc
    9  manifest          BIM view manifest (storeys / sections / elevations)
    10 persist           bim_views table
    11 (response)        manifest + ifc_path + warnings

Steps 1-3 are fatal (no storeys -> no views). Steps 4-8 degrade to warnings.
"""

from __future__ import annotations

import importlib
import json
import logging
import math
import os
import shutil
import subprocess
import tempfile
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterator, Protocol

import sqlalchemy as sa
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/bim", tags=["bim"])

# --------------------------------------------------------------------------- #
# Constants
# --------------------------------------------------------------------------- #

PIPELINE_STEPS: tuple[str, ...] = (
    "ingest",
    "classify_sheets",
    "detect_storeys",
    "rooms_apertures",
    "mep",
    "structural",
    "link_elements",
    "ifc_export",
    "manifest",
    "persist",
)

DEFAULT_STOREY_HEIGHT_MM = 3000.0
MAX_UPLOAD_BYTES = int(os.environ.get("BIM_MAX_UPLOAD_MB", "200")) * 1024 * 1024
ALLOWED_SUFFIXES = (".dxf", ".dwg")
LIBREDWG_BIN = os.environ.get("LIBREDWG_DWGREAD", "dwgread")
LIBREDWG_TIMEOUT_S = int(os.environ.get("LIBREDWG_TIMEOUT_S", "180"))
LIBREDWG_CRITICAL_RC = 128  # dwgread: rc >= 128 means a critical (unrecoverable) error

# (id suffix, label, direction_deg) — compass bearing the elevation looks toward
ELEVATION_DIRECTIONS: tuple[tuple[str, str, float], ...] = (
    ("n", "North Elevation", 0.0),
    ("s", "South Elevation", 180.0),
    ("e", "East Elevation", 90.0),
    ("w", "West Elevation", 270.0),
)

# --------------------------------------------------------------------------- #
# DB table (Core; mirrors alembic/versions/0002_bim_views.py)
# --------------------------------------------------------------------------- #

metadata = sa.MetaData()

bim_views = sa.Table(
    "bim_views",
    metadata,
    sa.Column("id", sa.String(36), primary_key=True),
    sa.Column("project_id", sa.String(36), nullable=False),
    sa.Column("view_type", sa.String(16), nullable=False),
    sa.Column("label", sa.String(255), nullable=False),
    sa.Column("storey_id", sa.String(64), nullable=True),
    sa.Column("metadata_json", sa.JSON(), nullable=False),
    sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        server_default=sa.func.now(),
    ),
)

# --------------------------------------------------------------------------- #
# API models
# --------------------------------------------------------------------------- #


class ManifestStorey(BaseModel):
    id: str
    label: str
    elevation_mm: float
    dxf_layer_filter: list[str] = Field(default_factory=list)


class ManifestSection(BaseModel):
    id: str
    label: str
    cut_plane_mm: float


class ManifestElevation(BaseModel):
    id: str
    label: str
    direction_deg: float


class BIMManifest(BaseModel):
    storeys: list[ManifestStorey]
    sections: list[ManifestSection]
    elevations: list[ManifestElevation]
    details: list[dict[str, Any]] = Field(default_factory=list)
    ifc_path: str | None = None


class BIMImportResponse(BaseModel):
    manifest: BIMManifest
    ifc_path: str | None = None
    warnings: list[str] = Field(default_factory=list)


# --------------------------------------------------------------------------- #
# Errors
# --------------------------------------------------------------------------- #


class DXFParseError(Exception):
    """LibreDWG could not (fully) parse the file. ``partial`` holds any recovered entities."""

    def __init__(self, message: str, partial: list[dict[str, Any]] | None = None):
        super().__init__(message)
        self.partial = partial or []


class StageUnavailableError(RuntimeError):
    """A pipeline stage implementation could not be located (deployment problem)."""


class BIMImportError(Exception):
    def __init__(
        self,
        status_code: int,
        message: str,
        *,
        warnings: list[str] | None = None,
        partial: BIMManifest | None = None,
    ):
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.warnings = warnings or []
        self.partial = partial

    def to_http(self) -> HTTPException:
        return HTTPException(
            status_code=self.status_code,
            detail={
                "message": self.message,
                "warnings": self.warnings,
                "partial": self.partial.model_dump() if self.partial else None,
            },
        )


# --------------------------------------------------------------------------- #
# Pipeline context & stage interface
# --------------------------------------------------------------------------- #


@dataclass
class StoreyInfo:
    id: str
    label: str
    elevation_mm: float
    height_mm: float | None = None
    layers: list[str] = field(default_factory=list)


@dataclass
class PipelineContext:
    project_id: str
    dxf_path: Path
    entities: list[dict[str, Any]] = field(default_factory=list)
    sheets: Any = None
    storeys: list[StoreyInfo] = field(default_factory=list)
    rooms: Any = None
    apertures: Any = None
    mep: Any = None
    structural: Any = None
    canonical: Any = None
    ifc_path: str | None = None
    manifest: BIMManifest | None = None
    warnings: list[str] = field(default_factory=list)
    trace: list[str] = field(default_factory=list)


class PipelineStages(Protocol):
    def ingest(self, path: Path) -> list[dict[str, Any]]: ...
    def classify_sheets(self, entities: list[dict[str, Any]]) -> Any: ...
    def detect_storeys(self, entities: list[dict[str, Any]], sheets: Any) -> list[Any]: ...
    def classify_rooms(self, entities: list[dict[str, Any]], storeys: list[StoreyInfo]) -> Any: ...
    def detect_apertures(self, entities: list[dict[str, Any]], rooms: Any) -> Any: ...
    def classify_mep(self, entities: list[dict[str, Any]], storeys: list[StoreyInfo]) -> Any: ...
    def build_structural(self, entities: list[dict[str, Any]], storeys: list[StoreyInfo]) -> Any: ...
    def link_elements(self, **parts: Any) -> Any: ...
    def export_ifc(self, canonical: Any, path: Path) -> None: ...


# --------------------------------------------------------------------------- #
# LibreDWG ingest
# --------------------------------------------------------------------------- #


def libredwg_read_entities(path: Path) -> list[dict[str, Any]]:
    """Run LibreDWG ``dwgread`` and return the raw entity list.

    Raises DXFParseError (with any recovered entities in ``.partial``) on failure.
    """
    out_path = path.with_suffix(".json")
    cmd = [LIBREDWG_BIN, "-O", "json", "-o", str(out_path), str(path)]
    try:
        proc = subprocess.run(
            cmd, capture_output=True, text=True, timeout=LIBREDWG_TIMEOUT_S, check=False
        )
    except FileNotFoundError as exc:
        raise StageUnavailableError(f"LibreDWG binary not found: {LIBREDWG_BIN}") from exc
    except subprocess.TimeoutExpired as exc:
        raise DXFParseError(f"LibreDWG timed out after {LIBREDWG_TIMEOUT_S}s") from exc

    entities: list[dict[str, Any]] = []
    parse_problem: str | None = None
    try:
        data = json.loads(out_path.read_text(encoding="utf-8", errors="replace"))
        objects = data.get("OBJECTS", []) if isinstance(data, dict) else []
        entities = [o for o in objects if isinstance(o, dict)]
    except (OSError, ValueError) as exc:
        parse_problem = f"unreadable LibreDWG output: {exc}"
    finally:
        out_path.unlink(missing_ok=True)

    stderr_tail = (proc.stderr or "").strip()[-500:]
    if proc.returncode >= LIBREDWG_CRITICAL_RC or parse_problem:
        raise DXFParseError(
            f"LibreDWG failed (rc={proc.returncode}): {parse_problem or stderr_tail}",
            partial=entities,
        )
    if not entities:
        raise DXFParseError("LibreDWG returned no entities")
    if proc.returncode:
        log.warning("dwgread rc=%s (non-critical): %s", proc.returncode, stderr_tail)
    return entities


# --------------------------------------------------------------------------- #
# Default stage implementations (cad_intelligence / cad_ifc adapters)
# --------------------------------------------------------------------------- #

_STAGE_PACKAGES = (
    "cad_intelligence",
    "cad_intelligence.readers",
    "cad_intelligence.ingestion",
    "cad_intelligence.structural",
    "cad_ifc",
)


def _resolve_callable(module: str, names: tuple[str, ...]) -> Callable[..., Any]:
    for pkg in _STAGE_PACKAGES:
        target = f"{pkg}.{module}"
        try:
            mod = importlib.import_module(target)
        except ModuleNotFoundError as exc:
            # Only swallow "this module doesn't exist"; surface broken inner imports.
            if exc.name and target.startswith(exc.name):
                continue
            raise
        for name in names:
            fn = getattr(mod, name, None)
            if callable(fn):
                return fn
    raise StageUnavailableError(f"no implementation found for {module}.{'/'.join(names)}")


class CadIntelligenceStages:
    """Adapters over the cad_intelligence session R-W modules.

    Adjust the (module, function-name) pairs here if a module's public entry point differs.
    """

    def ingest(self, path: Path) -> list[dict[str, Any]]:
        return libredwg_read_entities(path)

    def classify_sheets(self, entities):
        return _resolve_callable("sheet_classifier", ("classify_sheets", "classify"))(entities)

    def detect_storeys(self, entities, sheets):
        return _resolve_callable("storey_detector", ("detect_storeys", "detect"))(entities, sheets)

    def classify_rooms(self, entities, storeys):
        return _resolve_callable("room_classifier", ("classify_rooms", "classify"))(entities, storeys)

    def detect_apertures(self, entities, rooms):
        return _resolve_callable("aperture_detector", ("detect_apertures", "detect"))(entities, rooms)

    def classify_mep(self, entities, storeys):
        return _resolve_callable("mep_classifier", ("classify_mep", "classify"))(entities, storeys)

    def build_structural(self, entities, storeys):
        return _resolve_callable("model_builder", ("build_structural_model", "build_model"))(
            entities, storeys
        )

    def link_elements(self, **parts):
        return _resolve_callable(
            "element_linker", ("build_canonical_model", "link_elements", "link")
        )(**parts)

    def export_ifc(self, canonical, path):
        _resolve_callable("ifc_export", ("export_ifc",))(canonical, str(path))


def get_stages() -> PipelineStages:
    return CadIntelligenceStages()


# --------------------------------------------------------------------------- #
# DB dependency
# --------------------------------------------------------------------------- #

_DB_DEP_CANDIDATES = (
    ("api.deps", "get_db"),
    ("database", "get_db"),
    ("db.session", "get_db"),
    ("app.database", "get_db"),
)


def get_db() -> Iterator[Session]:
    """Delegate to the project's session dependency (override via app.dependency_overrides)."""
    for mod_name, attr in _DB_DEP_CANDIDATES:
        try:
            fn = getattr(importlib.import_module(mod_name), attr, None)
        except ModuleNotFoundError:
            continue
        if fn is not None:
            yield from fn()
            return
    raise StageUnavailableError("no database session dependency found for bim_import")


# --------------------------------------------------------------------------- #
# Pipeline helpers
# --------------------------------------------------------------------------- #


def _field(item: Any, *names: str) -> Any:
    for n in names:
        v = item.get(n) if isinstance(item, dict) else getattr(item, n, None)
        if v is not None:
            return v
    return None


def normalize_storeys(raw: list[Any] | None, warnings: list[str]) -> list[StoreyInfo]:
    """Coerce storey_detector output into StoreyInfo; fill gaps; sort by elevation."""
    out: list[StoreyInfo] = []
    seen: set[str] = set()
    for i, item in enumerate(raw or []):
        sid = str(_field(item, "id", "storey_id") or f"storey-{i + 1}")
        if sid in seen:
            n = 2
            while f"{sid}-{n}" in seen:
                n += 1
            warnings.append(f"duplicate storey id '{sid}' renamed to '{sid}-{n}'")
            sid = f"{sid}-{n}"
        seen.add(sid)

        elev_raw = _field(item, "elevation_mm", "elevation")
        try:
            elev = float(elev_raw)
            if not math.isfinite(elev):
                raise ValueError
        except (TypeError, ValueError):
            elev = i * DEFAULT_STOREY_HEIGHT_MM
            warnings.append(f"storey '{sid}' has no valid elevation; assumed {elev:g} mm")

        h_raw = _field(item, "height_mm", "height")
        try:
            height = float(h_raw) if h_raw is not None else None
            if height is not None and (not math.isfinite(height) or height <= 0):
                height = None
        except (TypeError, ValueError):
            height = None

        layers = _field(item, "dxf_layer_filter", "layers", "dxf_layers") or []
        out.append(
            StoreyInfo(
                id=sid,
                label=str(_field(item, "label", "name") or f"Storey {i + 1}"),
                elevation_mm=elev,
                height_mm=height,
                layers=[str(x) for x in layers],
            )
        )
    out.sort(key=lambda s: s.elevation_mm)
    return out


def build_manifest(
    storeys: list[StoreyInfo],
    ifc_path: str | None,
    details: list[dict[str, Any]] | None = None,
) -> BIMManifest:
    """Storeys + a section at mid-storey height each + N/S/E/W elevations."""
    ordered = sorted(storeys, key=lambda s: s.elevation_mm)
    sections: list[ManifestSection] = []
    for i, st in enumerate(ordered):
        if i + 1 < len(ordered):
            height = ordered[i + 1].elevation_mm - st.elevation_mm
        else:
            height = st.height_mm or DEFAULT_STOREY_HEIGHT_MM
        if height <= 0:  # coincident storeys
            height = st.height_mm or DEFAULT_STOREY_HEIGHT_MM
        sections.append(
            ManifestSection(
                id=f"sec-{st.id}",
                label=f"Section @ {st.label}",
                cut_plane_mm=st.elevation_mm + height / 2.0,
            )
        )
    return BIMManifest(
        storeys=[
            ManifestStorey(
                id=s.id,
                label=s.label,
                elevation_mm=s.elevation_mm,
                dxf_layer_filter=s.layers,
            )
            for s in ordered
        ],
        sections=sections,
        elevations=[
            ManifestElevation(id=f"elev-{k}", label=label, direction_deg=deg)
            for k, label, deg in ELEVATION_DIRECTIONS
        ],
        details=details or [],
        ifc_path=ifc_path,
    )


def ifc_output_path(project_id: str) -> Path:
    base = Path(os.environ.get("BIM_IFC_DIR") or tempfile.gettempdir())
    base.mkdir(parents=True, exist_ok=True)
    return base / f"{project_id}.ifc"


def _soft_step(ctx: PipelineContext, name: str, fn: Callable[[], Any]) -> Any:
    """Run a non-fatal step: failures become warnings, the step is still traced."""
    try:
        return fn()
    except StageUnavailableError as exc:
        ctx.warnings.append(f"{name} skipped: {exc}")
    except Exception as exc:  # noqa: BLE001 - degrade, never abort on optional stages
        log.exception("bim_import step %s failed", name)
        ctx.warnings.append(f"{name} failed: {exc}")
    finally:
        ctx.trace.append(name)
    return None


def load_detail_views(db: Session, project_id: str) -> list[dict[str, Any]]:
    rows = db.execute(
        sa.select(bim_views)
        .where(bim_views.c.project_id == project_id, bim_views.c.view_type == "detail")
        .order_by(bim_views.c.created_at)
    ).mappings()
    return [
        {
            "id": (r["metadata_json"] or {}).get("view_id", r["id"]),
            "label": r["label"],
            "storey_id": r["storey_id"],
            "metadata": r["metadata_json"] or {},
        }
        for r in rows
    ]


def persist_manifest(db: Session, project_id: str, manifest: BIMManifest) -> None:
    """Replace all generated views for the project; user-added 'detail' rows are kept."""
    now = datetime.now(timezone.utc)

    def row(view_type: str, label: str, storey_id: str | None, md: dict[str, Any]) -> dict[str, Any]:
        return {
            "id": str(uuid.uuid4()),
            "project_id": project_id,
            "view_type": view_type,
            "label": label,
            "storey_id": storey_id,
            "metadata_json": md,
            "created_at": now,
        }

    rows = [
        row(
            "storey",
            s.label,
            s.id,
            {"view_id": s.id, "elevation_mm": s.elevation_mm, "dxf_layer_filter": s.dxf_layer_filter},
        )
        for s in manifest.storeys
    ]
    rows += [
        row(
            "section",
            s.label,
            s.id.removeprefix("sec-"),
            {"view_id": s.id, "cut_plane_mm": s.cut_plane_mm},
        )
        for s in manifest.sections
    ]
    rows += [
        row("elevation", e.label, None, {"view_id": e.id, "direction_deg": e.direction_deg})
        for e in manifest.elevations
    ]
    if manifest.ifc_path:
        rows.append(row("model", "IFC model", None, {"ifc_path": manifest.ifc_path}))

    try:
        db.execute(
            sa.delete(bim_views).where(
                bim_views.c.project_id == project_id, bim_views.c.view_type != "detail"
            )
        )
        db.execute(sa.insert(bim_views), rows)
        db.commit()
    except Exception:
        db.rollback()
        raise


# --------------------------------------------------------------------------- #
# Pipeline
# --------------------------------------------------------------------------- #


def _partial_failure(
    ctx: PipelineContext, stages: PipelineStages, message: str, partial: list[dict[str, Any]]
) -> BIMImportError:
    """After a parse failure: try to salvage storeys from recovered entities."""
    partial_manifest: BIMManifest | None = None
    if partial:
        try:
            sheets = stages.classify_sheets(partial)
            storeys = normalize_storeys(stages.detect_storeys(partial, sheets), ctx.warnings)
            if storeys:
                partial_manifest = build_manifest(storeys, None)
        except Exception as exc:  # noqa: BLE001
            log.warning("partial recovery failed: %s", exc)
            ctx.warnings.append(f"partial recovery failed: {exc}")
    return BIMImportError(422, message, warnings=ctx.warnings, partial=partial_manifest)


def run_pipeline(ctx: PipelineContext, stages: PipelineStages, db: Session) -> BIMManifest:
    # 1 ── ingest
    try:
        ctx.entities = stages.ingest(ctx.dxf_path)
        ctx.trace.append("ingest")
    except DXFParseError as exc:
        raise _partial_failure(ctx, stages, f"DXF parse failed: {exc}", exc.partial) from exc
    if not ctx.entities:
        raise BIMImportError(422, "DXF contains no entities", warnings=ctx.warnings)

    # 2 ── sheet classification
    try:
        ctx.sheets = stages.classify_sheets(ctx.entities)
    except StageUnavailableError:
        raise
    except Exception as exc:  # noqa: BLE001
        log.exception("sheet classification failed")
        raise BIMImportError(422, f"sheet classification failed: {exc}", warnings=ctx.warnings) from exc
    ctx.trace.append("classify_sheets")

    # 3 ── storey detection + elevations
    try:
        ctx.storeys = normalize_storeys(stages.detect_storeys(ctx.entities, ctx.sheets), ctx.warnings)
    except StageUnavailableError:
        raise
    except Exception as exc:  # noqa: BLE001
        log.exception("storey detection failed")
        raise BIMImportError(422, f"storey detection failed: {exc}", warnings=ctx.warnings) from exc
    ctx.trace.append("detect_storeys")
    if not ctx.storeys:
        raise BIMImportError(422, "no storeys detected in DXF", warnings=ctx.warnings)

    # 4 ── rooms + apertures
    def _rooms_apertures() -> None:
        ctx.rooms = stages.classify_rooms(ctx.entities, ctx.storeys)
        ctx.apertures = stages.detect_apertures(ctx.entities, ctx.rooms)

    _soft_step(ctx, "rooms_apertures", _rooms_apertures)

    # 5 ── MEP
    ctx.mep = _soft_step(ctx, "mep", lambda: stages.classify_mep(ctx.entities, ctx.storeys))

    # 6 ── structural model
    ctx.structural = _soft_step(
        ctx, "structural", lambda: stages.build_structural(ctx.entities, ctx.storeys)
    )

    # 7 ── canonical model
    ctx.canonical = _soft_step(
        ctx,
        "link_elements",
        lambda: stages.link_elements(
            storeys=ctx.storeys,
            rooms=ctx.rooms,
            apertures=ctx.apertures,
            mep=ctx.mep,
            structural=ctx.structural,
        ),
    )

    # 8 ── IFC export
    def _export() -> str:
        if ctx.canonical is None:
            raise RuntimeError("no canonical model available")
        final = ifc_output_path(ctx.project_id)
        tmp = final.with_name(f"{final.stem}.{uuid.uuid4().hex[:8]}.tmp.ifc")
        try:
            stages.export_ifc(ctx.canonical, tmp)
            if not tmp.exists() or tmp.stat().st_size == 0:
                raise RuntimeError("IFC exporter produced no output")
            os.replace(tmp, final)
        finally:
            tmp.unlink(missing_ok=True)
        return str(final)

    ctx.ifc_path = _soft_step(ctx, "ifc_export", _export)
    if ctx.ifc_path is None:
        ctx.warnings.append("IFC export unavailable; manifest returned without ifc_path")

    # 9 ── manifest
    try:
        ctx.manifest = build_manifest(ctx.storeys, ctx.ifc_path, load_detail_views(db, ctx.project_id))
    finally:
        ctx.trace.append("manifest")

    # 10 ── persist
    try:
        persist_manifest(db, ctx.project_id, ctx.manifest)
    except Exception as exc:
        log.exception("persisting bim_views failed")
        if ctx.ifc_path:
            Path(ctx.ifc_path).unlink(missing_ok=True)
        raise BIMImportError(500, "failed to persist BIM views", warnings=ctx.warnings) from exc
    finally:
        ctx.trace.append("persist")

    return ctx.manifest


# --------------------------------------------------------------------------- #
# Route
# --------------------------------------------------------------------------- #


def _save_upload(file: UploadFile, dest: Path) -> None:
    written = 0
    with dest.open("wb") as fh:
        while chunk := file.file.read(1024 * 1024):
            written += len(chunk)
            if written > MAX_UPLOAD_BYTES:
                raise HTTPException(413, f"file exceeds {MAX_UPLOAD_BYTES // (1024 * 1024)} MB limit")
            fh.write(chunk)
    if written == 0:
        raise HTTPException(422, "uploaded file is empty")


@router.post(
    "/import-dxf",
    response_model=BIMImportResponse,
    responses={
        413: {"description": "Upload too large"},
        422: {"description": "DXF parse failure (detail.partial carries recovered storeys, if any)"},
        503: {"description": "Pipeline stage not deployed"},
    },
)
def import_dxf(
    file: UploadFile = File(...),
    project_id: str = Form(...),
    db: Session = Depends(get_db),
    stages: PipelineStages = Depends(get_stages),
) -> BIMImportResponse:
    try:
        pid = str(uuid.UUID(project_id))
    except ValueError:
        raise HTTPException(422, "project_id must be a UUID") from None

    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise HTTPException(422, f"unsupported file type '{suffix or 'none'}'; expected .dxf or .dwg")

    workdir = Path(tempfile.mkdtemp(prefix="bim_import_"))
    try:
        dxf_path = workdir / f"input{suffix}"  # client-supplied name is never used on disk
        _save_upload(file, dxf_path)
        ctx = PipelineContext(project_id=pid, dxf_path=dxf_path)
        try:
            manifest = run_pipeline(ctx, stages, db)
        except BIMImportError as err:
            raise err.to_http() from err
        except StageUnavailableError as exc:
            log.error("bim_import stage unavailable: %s", exc)
            raise HTTPException(503, str(exc)) from exc
        return BIMImportResponse(manifest=manifest, ifc_path=ctx.ifc_path, warnings=ctx.warnings)
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
