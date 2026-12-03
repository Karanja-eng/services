"""Paste into src/Backend/drawing_intelligence/router.py.

Merge the imports with those already at the top of router.py, and use the
router object / get_db dependency that file already has. Adjust the two model
imports below (AnalysisRunRecord = the ORM class behind fundi_analysis_runs).
"""

from __future__ import annotations

import logging
from dataclasses import asdict, dataclass, field
from typing import Any
from uuid import UUID

from fastapi import Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .load_generator import generate_default_loads
from .structural_feed import build_analytical_model

# from .router_deps import get_db
# from ..models import AnalysisRunRecord

logger = logging.getLogger(__name__)


class BuildStructuralModelRequest(BaseModel):
    project_id: UUID
    include_loads: bool = True


class BuildStructuralModelResponse(BaseModel):
    model_id: str
    node_count: int
    element_count: int
    support_count: int
    warnings: list[str]
    errors: list[str]
    ready_for_analysis: bool


@dataclass
class StructuralInputs:
    canonical_objects: list = field(default_factory=list)
    detected_storeys: list = field(default_factory=list)
    detected_grids: list = field(default_factory=list)
    classified_rooms: list = field(default_factory=list)
    storey: Any = None  # storey used for load intensities (roof detection)


def _load_structural_inputs(db: Session, project_id: str, source_doc_id: str) -> StructuralInputs:
    """Load canonical objects, storeys, grids and rooms for this project/drawing.

    Wire this to the store the existing drawing endpoints read from. Until it
    is wired the endpoint answers 501 instead of saving an empty model.
    """
    raise HTTPException(
        status_code=501,
        detail="Structural input loader is not wired to the canonical object store yet.",
    )


def _save_run(db: Session, values: dict[str, Any]) -> None:
    """Insert one AnalysisRunRecord, using only columns the model actually has."""
    columns = set(AnalysisRunRecord.__table__.columns.keys())  # noqa: F821
    db.add(AnalysisRunRecord(**{k: v for k, v in values.items() if k in columns}))  # noqa: F821


@router.post(  # noqa: F821
    "/api/drawing/{source_doc_id}/build-structural-model",
    response_model=BuildStructuralModelResponse,
)
def build_structural_model_endpoint(
    source_doc_id: str,
    body: BuildStructuralModelRequest,
    db: Session = Depends(get_db),  # noqa: F821
) -> BuildStructuralModelResponse:
    inputs = _load_structural_inputs(db, str(body.project_id), source_doc_id)
    model = build_analytical_model(
        inputs.canonical_objects, inputs.detected_storeys, inputs.detected_grids
    )

    load_cases: list = []
    combinations: list = []
    if body.include_loads:
        load_cases, combinations = generate_default_loads(
            model, inputs.classified_rooms, inputs.storey
        )
        model.warnings.append(
            "Load cases are PRELIMINARY and auto-generated from the drawing; engineer must verify."
        )

    model_dict = model.to_dict()
    load_dict = {
        "load_cases": [asdict(c) for c in load_cases],
        "combinations": [asdict(c) for c in combinations],
    }
    try:
        _save_run(
            db,
            {
                "id": model.model_id,
                "model_id": model.model_id,
                "project_id": str(body.project_id),
                "source_doc_id": source_doc_id,
                "status": "built_not_run",
                "model": model_dict,
                "model_json": model_dict,
                "analysis_model": model_dict,
                "load_cases": load_dict,
                "load_cases_json": load_dict,
                "loads": load_dict,
                "warnings": model.warnings,
                "errors": model.errors,
            },
        )
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Failed saving analysis run for %s", source_doc_id)
        raise HTTPException(status_code=500, detail="Failed to save the analysis model.")

    return BuildStructuralModelResponse(
        model_id=model.model_id,
        node_count=len(model.nodes),
        element_count=len(model.elements),
        support_count=len(model.supports),
        warnings=model.warnings,
        errors=model.errors,
        ready_for_analysis=not model.errors,
    )
