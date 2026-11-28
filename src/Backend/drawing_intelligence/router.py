"""
FastAPI router for the Drawing Intelligence pipeline.
Mounted at /api/drawing/ in src/Backend/main.py.
"""
from __future__ import annotations

import os
import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from .ingestion import ingest_drawing
from .spatial import interpret_spatial
from .classifier import classify_sheet
from .structural_proposals import generate_proposals
from .qs_measurements import measure_from_spatial

router = APIRouter(prefix="/api/drawing", tags=["drawing-intelligence"])

# ---------------------------------------------------------------------------
# Upload storage (temp — replace with project-scoped storage in Phase 7)
# ---------------------------------------------------------------------------
UPLOAD_DIR = Path(os.environ.get("FUNDI_UPLOAD_DIR", "/tmp/fundi_drawings"))
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)

_ALLOWED_EXTS = {".dxf", ".dwg", ".pdf", ".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp"}


def _file_path(file_id: str, suffix: str) -> Path:
    return UPLOAD_DIR / f"{file_id}{suffix}"


def _find_file(file_id: str) -> Path:
    for ext in _ALLOWED_EXTS:
        p = _file_path(file_id, ext)
        if p.exists():
            return p
    raise HTTPException(status_code=404, detail=f"File {file_id!r} not found.")


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.post("/upload")
async def upload_drawing(file: UploadFile = File(...)) -> dict[str, Any]:
    """Save a drawing file and return its file_id and source_hash."""
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in _ALLOWED_EXTS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type '{suffix}'. "
                   f"Allowed: {', '.join(sorted(_ALLOWED_EXTS))}",
        )
    file_id = str(uuid.uuid4())
    dest = _file_path(file_id, suffix)
    with open(dest, "wb") as fh:
        shutil.copyfileobj(file.file, fh)
    # Quick hash without full ingestion pipeline
    import hashlib
    h = hashlib.sha256()
    with open(dest, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return {"file_id": file_id, "source_hash": h.hexdigest(), "filename": file.filename}


@router.post("/ingest/{file_id}")
async def ingest(file_id: str) -> dict[str, Any]:
    """
    Run full ingestion: load drawing, detect units, extract entities.
    Returns NormalisedDrawingDocument serialised to JSON.
    """
    path = _find_file(file_id)
    try:
        doc = ingest_drawing(path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    return {
        "source_hash": doc.source_hash,
        "file_format": doc.file_format,
        "units": {
            "declared": doc.units_report.declared,
            "detected": doc.units_report.detected,
            "to_m": doc.units_report.to_m,
            "declared_ok": doc.units_report.declared_ok,
            "needs_calibration": doc.units_report.needs_calibration,
            "confidence": doc.units_report.confidence,
            "signals": doc.units_report.signals,
            "note": doc.units_report.note,
        },
        "sheets": [
            {
                "name": s.name,
                "source": s.source,
                "entity_count": len(s.entities),
                "bounding_box": s.bounding_box,
            }
            for s in doc.sheets
        ],
        "metadata": doc.metadata,
        "warnings": doc.warnings,
    }


@router.post("/spatial/{file_id}")
async def spatial(file_id: str) -> dict[str, Any]:
    """Run spatial interpretation: walls, rooms, columns, grid."""
    path = _find_file(file_id)
    try:
        doc = ingest_drawing(path)
        spatial_doc = interpret_spatial(doc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    return {
        "walls": [
            {"id": w.id, "start": w.start, "end": w.end,
             "thickness": w.thickness, "is_structural": w.is_structural}
            for w in spatial_doc.walls
        ],
        "rooms": [
            {"id": r.id, "label": r.label, "area": r.area,
             "centroid": r.centroid, "boundary": r.boundary}
            for r in spatial_doc.rooms
        ],
        "columns": [
            {"id": c.id, "position": c.position,
             "width": c.width, "depth": c.depth}
            for c in spatial_doc.columns
        ],
        "grid": {
            "x_lines": spatial_doc.grid.x_lines,
            "y_lines": spatial_doc.grid.y_lines,
        } if spatial_doc.grid else None,
        "openings": [],
        "metadata": spatial_doc.metadata,
        "warnings": spatial_doc.warnings,
    }


@router.get("/review/{file_id}")
async def review(file_id: str) -> dict[str, Any]:
    """
    Return classified geometry for the drawing review / correction UI.
    Groups entities by semantic class with evidence.
    """
    path = _find_file(file_id)
    try:
        doc = ingest_drawing(path)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    classified_sheets = []
    for sheet in doc.sheets:
        cs = classify_sheet(sheet)
        classified_sheets.append({
            "name": cs.name,
            "summary": cs.summary,
            "warnings": cs.warnings,
            "entities": [
                {
                    "type": ce.entity.entity_type,
                    "layer": ce.entity.layer,
                    "semantic": ce.classification.semantic,
                    "confidence": ce.classification.confidence,
                    "evidence": ce.classification.evidence[:3],  # top 3 reasons
                }
                for ce in cs.entities
            ],
        })

    return {
        "file_id": file_id,
        "file_format": doc.file_format,
        "sheets": classified_sheets,
        "warnings": doc.warnings,
    }


@router.post("/structural-proposals/{file_id}")
async def structural_proposals(file_id: str) -> dict[str, Any]:
    """
    Full pipeline: ingest → spatial → structural proposals.
    Returns columns, beams, slabs, supports, assumptions, warnings.
    """
    path = _find_file(file_id)
    try:
        doc = ingest_drawing(path)
        spatial_doc = interpret_spatial(doc)
        proposals = generate_proposals(spatial_doc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    return {
        "columns": [
            {"id": c.id, "position": c.position, "source": c.source,
             "width": c.width, "depth": c.depth, "evidence": c.evidence}
            for c in proposals.columns
        ],
        "beams": [
            {"id": b.id, "start": b.start, "end": b.end,
             "source": b.source, "evidence": b.evidence}
            for b in proposals.beams
        ],
        "slabs": [
            {"id": s.id, "area": s.area, "source_room_id": s.source_room_id,
             "evidence": s.evidence, "boundary": s.boundary}
            for s in proposals.slabs
        ],
        "supports": [
            {"id": s.id, "node_id": s.node_id, "kind": s.kind}
            for s in proposals.supports
        ],
        "assumptions": proposals.assumptions,
        "warnings": proposals.warnings,
        "metadata": proposals.metadata,
    }


@router.post("/qs-measurements/{file_id}")
async def qs_measurements(file_id: str, storey_height_m: float = 3.0) -> dict[str, Any]:
    """
    Full pipeline: ingest → spatial → NRM2 QS measurements.
    Returns room areas, perimeters, wall lengths, and totals.
    """
    path = _find_file(file_id)
    try:
        doc = ingest_drawing(path)
        spatial_doc = interpret_spatial(doc)
        qs_doc = measure_from_spatial(spatial_doc, storey_height_m=storey_height_m)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    return {
        "room_measurements": [
            {
                "room_id": r.room_id,
                "label": r.label,
                "gross_floor_area_m2": r.gross_floor_area_m2,
                "perimeter_m": r.perimeter_m,
                "net_floor_area_m2": r.net_floor_area_m2,
                "wall_lengths": r.wall_lengths,
                "opening_count": r.opening_count,
                "measurement_basis": r.measurement_basis,
            }
            for r in qs_doc.room_measurements
        ],
        "wall_measurements": [
            {
                "wall_id": w.wall_id,
                "length_m": w.length_m,
                "thickness_m": w.thickness_m,
                "is_structural": w.is_structural,
                "face_area_m2": w.face_area_m2,
                "assumed_storey_height_m": w.assumed_storey_height_m,
            }
            for w in qs_doc.wall_measurements
        ],
        "total_gfa_m2": qs_doc.total_gfa_m2,
        "total_wall_length_m": qs_doc.total_wall_length_m,
        "total_structural_wall_length_m": qs_doc.total_structural_wall_length_m,
        "metadata": qs_doc.metadata,
        "warnings": qs_doc.warnings,
    }
