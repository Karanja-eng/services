"""Paste into src/Backend/drawing_intelligence/router.py.

Merge the imports with the ones already at the top of router.py, and use the
router object / get_db dependency / QsTakeoffRecord import that file already has.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from fastapi import Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .qs_feed import QSFeedResult, QSMeasurement, generate_qs_feed

# These three already exist in router.py / the models package; adjust the
# import paths here to match the repo.
# from .router_deps import get_db
# from ..models import QsTakeoffRecord

logger = logging.getLogger(__name__)


class GenerateQSFeedRequest(BaseModel):
    project_id: UUID


@dataclass
class SpatialInputs:
    wall_pairs: list = field(default_factory=list)
    classified_rooms: list = field(default_factory=list)
    openings: list = field(default_factory=list)
    mep_entities: list = field(default_factory=list)
    canonical_objects: list = field(default_factory=list)
    storey: Any = None


def _load_spatial_inputs(db: Session, source_doc_id: str) -> SpatialInputs:
    """Load the spatial results already produced for this drawing.

    Wire this to whatever the existing drawing endpoints read their results
    from (the same source the room/opening/MEP/storey results are served from).
    Until it is wired, the endpoint answers 501 rather than saving empty data.
    """
    raise HTTPException(
        status_code=501,
        detail="Spatial data loader is not wired to the drawing result store yet.",
    )


def _record_values(
    measurement: QSMeasurement, project_id: str, source_doc_id: str
) -> dict[str, Any]:
    """All candidate column values for one measurement; filtered per model below."""
    return {
        "id": measurement.id,
        "measurement_id": measurement.id,
        "project_id": project_id,
        "source_doc_id": source_doc_id,
        "item_code": measurement.item_code,
        "nrm2_code": measurement.item_code,
        "description": measurement.description,
        "quantity": measurement.quantity,
        "gross_quantity": measurement.quantity,
        "net_quantity": measurement.net_quantity,
        "unit": measurement.unit,
        "storey": measurement.storey,
        "room_id": measurement.room_id,
        "measurement_basis": measurement.measurement_basis,
        "confidence": measurement.confidence,
        "notes": measurement.notes,
        "deductions": [d.__dict__ for d in measurement.deductions],
        "source_object_ids": measurement.source_object_ids,
        "source": "drawing_auto",
    }


def _save_takeoffs(db: Session, result: QSFeedResult) -> int:
    """Insert one QsTakeoffRecord per measurement, using only columns the model has."""
    columns = set(QsTakeoffRecord.__table__.columns.keys())  # noqa: F821
    for measurement in result.measurements:
        values = _record_values(measurement, result.project_id, result.source_doc_id)
        row = {key: value for key, value in values.items() if key in columns}
        db.add(QsTakeoffRecord(**row))  # noqa: F821
    return len(result.measurements)


@router.post("/api/drawing/{source_doc_id}/generate-qs-feed")  # noqa: F821
def generate_qs_feed_endpoint(
    source_doc_id: str,
    body: GenerateQSFeedRequest,
    db: Session = Depends(get_db),  # noqa: F821
) -> dict:
    inputs = _load_spatial_inputs(db, source_doc_id)
    result = generate_qs_feed(
        wall_pairs=inputs.wall_pairs,
        classified_rooms=inputs.classified_rooms,
        openings=inputs.openings,
        mep_entities=inputs.mep_entities,
        canonical_objects=inputs.canonical_objects,
        storey=inputs.storey,
        project_id=str(body.project_id),
        source_doc_id=source_doc_id,
    )
    try:
        _save_takeoffs(db, result)
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed saving QS takeoffs for %s", source_doc_id)
        raise HTTPException(status_code=500, detail="Failed to save QS takeoffs.")
    return result.to_dict()
