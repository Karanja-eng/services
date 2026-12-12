"""POST /api/bim/assistant.

main.py must call configure_model_source() once with a factory that returns a
ModelSource for the request. The factory is also the place to reject callers who
may not read the project (raise HTTPException 403).
"""
from __future__ import annotations

import inspect
from typing import Any, Callable

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from api.services.bim_assistant import query_handlers as qh
from api.services.bim_assistant.intent_classifier import classify
from api.services.bim_assistant.narrative_handler import (
    AIModelError,
    build_model_summary,
    handle_narrative,
    stream_narrative,
)

router = APIRouter(prefix="/api/bim", tags=["bim-assistant"])


class AssistantRequest(BaseModel):
    project_id: str = Field(min_length=1, max_length=128)
    question: str = Field(min_length=1, max_length=2000)
    context_view_id: str | None = None


HANDLER_MAP = {
    "CONCRETE_VOLUME": qh.handle_concrete_volume,
    "REBAR_QUERY": qh.handle_rebar_query,
    "COMPLIANCE_CHECK": qh.handle_compliance,
    "COST_QUERY": qh.handle_cost,
    "ELEMENT_SHOW": qh.handle_element_show,
    "ROOM_QUERY": qh.handle_room_query,
    "STOREY_QUERY": qh.handle_storey,
    "COUNT_QUERY": qh.handle_count,
    "AREA_QUERY": qh.handle_area,
    "NARRATIVE": handle_narrative,
}

SourceFactory = Callable[[str, Request], Any]
_source_factory: SourceFactory | None = None


def configure_model_source(factory: SourceFactory) -> None:
    global _source_factory
    _source_factory = factory


def invalidate_project(project_id: str) -> None:
    """Call from the /api/bim/sync-canvas handler after the model is saved."""
    qh.cache.invalidate(project_id)


async def get_db(body: AssistantRequest, request: Request) -> qh.ModelSource:
    if _source_factory is None:
        raise HTTPException(503, "BIM assistant model source is not configured")
    source = _source_factory(body.project_id, request)
    return await source if inspect.isawaitable(source) else source


@router.post("/assistant", response_model=qh.AssistantResponse, response_model_exclude_none=False)
async def assistant(
    body: AssistantRequest,
    request: Request,
    db: qh.ModelSource = Depends(get_db),
):
    intent = classify(body.question)
    handler = HANDLER_MAP[intent.intent]

    if intent.intent != "NARRATIVE":
        return await handler(body.project_id, intent.entities, db)

    if "text/event-stream" in request.headers.get("accept", ""):
        # Read the model before streaming so data errors surface as HTTP errors.
        summary = await build_model_summary(body.project_id, db)
        return StreamingResponse(
            stream_narrative(body.question, summary),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )
    try:
        return await handler(body.project_id, body.question, db)
    except AIModelError as exc:
        raise HTTPException(502, "The AI model is unavailable") from exc
