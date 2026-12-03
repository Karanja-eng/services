"""Add the contents of this file to src/Backend/drawing_intelligence/router.py.

Imports go at the top of router.py (skip any already present). The endpoint
reuses the router's existing `router` and `get_db`. `_load_sheet_and_rooms`
must be your existing loader: it returns (raw_sheet, classified_rooms) for a
source document, or None when the document is not found.
If the router is mounted with an /api/drawing prefix, change the path to
"/{source_doc_id}/classify-mep".
"""
from typing import Any
from uuid import UUID

from fastapi import Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .mep_classifier import classify_mep_entities, result_to_dict


class ClassifyMEPRequest(BaseModel):
    project_id: UUID


class MEPEntityOut(BaseModel):
    entity_id: str
    mep_type: str
    discipline: str
    position: dict[str, float]
    room_id: str | None
    geometry: dict[str, Any]
    attributes: dict[str, Any]
    source_refs: list[str]
    confidence: float
    evidence: list[str]
    count: int
    unit: str
    length_m: float | None


class ClassifyMEPResponse(BaseModel):
    source_doc_id: str
    project_id: UUID
    by_discipline: dict[str, list[MEPEntityOut]]
    warnings: list[str]
    summary: dict[str, Any]


@router.post(
    "/api/drawing/{source_doc_id}/classify-mep",
    response_model=ClassifyMEPResponse,
    status_code=200,
)
def classify_mep(
    source_doc_id: str,
    body: ClassifyMEPRequest,
    db: Session = Depends(get_db),
) -> ClassifyMEPResponse:
    loaded = _load_sheet_and_rooms(db, source_doc_id, body.project_id)
    if loaded is None:
        raise HTTPException(status_code=404, detail="Source document not found")
    raw_sheet, classified_rooms = loaded

    result = classify_mep_entities(raw_sheet, classified_rooms)
    payload = result_to_dict(result)
    return ClassifyMEPResponse(
        source_doc_id=source_doc_id,
        project_id=body.project_id,
        by_discipline=payload["by_discipline"],
        warnings=payload["warnings"],
        summary=payload["summary"],
    )
