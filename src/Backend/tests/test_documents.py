"""Tests for the BIM Document Compiler backend."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cad_intelligence.api.job_store import JobStore
from cad_intelligence.contracts.drawing_contract import FundiPulseResult
from documents.compiler import DocumentCompiler
from documents.models import BlockType, ContentBlock, Document
from documents.router import router as documents_router


@pytest.fixture()
def doc_app() -> FastAPI:
    app = FastAPI()
    app.state.cad_job_store = JobStore()
    app.include_router(documents_router, prefix="/api/documents")
    return app


@pytest.fixture()
def client(doc_app: FastAPI) -> TestClient:
    return TestClient(doc_app)


def test_create_document_empty(client: TestClient) -> None:
    resp = client.post("/api/documents/", json={"title": "Structural Report", "page_size": "A4"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["title"] == "Structural Report"
    assert data["blocks"] == []


def test_add_title_block(client: TestClient) -> None:
    doc = client.post("/api/documents/", json={"title": "Doc1"}).json()
    resp = client.post(
        f"/api/documents/{doc['id']}/blocks",
        json={
            "block_type": "TITLE_BLOCK",
            "content": {"project_name": "Nairobi Tower", "drawing_no": "S-01"},
            "page": 1,
            "z_index": 0,
        },
    )
    assert resp.status_code == 200
    assert resp.json()["block_type"] == "TITLE_BLOCK"


def test_add_drawing_panel(client: TestClient) -> None:
    doc = client.post("/api/documents/", json={"title": "Doc2"}).json()
    resp = client.post(
        f"/api/documents/{doc['id']}/blocks",
        json={
            "block_type": "DRAWING_PANEL",
            "content": {"source": "cad_intelligence", "source_ref": "job-1", "drawing_type": "beam_detail"},
        },
    )
    assert resp.status_code == 200
    assert resp.json()["block_type"] == "DRAWING_PANEL"


def test_add_boq_table_block(client: TestClient) -> None:
    doc = client.post("/api/documents/", json={"title": "Doc3"}).json()
    resp = client.post(
        f"/api/documents/{doc['id']}/blocks",
        json={
            "block_type": "BOQ_TABLE",
            "content": {"job_id": "j1", "currency": "KES", "items": []},
        },
    )
    assert resp.status_code == 200
    assert resp.json()["content"]["currency"] == "KES"


def test_reorder_blocks(client: TestClient) -> None:
    doc = client.post("/api/documents/", json={"title": "Doc4"}).json()
    b1 = client.post(f"/api/documents/{doc['id']}/blocks", json={"block_type": "HEADING", "content": {"text": "A"}}).json()
    b2 = client.post(f"/api/documents/{doc['id']}/blocks", json={"block_type": "PARAGRAPH", "content": {"text": "B"}}).json()
    resp = client.patch(
        f"/api/documents/{doc['id']}/blocks/reorder",
        json={"block_ids": [b2["id"], b1["id"]]},
    )
    assert resp.status_code == 200
    fetched = client.get(f"/api/documents/{doc['id']}").json()
    assert fetched["blocks"][0]["id"] == b2["id"]


def test_compile_document_queued(client: TestClient) -> None:
    doc = client.post("/api/documents/", json={"title": "Compile Me"}).json()
    client.post(f"/api/documents/{doc['id']}/blocks", json={"block_type": "HEADING", "content": {"text": "Intro"}})
    resp = client.post(f"/api/documents/{doc['id']}/compile")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "queued"
    assert "compile_job_id" in body


def test_compiler_generates_valid_pdf(tmp_path: Path) -> None:
    doc = Document(
        title="Test PDF",
        blocks=[
            ContentBlock(block_type=BlockType.HEADING, content={"text": "Title", "level": 1}),
            ContentBlock(block_type=BlockType.TITLE_BLOCK, content={"project_name": "Proj X", "drawing_no": "A-01"}),
            ContentBlock(block_type=BlockType.NOTE, content={"text": "All dimensions in mm"}),
        ],
    )
    out = DocumentCompiler().compile(doc, str(tmp_path / "out.pdf"))
    pdf_bytes = Path(out).read_bytes()
    assert pdf_bytes.startswith(b"%PDF")


def test_drawing_sources_lists_cad_outputs(doc_app: FastAPI, client: TestClient) -> None:
    store: JobStore = doc_app.state.cad_job_store
    store.create_job("pulse-done")
    store.set_result("pulse-done", FundiPulseResult(job_id="pulse-done"))
    doc = client.post("/api/documents/", json={"title": "Sources"}).json()
    resp = client.get(f"/api/documents/{doc['id']}/drawing-sources")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["cad_generator"]) >= 2
    assert any(r["ref"] == "pulse-done" for r in data["cad_intelligence"])


def test_export_import_json_roundtrip(client: TestClient) -> None:
    doc = client.post("/api/documents/", json={"title": "Roundtrip"}).json()
    client.post(f"/api/documents/{doc['id']}/blocks", json={"block_type": "PARAGRAPH", "content": {"text": "Hello"}})
    exported = client.get(f"/api/documents/{doc['id']}/export/json").json()
    exported["title"] = "Roundtrip Imported"
    imported = client.post(f"/api/documents/{doc['id']}/import/json", json=exported).json()
    assert imported["title"] == "Roundtrip Imported"
    assert len(imported["blocks"]) == 1


def test_delete_block_and_document(client: TestClient) -> None:
    doc = client.post("/api/documents/", json={"title": "Temp"}).json()
    blk = client.post(f"/api/documents/{doc['id']}/blocks", json={"block_type": "SPACER", "content": {}}).json()
    assert client.delete(f"/api/documents/{doc['id']}/blocks/{blk['id']}").status_code == 200
    assert client.delete(f"/api/documents/{doc['id']}").status_code == 200
    assert client.get(f"/api/documents/{doc['id']}").status_code == 404
