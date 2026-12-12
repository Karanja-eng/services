"""POST /api/bim/qs-sync, GET /api/bim/boq, POST /api/bim/export-boq.

main.py:
    from app.routers import qs_sync
    app.include_router(qs_sync.router)
    qs_sync.service.rate_provider = <adapter over boq_generator rates>

SECURITY: replace require_project_access with your auth dependency before deploying.
"""
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from bim.qs.export import to_zip
from bim.qs.measure import MeasurementError
from bim.qs.service import QSService

PROJECT_ID = r"^[A-Za-z0-9_-]{1,64}$"
service = QSService()


def require_project_access() -> None:
    """Placeholder: allows everyone. Must check the caller owns the project."""


router = APIRouter(prefix="/api/bim", tags=["bim-qs"],
                   dependencies=[Depends(require_project_access)])


class Change(BaseModel):
    op: Literal["add", "modify", "delete"]
    entity: dict[str, Any]


class SyncRequest(BaseModel):
    project_id: str = Field(pattern=PROJECT_ID)
    entities_delta: list[Change] = Field(max_length=2000)


class ExportRequest(BaseModel):
    project_id: str = Field(pattern=PROJECT_ID)


@router.post("/qs-sync")
def qs_sync(req: SyncRequest):
    try:
        return service.sync(req.project_id, [c.model_dump() for c in req.entities_delta])
    except MeasurementError as exc:
        raise HTTPException(422, str(exc)) from exc


@router.get("/boq")
def get_boq(project_id: str = Query(pattern=PROJECT_ID)):
    return service.boq(project_id)


@router.post("/export-boq")
def export_boq(req: ExportRequest):
    data = to_zip(req.project_id, service.boq(req.project_id))
    return Response(data, media_type="application/zip", headers={
        "Content-Disposition": f'attachment; filename="BOQ-{req.project_id}.zip"'})
