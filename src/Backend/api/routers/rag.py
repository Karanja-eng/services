"""Authenticated local RAG knowledge & deterministic calculator tool router."""
from __future__ import annotations

import hmac
import os
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field

from api.services.rag_service import (
    MAX_BUDGET_CHARS,
    MAX_K,
    MAX_QUERY_CHARS,
    RagUnavailableError,
    get_rag_service,
)
from api.services.rag_tools import list_tools, run_tool, verify_tool_routes

router = APIRouter(prefix="/rag", tags=["rag"])

_LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost", "testclient"}


def _require_rag_access(request: Request) -> None:
    """Protect raw textbook-derived RAG content from unauthenticated public/LAN access."""
    expected = os.getenv("FUNDI_RAG_API_KEY", "").strip()
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    api_key = request.headers.get("x-api-key", "").strip() or token

    if expected:
        if not api_key or not hmac.compare_digest(api_key, expected):
            raise HTTPException(status_code=401, detail="Invalid or missing RAG API credentials")
        return

    client_host = (request.client.host if request.client else "") or ""
    if client_host not in _LOOPBACK_HOSTS:
        raise HTTPException(
            status_code=401,
            detail="RAG access requires FUNDI_RAG_API_KEY from non-loopback hosts",
        )


class RagSearchRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=MAX_QUERY_CHARS)
    k: int = Field(5, ge=1, le=MAX_K)
    layer: Optional[str] = None
    kind: Optional[str] = None
    standard: Optional[str] = None
    mode: str = "hybrid"


class RagContextRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=MAX_QUERY_CHARS)
    k: int = Field(4, ge=1, le=MAX_K)
    budget: int = Field(6000, ge=100, le=MAX_BUDGET_CHARS)
    expand: bool = True
    layer: Optional[str] = None
    kind: Optional[str] = None
    standard: Optional[str] = None
    mode: str = "hybrid"


class RagToolRunRequest(BaseModel):
    tool: str = Field(..., min_length=1, max_length=128)
    payload: Dict[str, Any] = Field(default_factory=dict)


@router.get("/health", dependencies=[Depends(_require_rag_access)])
def rag_health():
    try:
        return get_rag_service().health()
    except RagUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/facets", dependencies=[Depends(_require_rag_access)])
def rag_facets():
    try:
        return get_rag_service().facets()
    except RagUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/search", dependencies=[Depends(_require_rag_access)])
def rag_search(body: RagSearchRequest):
    try:
        hits = get_rag_service().search(
            body.query,
            k=body.k,
            layer=body.layer,
            kind=body.kind,
            standard=body.standard,
            mode=body.mode,
        )
        return {"query": body.query, "count": len(hits), "results": hits}
    except RagUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.post("/context", dependencies=[Depends(_require_rag_access)])
def rag_context(body: RagContextRequest):
    try:
        return get_rag_service().context(
            body.query,
            k=body.k,
            budget=body.budget,
            expand=body.expand,
            layer=body.layer,
            kind=body.kind,
            standard=body.standard,
            mode=body.mode,
        )
    except RagUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/chunk", dependencies=[Depends(_require_rag_access)])
def rag_chunk(id: str = Query(..., min_length=1, max_length=256)):
    try:
        chunk = get_rag_service().get_chunk(id)
    except RagUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if chunk is None:
        raise HTTPException(status_code=404, detail=f"Chunk '{id}' not found")
    return chunk


@router.get("/used-by", dependencies=[Depends(_require_rag_access)])
def rag_used_by(
    id: str = Query(..., min_length=1, max_length=256),
    layer: str = Query("WORKED"),
    limit: int = Query(5, ge=1, le=MAX_K),
):
    try:
        ids = get_rag_service().used_by(id, layer=layer, limit=limit)
        return {"chunk_id": id, "layer": layer, "used_by": ids}
    except RagUnavailableError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@router.get("/tools", dependencies=[Depends(_require_rag_access)])
def rag_tools(request: Request):
    verification = verify_tool_routes(request.app)
    return {"tools": list_tools(), "verification": verification}


@router.post("/tools/run", dependencies=[Depends(_require_rag_access)])
async def rag_tools_run(body: RagToolRunRequest, request: Request):
    try:
        res = await run_tool(request.app, body.tool, body.payload)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if res["status_code"] >= 400:
        raise HTTPException(status_code=res["status_code"], detail=res["result"])
    return res
