"""API integration tests for Fundi Pulse cad_intelligence router."""

from __future__ import annotations

import asyncio
import shutil
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

import ezdxf
import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cad_intelligence.api.background_runner import JOB_TMP_ROOT, run_pipeline
from cad_intelligence.api.job_store import JobStore
from cad_intelligence.api.router import router as cad_intelligence_router


def _build_synthetic_dxf(path: Path) -> Path:
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 4  # mm
    msp = doc.modelspace()

    # Architectural room boundary (5m x 4m in mm)
    msp.add_lwpolyline(
        [(0, 0), (5000, 0), (5000, 4000), (0, 4000)],
        close=True,
        dxfattribs={"layer": "A-ROOM"},
    )
    msp.add_text("BEDROOM 1", dxfattribs={"layer": "A-TEXT", "insert": (2500, 2000)})
    msp.add_text("GROUND FLOOR PLAN", dxfattribs={"layer": "TITLEBLOCK", "insert": (500, -500)})

    # Door arc + leaf on A-DOOR
    msp.add_arc(
        center=(1000, 0),
        radius=900,
        start_angle=0,
        end_angle=90,
        dxfattribs={"layer": "A-DOOR"},
    )
    msp.add_line((1000, 0), (1000, 900), dxfattribs={"layer": "A-DOOR"})

    # Column footprint (400x400 mm)
    msp.add_lwpolyline(
        [(0, 0), (400, 0), (400, 400), (0, 400)],
        close=True,
        dxfattribs={"layer": "S-COL"},
    )

    doc.saveas(path)
    return path


@pytest.fixture()
def synthetic_dxf(tmp_path: Path) -> Path:
    return _build_synthetic_dxf(tmp_path / "ground_floor.dxf")


@pytest.fixture()
def app_with_store() -> tuple[FastAPI, JobStore]:
    app = FastAPI()
    store = JobStore()
    app.state.cad_job_store = store
    app.include_router(
        cad_intelligence_router,
        prefix="/api/cad-intelligence",
        tags=["CAD Intelligence"],
    )
    return app, store


@pytest.fixture()
def client(app_with_store: tuple[FastAPI, JobStore]) -> TestClient:
    app, _ = app_with_store
    return TestClient(app)


def test_upload_dxf_returns_job_id(client: TestClient, synthetic_dxf: Path) -> None:
    with patch("cad_intelligence.api.router.run_pipeline", new=AsyncMock()):
        with synthetic_dxf.open("rb") as f:
            resp = client.post(
                "/api/cad-intelligence/upload",
                files=[("files", ("ground_floor.dxf", f, "application/dxf"))],
            )
    assert resp.status_code == 200
    body = resp.json()
    assert "job_id" in body and len(body["job_id"]) > 0
    assert body["status"] == "queued"
    assert body["file_count"] == 1
    shutil.rmtree(JOB_TMP_ROOT / body["job_id"], ignore_errors=True)


def test_status_queued_after_upload(client: TestClient, synthetic_dxf: Path) -> None:
    with patch("cad_intelligence.api.router.run_pipeline", new=AsyncMock()):
        with synthetic_dxf.open("rb") as f:
            up = client.post(
                "/api/cad-intelligence/upload",
                files=[("files", ("ground_floor.dxf", f, "application/dxf"))],
            )
    job_id = up.json()["job_id"]
    resp = client.get(f"/api/cad-intelligence/status/{job_id}")
    assert resp.status_code == 200
    data = resp.json()
    assert data["job_id"] == job_id
    assert data["status"] == "queued"
    assert data["progress_pct"] == 0.0
    assert data["error"] is None
    shutil.rmtree(JOB_TMP_ROOT / job_id, ignore_errors=True)


def test_result_404_before_complete(client: TestClient) -> None:
    resp = client.get("/api/cad-intelligence/result/nonexistent-job-id")
    assert resp.status_code == 404


def test_result_425_while_processing(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore]
) -> None:
    _, store = app_with_store
    store.create_job("job-proc")
    store.update_progress("job-proc", "classifying sheets", 15.0)
    resp = client.get("/api/cad-intelligence/result/job-proc")
    assert resp.status_code == 425


def test_delete_job_cleans_up(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore], synthetic_dxf: Path
) -> None:
    _, store = app_with_store
    with patch("cad_intelligence.api.router.run_pipeline", new=AsyncMock()):
        with synthetic_dxf.open("rb") as f:
            up = client.post(
                "/api/cad-intelligence/upload",
                files=[("files", ("ground_floor.dxf", f, "application/dxf"))],
            )
    job_id = up.json()["job_id"]
    assert (JOB_TMP_ROOT / job_id).exists()
    assert store.get_state(job_id) is not None

    del_resp = client.delete(f"/api/cad-intelligence/job/{job_id}")
    assert del_resp.status_code == 200
    assert del_resp.json()["deleted"] is True
    assert not (JOB_TMP_ROOT / job_id).exists()
    assert store.get_state(job_id) is None


def test_sheets_endpoint_returns_list(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore], synthetic_dxf: Path
) -> None:
    _, store = app_with_store
    store.create_job("job-sheets")
    asyncio.run(run_pipeline("job-sheets", [str(synthetic_dxf)], store))
    resp = client.get("/api/cad-intelligence/sheets/job-sheets")
    assert resp.status_code == 200
    sheets = resp.json()
    assert isinstance(sheets, list)
    assert len(sheets) >= 1
    assert "sheet_type" in sheets[0]
    shutil.rmtree(JOB_TMP_ROOT / "job-sheets", ignore_errors=True)


