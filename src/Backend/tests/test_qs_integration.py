"""Integration tests for QS health checker, response normalizer, and auto-takeoff bridge."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import patch

import httpx
import pytest
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cad_intelligence.api.job_store import JobStore
from cad_intelligence.api.router import router as cad_intel_router
from cad_intelligence.boq.boq_generator import BOQ, BOQItem
from cad_intelligence.classifiers.storey_detector import Storey, StoreyStack
from cad_intelligence.contracts.drawing_contract import FundiPulseResult, StructuralModel
from cad_intelligence.spatial.aperture_detector import Aperture, ApertureType, LineSegment
from cad_intelligence.spatial.room_classifier import Room, RoomType
from qs.auto_takeoff_bridge import AutoTakeoffBridge
from qs.health_checker import DEFAULT_ENDPOINTS, HealthReport, QSHealthChecker
from qs.response_normalizer import QSResponseNormalizerMiddleware, snake_to_camel


def _make_test_app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
    app.add_middleware(QSResponseNormalizerMiddleware)
    app.state.cad_job_store = JobStore()
    app.include_router(cad_intel_router, prefix="/api/cad-intelligence")

    for ep, _ in DEFAULT_ENDPOINTS:
        if ep.startswith("/api/takeoff/"):
            @app.post(ep)
            async def _stub_takeoff(payload: dict, _ep: str = ep):
                return {
                    "total_cost": "15000.50",
                    "nrm2_code": "14.2.1.1",
                    "kes_amount": "15000.50",
                    "items": None,
                    "boq_items": [
                        {
                            "nrm2_code": "14.2.1.1",
                            "description": f"From {_ep}",
                            "unit": "m3",
                            "quantity": 2.0,
                            "rate_kes": 13500.0,
                            "amount_kes": 27000.0,
                            "source": _ep,
                            "confidence": 0.9,
                        }
                    ],
                }

    @app.get("/api/boq/sample")
    async def _sample_boq():
        return {"total_cost": "2500.00", "items": None, "kes_amount": "2500.00"}

    @app.get("/api/qs/health")
    async def _health():
        return QSHealthChecker().run_all()

    return app


@pytest.fixture()
def qs_app() -> FastAPI:
    return _make_test_app()


@pytest.fixture()
def client(qs_app: FastAPI) -> TestClient:
    return TestClient(qs_app)


def _sample_pulse_result(job_id: str = "pulse-1") -> FundiPulseResult:
    rooms = [
        Room(
            id="R1",
            label="BEDROOM 1",
            room_type=RoomType.BEDROOM,
            polygon=[(0, 0), (4000, 0), (4000, 3000), (0, 3000)],
            area_m2=12.0,
            perimeter_m=14.0,
            storey_id="G",
            confidence=0.9,
        ),
        Room(
            id="R2",
            label="OFFICE",
            room_type=RoomType.OFFICE,
            polygon=[(0, 0), (5000, 0), (5000, 4000), (0, 4000)],
            area_m2=20.0,
            perimeter_m=18.0,
            storey_id="01",
            confidence=0.9,
        ),
    ]
    apertures = [
        Aperture(
            id="A1",
            aperture_type=ApertureType.DOOR,
            width_mm=900.0,
            height_mm=2100.0,
            wall_segment=LineSegment(start=(0, 0), end=(900, 0)),
            host_room_id="R1",
        ),
        Aperture(
            id="A2",
            aperture_type=ApertureType.WINDOW,
            width_mm=1200.0,
            height_mm=1500.0,
            wall_segment=LineSegment(start=(1000, 0), end=(2200, 0)),
            host_room_id="R1",
        ),
    ]
    storeys = StoreyStack(
        storeys=[
            Storey(id="G", label="Ground Floor", elevation_m=0.0, source_sheet_index=0),
            Storey(id="01", label="First Floor", elevation_m=3.0, source_sheet_index=1),
        ],
        detection_method="title_block",
    )
    boq = BOQ(
        project_id=job_id,
        items=[
            BOQItem(
                nrm2_code="14.2.1.1",
                description="Masonry wall",
                unit="m3",
                quantity=5.0,
                rate_kes=13500.0,
                amount_kes=67500.0,
                source="pulse",
                confidence=0.85,
            )
        ],
        total_cost_estimate=67500.0,
    )
    sm = StructuralModel(
        model_id="m1",
        members_count=2,
        elements=[{"element_type": "beam"}, {"element_type": "column"}],
    )
    return FundiPulseResult(
        job_id=job_id,
        file_count=1,
        storey_stack=storeys,
        rooms=rooms,
        apertures=apertures,
        boq=boq,
        structural_model=sm,
    )


@pytest.mark.parametrize("endpoint,payload", DEFAULT_ENDPOINTS[:-1])
def test_all_qs_endpoints_return_200_with_minimal_payload(
    client: TestClient, endpoint: str, payload: dict
) -> None:
    resp = client.post(endpoint, json=payload)
    assert resp.status_code == 200
    assert resp.headers.get("x-fundi-qs-version") == "2.0"


def test_response_keys_are_camelcase(client: TestClient) -> None:
    resp = client.post("/api/takeoff/manholes", json={"depth": 1.5})
    data = resp.json()
    assert "totalCost" in data
    assert "nrm2Code" in data
    assert "kesAmount" in data
    assert "total_cost" not in data


def test_no_null_lists_in_response(client: TestClient) -> None:
    resp = client.get("/api/boq/sample")
    data = resp.json()
    assert data["items"] == []


def test_numeric_values_not_strings(client: TestClient) -> None:
    resp = client.post("/api/takeoff/manholes", json={"depth": 1.5})
    data = resp.json()
    assert isinstance(data["totalCost"], float)
    assert data["totalCost"] == 15000.50
    assert isinstance(data["kesAmount"], float)


def test_snake_to_camel_preserves_acronyms() -> None:
    assert snake_to_camel("total_cost") == "totalCost"
    assert snake_to_camel("nrm2_code") == "nrm2Code"
    assert snake_to_camel("kes_amount") == "kesAmount"


def test_auto_takeoff_bridge_superstructure() -> None:
    res = _sample_pulse_result()
    payload = AutoTakeoffBridge().bridge_to_superstructure(res.rooms, res.storey_stack)
    assert payload.ground_area_m2 == 12.0
    assert payload.upper_area_m2 == 20.0
    assert payload.roof_area_m2 > 0.0
    assert payload.storey_count == 2


def test_auto_takeoff_bridge_internal_finishes() -> None:
    res = _sample_pulse_result()
    payload = AutoTakeoffBridge().bridge_to_internal_finishes(res.rooms, res.apertures)
    assert payload.total_floor_area_m2 == 32.0
    assert payload.total_wall_area_m2 > 0.0
    assert len(payload.rooms) == 2


def test_auto_takeoff_bridge_doors_windows() -> None:
    res = _sample_pulse_result()
    payload = AutoTakeoffBridge().bridge_to_doors_windows(res.apertures)
    assert payload.total_doors == 1
    assert payload.total_windows == 1
    assert payload.doors_by_type["900mm"] == 1
    assert payload.windows_by_type["1200mm"] == 1


def test_auto_takeoff_bridge_rc_superstructure() -> None:
    res = _sample_pulse_result()
    payload = AutoTakeoffBridge().bridge_to_rc_superstructure(res.structural_model)
    assert payload.beams_count == 1
    assert payload.columns_count == 1
    assert payload.beam_concrete_m3 > 0


def test_auto_takeoff_bridge_run_all() -> None:
    res = _sample_pulse_result()
    bridge_res = AutoTakeoffBridge().run_all_bridges(res)
    assert len(bridge_res.entries) == 4
    assert all(e.status == "ready" for e in bridge_res.entries)


def test_auto_takeoff_endpoint_merges_boq(qs_app: FastAPI, client: TestClient) -> None:
    store: JobStore = qs_app.state.cad_job_store
    store.create_job("pulse-merge")
    store.set_result("pulse-merge", _sample_pulse_result("pulse-merge"))

    # Add a takeoff endpoint returning BOQItem-compatible "items"
    @qs_app.post("/api/takeoff/superstructure")
    async def _sup_items(payload: dict):
        return {
            "items": [
                {
                    "nrm2_code": "14.2.1.1",
                    "description": "Masonry wall",
                    "unit": "m3",
                    "quantity": 3.0,
                    "rate_kes": 13500.0,
                    "amount_kes": 40500.0,
                    "source": "calc",
                    "confidence": 0.9,
                }
            ]
        }

    resp = client.post("/api/cad-intelligence/auto-takeoff/pulse-merge")
    assert resp.status_code == 200
    body = resp.json()
    assert body["source_boq_items"] == 1
    assert "superstructure" in body["calculators_called"]


def test_qs_health_endpoint_returns_report(client: TestClient) -> None:
    fake_report = HealthReport(total=14, passing=14, failing=0, results=[], android_compatibility_issues=[])
    with patch.object(QSHealthChecker, "run_all", return_value=fake_report):
        resp = client.get("/api/qs/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["total"] == 14
    assert data["passing"] == 14


def test_health_checker_with_mock_transport() -> None:
    def _handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"totalCost": 100.0},
            headers={"Access-Control-Allow-Origin": "*"},
        )

    with httpx.Client(transport=httpx.MockTransport(_handler)) as hc:
        report = QSHealthChecker(base_url="http://mock", client=hc).run_all()
    assert report.total == len(DEFAULT_ENDPOINTS)
    assert report.passing == len(DEFAULT_ENDPOINTS)
    assert report.failing == 0
    assert report.android_compatibility_issues == []


def test_health_checker_detects_snake_case_issue() -> None:
    def _handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"total_cost": 100.0})

    with httpx.Client(transport=httpx.MockTransport(_handler)) as hc:
        report = QSHealthChecker(base_url="http://mock", client=hc).run_all()
    assert len(report.android_compatibility_issues) > 0
