"""Focused integration tests for RAG, Remote Model Client, Orchestration, and Template Ingestion."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import sqlite3
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import model_discovery, rag, template_ingest
from api.services import model_client as mc
from api.services import rag_orchestrator, rag_service, rag_tools, template_ingest_service
from calculations.Atomationmodels import qwen_3_vl_4B
from calculations.Beams import main_eurocode


def _build_temp_rag_db(db_path: Path) -> None:
    core_path = Path(__file__).resolve().parents[3] / "data" / "rag" / "rag_core.py"
    spec = importlib.util.spec_from_file_location("test_rag_core", str(core_path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    conn = sqlite3.connect(str(db_path))
    conn.executescript(mod.SCHEMA)
    rows = [
        (
            1,
            "BS8110_F_001",
            "bs8110",
            "r1",
            "RAG",
            "RAG/formula",
            "BS8110",
            "flexure",
            "Singly reinforced beam K factor",
            "BS8110 Cl 3.4.4.4",
            "K = M / (fcu * b * d^2), K' = 0.156 for singly reinforced section.",
            "K = M / (fcu * b * d^2), K' = 0.156 for singly reinforced section.",
            json.dumps({"formula": "K = M / (fcu * b * d^2)"}),
            "grp_k",
        ),
        (
            2,
            "BS8110_F_001_DUP",
            "bs8110",
            "r2",
            "RAG",
            "RAG/formula",
            "BS8110",
            "flexure",
            "Singly reinforced beam K factor duplicate",
            "BS8110 Cl 3.4.4.4",
            "Duplicate K factor entry.",
            "K = M / (fcu * b * d^2) duplicate entry.",
            json.dumps({}),
            "grp_k",
        ),
        (
            3,
            "BS8110_L_002",
            "bs8110",
            "r3",
            "LOGIC",
            "LOGIC/design_check",
            "BS8110",
            "shear",
            "Shear stress v check",
            "BS8110 Cl 3.4.5.2",
            "Design shear stress v = V / (bv * d) must not exceed min(0.8*sqrt(fcu), 5 N/mm2).",
            "Design shear stress v = V / (bv * d) check.",
            json.dumps({}),
            "grp_v",
        ),
        (
            4,
            "BS5950_W_003",
            "bs5950",
            "r4",
            "WORKED",
            "WORKED/worked_design",
            "BS5950",
            "steel_beam",
            "Worked steel beam bending",
            "BS5950 Cl 4.2.5",
            "Worked example for UB 457x191x67 bending capacity.",
            "Worked example for UB 457x191x67 bending capacity.",
            json.dumps({}),
            "grp_sb",
        ),
    ]
    conn.executemany(
        "INSERT INTO chunks VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        rows,
    )
    conn.executemany(
        "INSERT INTO fts (chunk_id, title, text, topic) VALUES (?,?,?,?)",
        [(r[1], r[8], r[11], r[7]) for r in rows],
    )
    conn.execute("INSERT INTO edges (src, dst) VALUES (?, ?)", ("BS8110_F_001", "BS8110_L_002"))
    conn.execute("INSERT INTO edges (src, dst) VALUES (?, ?)", ("BS8110_F_001_DUP", "BS8110_L_002"))
    conn.execute("INSERT INTO edges (src, dst) VALUES (?, ?)", ("BS5950_W_003", "BS8110_F_001"))
    conn.execute("INSERT INTO meta (k, v) VALUES (?, ?)", ("version", "test-rag-1.0"))
    conn.execute("INSERT INTO meta (k, v) VALUES (?, ?)", ("embed_model", "BAAI/bge-small-en-v1.5"))
    conn.commit()
    conn.close()


@pytest.fixture()
def rag_env(tmp_path, monkeypatch):
    db_path = tmp_path / "fundi_rag.db"
    _build_temp_rag_db(db_path)
    monkeypatch.setenv("FUNDI_RAG_DB", str(db_path))
    monkeypatch.delenv("FUNDI_RAG_API_KEY", raising=False)
    svc = rag_service.get_rag_service()
    svc.reset()
    yield db_path
    svc.reset()


@pytest.fixture()
def app_client(rag_env, tmp_path, monkeypatch):
    tpl_dir = tmp_path / "templates"
    monkeypatch.setenv("FUNDI_TEMPLATES_DIR", str(tpl_dir))
    monkeypatch.setenv("FUNDI_TEMPLATE_INGEST_API_KEY", "secret-ingest-key")

    app = FastAPI()
    app.include_router(rag.router)
    app.include_router(model_discovery.router)
    app.include_router(template_ingest.router)
    app.include_router(qwen_3_vl_4B.router, prefix="/qwen_model")
    app.include_router(main_eurocode.router, prefix="/eurocode_beam")
    return TestClient(app)


def test_rag_search_filters_dup_collapse_and_expansion(app_client):
    # 1. Search + 3. Duplicate collapse (grp_k should only return 1 hit)
    res = app_client.post("/rag/search", json={"query": "singly reinforced beam K factor", "k": 5, "mode": "bm25"})
    assert res.status_code == 200
    data = res.json()
    ids = [r["chunk_id"] for r in data["results"]]
    grp_k_hits = {"BS8110_F_001", "BS8110_F_001_DUP"} & set(ids)
    assert len(grp_k_hits) == 1

    # 2. Filters
    f_res = app_client.post(
        "/rag/search",
        json={"query": "beam", "k": 5, "standard": "BS5950", "layer": "WORKED", "mode": "bm25"},
    )
    assert f_res.status_code == 200
    assert all(r["standard"] == "BS5950" and r["layer"] == "WORKED" for r in f_res.json()["results"])

    # 4. Expansion via edges
    ctx_res = app_client.post(
        "/rag/context",
        json={"query": "singly reinforced beam K factor", "k": 1, "budget": 5000, "expand": True, "mode": "bm25"},
    )
    assert ctx_res.status_code == 200
    ctx = ctx_res.json()
    assert "BS8110_L_002" in ctx["expanded"]
    assert len(ctx["chunk_ids_used"]) >= 2

    # 5. Context budget clamp
    tiny = app_client.post(
        "/rag/context",
        json={"query": "singly reinforced beam K factor", "k": 4, "budget": 100, "expand": True, "mode": "bm25"},
    )
    assert tiny.status_code == 200
    assert len(tiny.json()["context"]) <= 100


def test_rag_missing_pack_returns_503(tmp_path, monkeypatch):
    monkeypatch.setenv("FUNDI_RAG_DB", str(tmp_path / "does_not_exist.db"))
    svc = rag_service.get_rag_service()
    svc.reset()
    app = FastAPI()
    app.include_router(rag.router)
    client = TestClient(app)
    res = client.get("/rag/health")
    assert res.status_code == 503


def test_rag_auth_rejects_non_loopback_and_bad_key(rag_env, monkeypatch):
    monkeypatch.setenv("FUNDI_RAG_API_KEY", "rag-secret")
    app = FastAPI()
    app.include_router(rag.router)
    client = TestClient(app)

    assert client.get("/rag/health").status_code == 401
    assert client.get("/rag/health", headers={"X-API-Key": "wrong"}).status_code == 401
    assert client.get("/rag/health", headers={"Authorization": "Bearer rag-secret"}).status_code == 200


def test_rag_tools_execution_and_route_verification(app_client):
    tools_res = app_client.get("/rag/tools")
    assert tools_res.status_code == 200
    ver = tools_res.json()["verification"]
    assert ver["routes"]["eurocode_beam_design"]["exists"] is True

    run_res = app_client.post(
        "/rag/tools/run",
        json={
            "tool": "eurocode_beam_design",
            "payload": {
                "span": 6.0,
                "width": 300.0,
                "depth": 500.0,
                "cover": 30.0,
                "fck": 30.0,
                "fyk": 500.0,
                "loads": [{"type": "udl", "magnitude": 25.0, "start": 0.0, "end": 6.0}],
            },
        },
    )
    assert run_res.status_code == 200
    assert run_res.json()["result"]["success"] is True


def test_model_client_config_multimodal_and_offline_handling(app_client, monkeypatch):
    monkeypatch.setenv("FUNDI_MODEL_PROVIDER", "colab")
    monkeypatch.delenv("FUNDI_MODEL_BASE_URL", raising=False)
    monkeypatch.delenv("AI_MODEL_URL", raising=False)
    monkeypatch.setenv("FUNDI_MODEL_API_KEY", "super-secret-token")
    monkeypatch.setenv("FUNDI_MODEL_NAME", "fundi-qwen3-vl")
    monkeypatch.setenv("FUNDI_MODEL_ENABLED", "true")

    h = app_client.get("/api/model/health")
    assert h.status_code == 200
    body = h.json()
    assert body["available"] is False
    assert body["status"] == "unconfigured"
    assert "super-secret-token" not in json.dumps(body)

    ad = app_client.get("/api/model/adapters")
    assert ad.status_code == 200
    assert ad.json()["available"] is False

    cap = app_client.get("/api/model/capabilities")
    assert cap.status_code == 200
    assert cap.json()["model"]["multimodal"] is True
    assert cap.json()["rag"]["available"] is True

    msg = mc.build_user_message("Inspect beam", ["AAAA"])
    assert isinstance(msg["content"], list)
    assert msg["content"][1]["image_url"]["url"] == "data:image/jpeg;base64,AAAA"


def test_rag_message_augmentation(rag_env, monkeypatch):
    monkeypatch.delenv("FUNDI_RAG_AUTOINJECT", raising=False)
    assert rag_orchestrator.should_autoinject() is False

    msgs = [{"role": "user", "content": "Explain singly reinforced beam K factor"}]
    aug = rag_orchestrator.augment_messages(msgs, k=2, budget_chars=5000)
    assert len(aug) == 2
    assert aug[0]["role"] == "system"
    assert "[BS8110_F_001" in aug[0]["content"]
    assert "deterministic backend calculators" in aug[0]["content"]


def test_template_ingestion_auth_validation_and_idempotency(app_client):
    tpl_bytes = json.dumps({
        "project_cluster": "cluster_01",
        "split": "train",
        "scale_claimed": "1:50",
        "nearest_heading": "SUBSTRUCTURE",
    }).encode("utf-8")
    boq_bytes = json.dumps({"items": [{"desc": "Excavation", "amount": None}]}).encode("utf-8")
    dxf_bytes = b"0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1032\n0\nENDSEC\n0\nEOF\n"
    png_bytes = b"\x89PNG\r\n\x1a\n"
    hashes = {
        "template_json": hashlib.sha256(tpl_bytes).hexdigest(),
        "boq_json": hashlib.sha256(boq_bytes).hexdigest(),
        "dxf_file": hashlib.sha256(dxf_bytes).hexdigest(),
        "png_file": hashlib.sha256(png_bytes).hexdigest(),
    }

    # 14. Authentication rejection
    unauth = app_client.post(
        "/api/templates/ingest",
        data={"tender_id": "tender_001"},
        files={"template_json": ("template.json", tpl_bytes, "application/json")},
    )
    assert unauth.status_code == 401

    # 12. Validation: hash mismatch -> 422
    bad_hash = app_client.post(
        "/api/templates/ingest",
        headers={"Authorization": "Bearer secret-ingest-key"},
        data={"tender_id": "tender_001", "expected_hashes": json.dumps({"template_json": "0" * 64})},
        files={"template_json": ("template.json", tpl_bytes, "application/json")},
    )
    assert bad_hash.status_code == 422

    # Partial upload -> status="partial"
    partial = app_client.post(
        "/api/templates/ingest",
        headers={"Authorization": "Bearer secret-ingest-key"},
        data={"tender_id": "tender_001"},
        files={"template_json": ("template.json", tpl_bytes, "application/json")},
    )
    assert partial.status_code == 200
    assert partial.json()["status"] == "partial"
    assert partial.json()["visible_to_users"] is False
    assert partial.json()["pii_review_required"] is True

    # Retry completes to "ingested"
    complete = app_client.post(
        "/api/templates/ingest",
        headers={"Authorization": "Bearer secret-ingest-key"},
        data={"tender_id": "tender_001", "expected_hashes": json.dumps(hashes)},
        files={
            "boq_json": ("boq.json", boq_bytes, "application/json"),
            "dxf_file": ("drawing.dxf", dxf_bytes, "application/dxf"),
            "png_file": ("thumbnail.png", png_bytes, "image/png"),
        },
    )
    assert complete.status_code == 200
    assert complete.json()["status"] == "ingested"
    assert complete.json()["duplicate"] is False

    # 13. Idempotent replay -> duplicate=True
    replay = app_client.post(
        "/api/templates/ingest",
        headers={"Authorization": "Bearer secret-ingest-key"},
        data={"tender_id": "tender_001"},
        files={"template_json": ("template.json", tpl_bytes, "application/json")},
    )
    assert replay.status_code == 200
    assert replay.json()["duplicate"] is True

    # Conflicting re-upload -> 409
    conflict = app_client.post(
        "/api/templates/ingest",
        headers={"Authorization": "Bearer secret-ingest-key"},
        data={"tender_id": "tender_001"},
        files={"template_json": ("template.json", b'{"changed": true}', "application/json")},
    )
    assert conflict.status_code == 409