def test_boq_endpoint_returns_items(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore], synthetic_dxf: Path
) -> None:
    _, store = app_with_store
    store.create_job("job-boq")
    asyncio.run(run_pipeline("job-boq", [str(synthetic_dxf)], store))
    resp = client.get("/api/cad-intelligence/boq/job-boq")
    assert resp.status_code == 200
    boq = resp.json()
    assert boq["project_id"] == "job-boq"
    assert isinstance(boq["items"], list)
    assert len(boq["items"]) > 0
    assert "amount_kes" in boq["items"][0]
    shutil.rmtree(JOB_TMP_ROOT / "job-boq", ignore_errors=True)


def test_structural_endpoint_returns_summary(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore], synthetic_dxf: Path
) -> None:
    _, store = app_with_store
    store.create_job("job-struct")
    asyncio.run(run_pipeline("job-struct", [str(synthetic_dxf)], store))
    resp = client.get("/api/cad-intelligence/structural/job-struct")
    assert resp.status_code == 200
    summary = resp.json()
    assert "members_count" in summary
    assert "max_moment" in summary
    assert "warnings" in summary
    assert isinstance(summary["warnings"], list)
    shutil.rmtree(JOB_TMP_ROOT / "job-struct", ignore_errors=True)


def test_rooms_endpoint_returns_rooms(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore], synthetic_dxf: Path
) -> None:
    _, store = app_with_store
    store.create_job("job-rooms")
    asyncio.run(run_pipeline("job-rooms", [str(synthetic_dxf)], store))
    resp = client.get("/api/cad-intelligence/rooms/job-rooms")
    assert resp.status_code == 200
    rooms = resp.json()
    assert isinstance(rooms, list)
    assert len(rooms) >= 1
    assert "area_m2" in rooms[0]
    assert "room_type" in rooms[0]
    assert "storey_id" in rooms[0]
    shutil.rmtree(JOB_TMP_ROOT / "job-rooms", ignore_errors=True)


def test_result_persisted_to_tmp_json(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore], synthetic_dxf: Path
) -> None:
    _, store = app_with_store
    store.create_job("job-json")
    asyncio.run(run_pipeline("job-json", [str(synthetic_dxf)], store))
    result_file = JOB_TMP_ROOT / "job-json" / "result.json"
    assert result_file.exists()
    resp = client.get("/api/cad-intelligence/result/job-json")
    assert resp.status_code == 200
    assert resp.json()["job_id"] == "job-json"
    shutil.rmtree(JOB_TMP_ROOT / "job-json", ignore_errors=True)


def test_dwg_without_libredwg_returns_415(client: TestClient, tmp_path: Path) -> None:
    dwg_file = tmp_path / "plan.dwg"
    dwg_file.write_bytes(b"AC1027dummy")
    with patch("cad_intelligence.api.router.is_libredwg_available", return_value=False):
        with dwg_file.open("rb") as f:
            resp = client.post(
                "/api/cad-intelligence/upload",
                files=[("files", ("plan.dwg", f, "application/acad"))],
            )
    assert resp.status_code == 415
    assert "LibreDWG" in resp.json()["detail"]


def test_unsupported_extension_returns_400(client: TestClient, tmp_path: Path) -> None:
    txt_file = tmp_path / "notes.txt"
    txt_file.write_text("hello", encoding="utf-8")
    with txt_file.open("rb") as f:
        resp = client.post(
            "/api/cad-intelligence/upload",
            files=[("files", ("notes.txt", f, "text/plain"))],
        )
    assert resp.status_code == 400


def test_file_exceeding_50mb_returns_413(client: TestClient) -> None:
    oversized = b"0" * (50 * 1024 * 1024 + 1)
    resp = client.post(
        "/api/cad-intelligence/upload",
        files=[("files", ("huge.dxf", oversized, "application/dxf"))],
    )
    assert resp.status_code == 413


def test_status_404_for_unknown_job(client: TestClient) -> None:
    resp = client.get("/api/cad-intelligence/status/does-not-exist")
    assert resp.status_code == 404


def test_delete_404_for_unknown_job(client: TestClient) -> None:
    resp = client.delete("/api/cad-intelligence/job/does-not-exist")
    assert resp.status_code == 404


def test_failed_job_sets_error_and_returns_500(
    client: TestClient, app_with_store: tuple[FastAPI, JobStore]
) -> None:
    _, store = app_with_store
    store.create_job("job-fail")
    with patch(
        "cad_intelligence.api.background_runner.run_cad_pipeline",
        side_effect=RuntimeError("boom"),
    ):
        asyncio.run(run_pipeline("job-fail", ["missing.dxf"], store))
    status_resp = client.get("/api/cad-intelligence/status/job-fail")
    assert status_resp.status_code == 200
    assert status_resp.json()["status"] == "failed"
    assert "boom" in status_resp.json()["error"]
    res_resp = client.get("/api/cad-intelligence/result/job-fail")
    assert res_resp.status_code == 500


def test_async_httpx_client_upload_and_status(
    app_with_store: tuple[FastAPI, JobStore], synthetic_dxf: Path
) -> None:
    app, _ = app_with_store

    async def _run() -> None:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as ac:
            with patch("cad_intelligence.api.router.run_pipeline", new=AsyncMock()):
                up = await ac.post(
                    "/api/cad-intelligence/upload",
                    files=[("files", ("ground_floor.dxf", synthetic_dxf.read_bytes(), "application/dxf"))],
                )
            assert up.status_code == 200
            job_id = up.json()["job_id"]
            st = await ac.get(f"/api/cad-intelligence/status/{job_id}")
            assert st.status_code == 200
            assert st.json()["status"] == "queued"
            shutil.rmtree(JOB_TMP_ROOT / job_id, ignore_errors=True)

    asyncio.run(_run())
