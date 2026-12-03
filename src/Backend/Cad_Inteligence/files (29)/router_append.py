# ===== APPEND TO src/Backend/drawing_intelligence/router.py =====
# Uses `router`, `get_db` and `load_raw_sheet` already present in router.py's namespace.
# Hoist the imports below to the top of router.py if your linter requires it.

import json as _json
import uuid as _uuid
from uuid import UUID

from fastapi import Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import ARRAY, JSON, MetaData, Table, insert, select, update
from sqlalchemy.exc import SQLAlchemyError

try:
    from .sheet_identifier import SheetIdentification, identify_sheet
    from .storey_detector import DetectedStorey, detect_storeys
except ImportError:
    from sheet_identifier import SheetIdentification, identify_sheet
    from storey_detector import DetectedStorey, detect_storeys


class DetectStoreysRequest(BaseModel):
    project_id: UUID | None = None


def _load_sheet_or_404(source_doc_id: str, db):
    try:
        raw_sheet = load_raw_sheet(source_doc_id, db)
    except (LookupError, FileNotFoundError):
        raw_sheet = None
    if raw_sheet is None:
        raise HTTPException(status_code=404, detail=f"No raw sheet for source document {source_doc_id}")
    return raw_sheet


def _coerce_for_column(column, value):
    """Convert ``value`` to what the reflected column type expects."""
    if value is None:
        return None
    try:
        python_type = column.type.python_type
    except NotImplementedError:
        python_type = None
    if python_type is _uuid.UUID:
        return value if isinstance(value, _uuid.UUID) else _uuid.UUID(str(value))
    if isinstance(column.type, (JSON, ARRAY)):
        return value
    if isinstance(value, (list, dict)):
        return _json.dumps(value)
    if python_type is str:
        return str(value)
    return value


def _upsert_storeys(db, project_id: UUID, source_doc_id: str, storeys: list[DetectedStorey]) -> None:
    """Upsert into fundi_storeys keyed on the deterministic storey id.

    The table is reflected, and only columns that exist are written, so this
    works with whichever of id/storey_id is the primary key.
    """
    table = Table("fundi_storeys", MetaData(), autoload_with=db.get_bind())
    columns = set(table.c.keys())
    key_name = "storey_id" if "storey_id" in columns else "id"
    if key_name not in columns:
        raise HTTPException(status_code=500, detail="fundi_storeys has no id/storey_id column")

    try:
        for storey in storeys:
            candidate = {
                key_name: storey.storey_id,
                "project_id": project_id,
                "source_doc_id": source_doc_id,
                "name": storey.name,
                "level_m": storey.level_m,
                "height_m": storey.height_m,
                "ordinal": storey.ordinal,
                "source": storey.source,
                "confidence": storey.confidence,
                "source_refs": storey.source_refs,
            }
            values = {
                name: _coerce_for_column(table.c[name], value)
                for name, value in candidate.items()
                if name in columns
            }
            key_column = table.c[key_name]
            exists = db.execute(
                select(key_column).where(key_column == values[key_name])
            ).first()
            if exists:
                changes = {k: v for k, v in values.items() if k != key_name}
                if changes:
                    db.execute(update(table).where(key_column == values[key_name]).values(**changes))
            else:
                db.execute(insert(table).values(**values))
        db.commit()
    except SQLAlchemyError as exc:
        db.rollback()
        raise HTTPException(status_code=500, detail=f"Failed to persist storeys: {exc.__class__.__name__}") from exc


@router.post("/{source_doc_id}/identify-sheet", response_model=SheetIdentification)
def identify_sheet_endpoint(source_doc_id: str, db=Depends(get_db)) -> SheetIdentification:
    raw_sheet = _load_sheet_or_404(source_doc_id, db)
    return identify_sheet(raw_sheet)


@router.post("/{source_doc_id}/detect-storeys", response_model=list[DetectedStorey])
def detect_storeys_endpoint(
    source_doc_id: str,
    body: DetectStoreysRequest | None = None,
    db=Depends(get_db),
) -> list[DetectedStorey]:
    raw_sheet = _load_sheet_or_404(source_doc_id, db)
    storeys = detect_storeys(raw_sheet, identify_sheet(raw_sheet))
    if body is not None and body.project_id is not None:
        _upsert_storeys(db, body.project_id, source_doc_id, storeys)
    return storeys
