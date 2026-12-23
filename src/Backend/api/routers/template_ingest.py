"""Dedicated authenticated ingestion router for Colab -> Lenovo tender templates."""
from __future__ import annotations

import hmac
import json
import os
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from api.services.template_ingest_service import (
    TemplateConflictError,
    TemplateValidationError,
    get_ingestion_summary,
    get_tender_record,
    ingest_tender_assets,
)

router = APIRouter(prefix="/api/templates", tags=["template-ingestion"])


def _require_ingest_auth(request: Request) -> None:
    expected = os.getenv("FUNDI_TEMPLATE_INGEST_API_KEY", "").strip()
    if not expected:
        raise HTTPException(
            status_code=503,
            detail="Template ingestion authentication key is not configured",
        )
    auth = request.headers.get("authorization", "")
    token = auth[7:].strip() if auth.lower().startswith("bearer ") else ""
    api_key = request.headers.get("x-api-key", "").strip() or token
    if not api_key or not hmac.compare_digest(api_key, expected):
        raise HTTPException(status_code=401, detail="Invalid or missing template ingestion credentials")


@router.get("/ingest/status")
def template_ingest_status():
    """Public aggregate ingestion counts (never exposes unapproved template assets)."""
    return get_ingestion_summary()


@router.post("/ingest", dependencies=[Depends(_require_ingest_auth)])
async def ingest_template(
    tender_id: str = Form(...),
    dataset_name: str = Form("karanjaWakaba/fundi_templates_batch1"),
    project_cluster: Optional[str] = Form(None),
    split: Optional[str] = Form(None),
    scale_claimed: Optional[str] = Form(None),
    nearest_heading: Optional[str] = Form(None),
    expected_hashes: Optional[str] = Form(None),
    provenance: Optional[str] = Form(None),
    template_json: Optional[UploadFile] = File(None),
    boq_json: Optional[UploadFile] = File(None),
    dxf_file: Optional[UploadFile] = File(None),
    png_file: Optional[UploadFile] = File(None),
):
    parsed_hashes = None
    if expected_hashes:
        try:
            parsed_hashes = json.loads(expected_hashes)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid expected_hashes JSON: {exc}") from exc

    parsed_prov = None
    if provenance:
        try:
            parsed_prov = json.loads(provenance)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=422, detail=f"Invalid provenance JSON: {exc}") from exc

    files_bytes = {
        "template_json": await template_json.read() if template_json else None,
        "boq_json": await boq_json.read() if boq_json else None,
        "dxf_file": await dxf_file.read() if dxf_file else None,
        "png_file": await png_file.read() if png_file else None,
    }

    try:
        return ingest_tender_assets(
            tender_id=tender_id,
            dataset_name=dataset_name,
            project_cluster=project_cluster,
            split=split,
            scale_claimed=scale_claimed,
            nearest_heading=nearest_heading,
            expected_hashes=parsed_hashes,
            provenance=parsed_prov,
            files=files_bytes,
        )
    except TemplateValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except TemplateConflictError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/ingest/{tender_id}", dependencies=[Depends(_require_ingest_auth)])
def get_ingested_template(tender_id: str):
    rec = get_tender_record(tender_id)
    if rec is None:
        raise HTTPException(status_code=404, detail=f"Tender '{tender_id}' not found")
    return rec
