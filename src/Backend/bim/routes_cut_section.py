"""
POST /api/bim/cut-section

Wiring (one line, in your app factory):

    from bim.routes_cut_section import build_router
    app.include_router(build_router(load_entities=load_canonical_entities))

`load_entities(project_id) -> list[dict]` (sync or async) must return the
canonical model entities for the project and raise KeyError/LookupError if the
project does not exist. It is injected so this route has no hidden dependency
on how your model store is implemented.
"""
from __future__ import annotations

import inspect
from typing import Any, Callable, List, Literal, Optional

from fastapi import APIRouter, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from .section_cutter import cut_section


class CutPlaneIn(BaseModel):
    axis: Literal["x", "y"]
    offset_mm: float
    direction: Literal[1, -1] = 1
    extent_mm: Optional[List[float]] = None


class CutSectionRequest(BaseModel):
    project_id: str
    section_id: str
    cut_plane: CutPlaneIn


def build_router(load_entities: Callable[[str], Any]) -> APIRouter:
    router = APIRouter(prefix="/api/bim", tags=["bim"])

    @router.post("/cut-section")
    async def cut_section_route(req: CutSectionRequest):
        try:
            entities = load_entities(req.project_id)
            if inspect.isawaitable(entities):
                entities = await entities
        except LookupError:
            raise HTTPException(status_code=404, detail=f"project '{req.project_id}' not found")

        plane = {"axis": req.cut_plane.axis, "offset_mm": req.cut_plane.offset_mm,
                 "direction": req.cut_plane.direction, "extent_mm": req.cut_plane.extent_mm}
        try:
            return await run_in_threadpool(cut_section, entities, plane, req.section_id)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc))

    return router
