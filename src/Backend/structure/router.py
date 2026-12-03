"""Unified Structure Builder FastAPI router (/api/structure)."""

from __future__ import annotations

import io
import uuid
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .bar_bending_schedule import BarBendingSchedule, BarBendingScheduleGenerator
from .member_pipeline import (
    BeamDesignParams,
    ColumnDesignParams,
    FoundationDesignParams,
    MemberPipeline,
    MemberResult,
    SlabDesignParams,
    StructureResult,
)

router = APIRouter()

_MEMBER_STORE: dict[str, MemberResult] = {}
_PROJECT_BBS: dict[str, BarBendingSchedule] = {}
_ASSEMBLIES: dict[str, list[str]] = {}


class FullStructureRequest(BaseModel):
    pulse_job_id: str
    code: Literal["BS8110", "EC2"] = "BS8110"


class AssembleDrawingsRequest(BaseModel):
    member_refs: list[str] = Field(default_factory=list)
    sheet_size: Literal["A1", "A2", "A3"] = "A3"


def _store_member(res: MemberResult) -> MemberResult:
    _MEMBER_STORE[res.member_id] = res
    return res


@router.post("/design/beam", response_model=MemberResult)
async def design_beam(params: BeamDesignParams) -> MemberResult:
    return _store_member(MemberPipeline().run_beam(params))


@router.post("/design/column", response_model=MemberResult)
async def design_column(params: ColumnDesignParams) -> MemberResult:
    return _store_member(MemberPipeline().run_column(params))


@router.post("/design/slab", response_model=MemberResult)
async def design_slab(params: SlabDesignParams) -> MemberResult:
    return _store_member(MemberPipeline().run_slab(params))


@router.post("/design/foundation", response_model=MemberResult)
async def design_foundation(params: FoundationDesignParams) -> MemberResult:
    return _store_member(MemberPipeline().run_foundation(params))


@router.post("/design/full-structure", response_model=StructureResult)
async def design_full_structure(body: FullStructureRequest, request: Request) -> StructureResult:
    store = getattr(request.app.state, "cad_job_store", None)
    if store is None:
        raise HTTPException(status_code=404, detail="CAD job store not initialized")
    state = store.get_state(body.pulse_job_id)
    if state is None or state.result is None:
        raise HTTPException(status_code=404, detail=f"Completed Pulse job '{body.pulse_job_id}' not found")
    res = MemberPipeline().run_full_structure(state.result, code=body.code)
    for m in res.members:
        _MEMBER_STORE[m.member_id] = m
    _PROJECT_BBS[body.pulse_job_id] = res.combined_bbs
    return res


@router.get("/bbs/{member_ref}", response_model=BarBendingSchedule)
async def get_member_bbs(member_ref: str) -> BarBendingSchedule:
    res = _MEMBER_STORE.get(member_ref)
    if res is None:
        raise HTTPException(status_code=404, detail=f"Member '{member_ref}' not found")
    return res.bbs


@router.get("/bbs/{member_ref}/csv")
async def get_member_bbs_csv(member_ref: str) -> StreamingResponse:
    res = _MEMBER_STORE.get(member_ref)
    if res is None:
        raise HTTPException(status_code=404, detail=f"Member '{member_ref}' not found")
    csv_text = BarBendingScheduleGenerator().to_csv(res.bbs)
    return StreamingResponse(
        iter([csv_text]),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=BBS_{member_ref}.csv"},
    )


@router.get("/bbs/project/{project_id}", response_model=BarBendingSchedule)
async def get_project_bbs(project_id: str) -> BarBendingSchedule:
    bbs = _PROJECT_BBS.get(project_id)
    if bbs is None:
        raise HTTPException(status_code=404, detail=f"Project BBS '{project_id}' not found")
    return bbs


@router.get("/cad/{member_ref}")
async def get_member_cad(member_ref: str) -> StreamingResponse:
    res = _MEMBER_STORE.get(member_ref)
    if res is None or res.dxf_bytes is None:
        raise HTTPException(status_code=404, detail=f"CAD drawing for '{member_ref}' not found")
    return StreamingResponse(
        io.BytesIO(res.dxf_bytes),
        media_type="application/dxf",
        headers={"Content-Disposition": f"attachment; filename={member_ref}.dxf"},
    )


@router.post("/assemble-drawings")
async def assemble_drawings(body: AssembleDrawingsRequest) -> dict[str, Any]:
    job_id = str(uuid.uuid4())
    _ASSEMBLIES[job_id] = body.member_refs
    return {"job_id": job_id, "sheet_size": body.sheet_size, "member_count": len(body.member_refs)}
