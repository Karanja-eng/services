"""FastAPI router for the BIM Document Compiler (/api/documents)."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from pydantic import BaseModel, Field

from .compiler import DocumentCompiler
from .models import ContentBlock, Document, DrawingRef

router = APIRouter()

_DOCS: dict[str, Document] = {}
_COMPILE_JOBS: dict[str, dict[str, Any]] = {}
_COMPILE_ROOT = Path("/tmp/fundi_pulse/documents")


class CreateDocumentRequest(BaseModel):
    project_id: str = "default"
    title: str = "Untitled Document"
    page_size: str = "A4"
    orientation: str = "portrait"


class ReorderRequest(BaseModel):
    block_ids: list[str] = Field(default_factory=list)


def _require_doc(doc_id: str) -> Document:
    doc = _DOCS.get(doc_id)
    if doc is None:
        raise HTTPException(status_code=404, detail=f"Document '{doc_id}' not found")
    return doc


def _compile_task(doc_id: str, compile_job_id: str) -> None:
    try:
        doc = _DOCS.get(doc_id)
        if doc is None:
            _COMPILE_JOBS[compile_job_id] = {"status": "failed", "error": "Document not found", "pdf_url": None}
            return
        out_path = _COMPILE_ROOT / f"{doc_id}_{compile_job_id}.pdf"
        DocumentCompiler().compile(doc, str(out_path))
        pdf_url = f"/api/documents/{doc_id}/compile/{compile_job_id}/download"
        doc.compiled_pdf_url = pdf_url
        _COMPILE_JOBS[compile_job_id] = {"status": "complete", "pdf_url": pdf_url, "path": str(out_path)}
    except Exception as exc:  # noqa: BLE001
        _COMPILE_JOBS[compile_job_id] = {"status": "failed", "error": str(exc), "pdf_url": None}


@router.post("/", response_model=Document)
async def create_document(body: CreateDocumentRequest | None = None) -> Document:
    req = body or CreateDocumentRequest()
    doc = Document(
        project_id=req.project_id,
        title=req.title,
        page_size=req.page_size,  # type: ignore[arg-type]
        orientation=req.orientation,  # type: ignore[arg-type]
    )
    _DOCS[doc.id] = doc
    return doc


@router.get("/{doc_id}", response_model=Document)
async def get_document(doc_id: str) -> Document:
    return _require_doc(doc_id)


@router.put("/{doc_id}", response_model=Document)
async def update_document(doc_id: str, updated: Document) -> Document:
    _require_doc(doc_id)
    updated.id = doc_id
    updated.updated_at = datetime.now(timezone.utc)
    _DOCS[doc_id] = updated
    return updated


@router.delete("/{doc_id}")
async def delete_document(doc_id: str) -> dict[str, Any]:
    _require_doc(doc_id)
    _DOCS.pop(doc_id, None)
    return {"id": doc_id, "deleted": True}


@router.post("/{doc_id}/blocks", response_model=ContentBlock)
async def add_block(doc_id: str, block: ContentBlock) -> ContentBlock:
    doc = _require_doc(doc_id)
    doc.blocks.append(block)
    doc.updated_at = datetime.now(timezone.utc)
    return block


@router.put("/{doc_id}/blocks/{block_id}", response_model=ContentBlock)
async def update_block(doc_id: str, block_id: str, updated: ContentBlock) -> ContentBlock:
    doc = _require_doc(doc_id)
    for idx, b in enumerate(doc.blocks):
        if b.id == block_id:
            updated.id = block_id
            doc.blocks[idx] = updated
            doc.updated_at = datetime.now(timezone.utc)
            return updated
    raise HTTPException(status_code=404, detail=f"Block '{block_id}' not found")


@router.delete("/{doc_id}/blocks/{block_id}")
async def delete_block(doc_id: str, block_id: str) -> dict[str, Any]:
    doc = _require_doc(doc_id)
    before = len(doc.blocks)
    doc.blocks = [b for b in doc.blocks if b.id != block_id]
    if len(doc.blocks) == before:
        raise HTTPException(status_code=404, detail=f"Block '{block_id}' not found")
    doc.updated_at = datetime.now(timezone.utc)
    return {"id": block_id, "deleted": True}


@router.patch("/{doc_id}/blocks/reorder")
async def reorder_blocks(doc_id: str, body: ReorderRequest) -> dict[str, Any]:
    doc = _require_doc(doc_id)
    order_map = {bid: idx for idx, bid in enumerate(body.block_ids)}
    for b in doc.blocks:
        if b.id in order_map:
            b.z_index = order_map[b.id]
    doc.blocks.sort(key=lambda b: b.z_index)
    doc.updated_at = datetime.now(timezone.utc)
    return {"reordered": len(body.block_ids)}


@router.get("/{doc_id}/drawing-sources")
async def get_drawing_sources(doc_id: str, request: Request) -> dict[str, list[DrawingRef]]:
    _require_doc(doc_id)
    cad_gen_refs = [
        DrawingRef(ref="beam", label="RC Beam Template", dxf_url="/api/cad-ifc/templates/generate"),
        DrawingRef(ref="column", label="RC Column Template", dxf_url="/api/cad-ifc/templates/generate"),
    ]
    pulse_refs: list[DrawingRef] = []
    store = getattr(request.app.state, "cad_job_store", None)
    if store is not None:
        jobs = getattr(store, "_jobs", {})
        for jid, st in jobs.items():
            if st.status == "complete":
                pulse_refs.append(
                    DrawingRef(ref=jid, label=f"Pulse Job {jid[:8]}", dxf_url=f"/api/cad-intelligence/result/{jid}")
                )
    return {"cad_generator": cad_gen_refs, "cad_intelligence": pulse_refs, "uploads": []}


@router.post("/{doc_id}/compile")
async def compile_document(doc_id: str, background_tasks: BackgroundTasks) -> dict[str, str]:
    _require_doc(doc_id)
    compile_job_id = str(uuid.uuid4())
    _COMPILE_JOBS[compile_job_id] = {"status": "queued", "pdf_url": None}
    background_tasks.add_task(_compile_task, doc_id, compile_job_id)
    return {"compile_job_id": compile_job_id, "status": "queued"}


@router.get("/{doc_id}/compile/{compile_job_id}")
async def get_compile_status(doc_id: str, compile_job_id: str) -> dict[str, Any]:
    _require_doc(doc_id)
    info = _COMPILE_JOBS.get(compile_job_id)
    if info is None:
        raise HTTPException(status_code=404, detail="Compile job not found")
    return {"compile_job_id": compile_job_id, **info}


@router.get("/{doc_id}/export/json", response_model=Document)
async def export_json(doc_id: str) -> Document:
    return _require_doc(doc_id)


@router.post("/{doc_id}/import/json", response_model=Document)
async def import_json(doc_id: str, imported: Document) -> Document:
    imported.id = doc_id
    imported.updated_at = datetime.now(timezone.utc)
    _DOCS[doc_id] = imported
    return imported
