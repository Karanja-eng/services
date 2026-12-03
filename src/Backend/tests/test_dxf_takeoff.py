"""Tests for DXF -> Auto-Takeoff -> CSMM BOQ pipeline."""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cad_intelligence.boq.boq_generator import BOQ, BOQItem
from cad_intelligence.contracts.drawing_contract import FundiPulseResult
from cad_intelligence.spatial.aperture_detector import Aperture, ApertureType, LineSegment
from cad_intelligence.spatial.room_classifier import Room, RoomType
from qs.csmm_code_mapper import CSMMMapper
from qs.dxf_takeoff_orchestrator import DXFTakeoffOrchestrator, ProjectConfig
from qs.dxf_takeoff_router import RATES_FILE, router as qs_router
from qs.measurement_engine import MeasurementEngine


def _make_rooms() -> list[Room]:
    # Two adjacent 4m x 3m rooms sharing the edge x=4000mm
    return [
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
            label="LIVING",
            room_type=RoomType.LIVING,
            polygon=[(4000, 0), (8000, 0), (8000, 3000), (4000, 3000)],
            area_m2=12.0,
            perimeter_m=14.0,
            storey_id="G",
            confidence=0.9,
        ),
    ]


def _make_apertures() -> list[Aperture]:
    return [
        Aperture(
            id="D1",
            aperture_type=ApertureType.DOOR,
            width_mm=900.0,
            height_mm=2100.0,  # 1.89 m2 > 0.5
            wall_segment=LineSegment(start=(0, 0), end=(900, 0)),
            host_room_id="R1",
        )
    ]


def _make_pulse_result(with_rooms: bool = True) -> FundiPulseResult:
    rooms = _make_rooms() if with_rooms else []
    apertures = _make_apertures() if with_rooms else []
    items = [
        BOQItem(
            nrm2_code="14.2.1.1",
            description="External masonry wall",
            unit="m3",
            quantity=10.0,
            rate_kes=13500.0,
            amount_kes=135000.0,
            source="pulse",
            confidence=0.9,
        ),
        BOQItem(
            nrm2_code="11.3.1.1",
            description="RC slab",
            unit="m3",
            quantity=3.6,
            rate_kes=24000.0,
            amount_kes=86400.0,
            source="pulse",
            confidence=0.9,
        ),
    ]
    return FundiPulseResult(
        job_id="takeoff-1",
        rooms=rooms,
        apertures=apertures,
        boq=BOQ(project_id="takeoff-1", items=items, total_cost_estimate=221400.0),
    )


@pytest.fixture()
def client() -> TestClient:
    app = FastAPI()
    app.include_router(qs_router, prefix="/api/qs")
    return TestClient(app)


def test_orchestrator_runs_full_pipeline() -> None:
    orch = DXFTakeoffOrchestrator()
    with patch.object(orch, "_run_pulse", new=AsyncMock(return_value=_make_pulse_result())):
        res = orch.build_takeoff_from_pulse(_make_pulse_result(), ProjectConfig(project_name="Villa"))
    assert res.project_name == "Villa"
    assert len(res.sections) > 0
    assert res.summary.total_contract_sum_kes > res.summary.measured_works_kes


def test_csmm_mapper_nrm2_to_trade() -> None:
    mapper = CSMMMapper()
    assert mapper.map("11.3.1.1")[0] == "D"
    assert mapper.map("14.2.1.1")[0] == "E"
    assert mapper.map("25.1.1.1")[0] == "L"
    assert mapper.map("22.1.1.1")[0] == "G"


def test_external_wall_area_deducts_apertures() -> None:
    eng = MeasurementEngine()
    rooms = _make_rooms()
    # Combined 8m x 3m -> ext perimeter = 2*(8+3) = 22m -> gross = 22*3 = 66 m2; deduct 1.89 = 64.11
    area = eng.external_wall_area(rooms, _make_apertures(), storey_height=3.0)
    assert area == pytest.approx(64.11, abs=0.02)


def test_internal_wall_area_shared_edges() -> None:
    eng = MeasurementEngine()
    rooms = _make_rooms()
    # Shared edge is 3m * 3m = 9.0 m2
    area = eng.internal_wall_area(rooms, storey_height=3.0)
    assert area == pytest.approx(9.0, abs=0.01)


def test_roof_area_pitch_factor() -> None:
    eng = MeasurementEngine()
    # 24 m2 * 1.15 = 27.6 m2
    assert eng.roof_area(_make_rooms(), pitch_factor=1.15) == 27.6


def test_excavation_volume() -> None:
    eng = MeasurementEngine()
    # 24 m2 * 1.5 m = 36.0 m3
    assert eng.excavation_volume(_make_rooms(), depth_m=1.5) == 36.0


def test_concrete_volume_substructure() -> None:
    eng = MeasurementEngine()
    vols = eng.concrete_volume_substructure(_make_rooms())
    assert vols["total_m3"] > 0


def test_floor_area_by_type() -> None:
    eng = MeasurementEngine()
    by_type = eng.floor_area_by_type(_make_rooms())
    assert by_type[RoomType.BEDROOM] == 12.0
    assert by_type[RoomType.LIVING] == 12.0


def test_boq_sections_grouped_by_trade() -> None:
    orch = DXFTakeoffOrchestrator()
    res = orch.build_takeoff_from_pulse(_make_pulse_result(), ProjectConfig())
    refs = [s.csmm_reference for s in res.sections]
    assert "A" in refs
    assert "D" in refs
    assert "E" in refs


def test_prelims_applied_as_percentage() -> None:
    orch = DXFTakeoffOrchestrator()
    cfg = ProjectConfig(include_prelims=True, prelims_pct=12.5)
    res = orch.build_takeoff_from_pulse(_make_pulse_result(), cfg)
    assert res.summary.prelims_kes == round(res.summary.measured_works_kes * 0.125, 0)


def test_contingency_applied() -> None:
    orch = DXFTakeoffOrchestrator()
    cfg = ProjectConfig(include_contingency=True, contingency_pct=5.0)
    res = orch.build_takeoff_from_pulse(_make_pulse_result(), cfg)
    assert res.summary.contingency_kes == round(res.summary.measured_works_kes * 0.05, 0)


def test_total_contract_sum_correct() -> None:
    orch = DXFTakeoffOrchestrator()
    res = orch.build_takeoff_from_pulse(_make_pulse_result(), ProjectConfig())
    s = res.summary
    expected = round(s.measured_works_kes + s.prelims_kes + s.contingency_kes + s.overhead_profit_kes, 0)
    assert s.total_contract_sum_kes == expected


def test_no_rooms_emits_manual_measurement_warning() -> None:
    orch = DXFTakeoffOrchestrator()
    res = orch.build_takeoff_from_pulse(_make_pulse_result(with_rooms=False), ProjectConfig())
    assert any("No spatial data detected" in w for w in res.warnings)


def test_auto_takeoff_endpoint_returns_200(client: TestClient) -> None:
    with patch.object(
        DXFTakeoffOrchestrator,
        "run",
        new=AsyncMock(
            return_value=DXFTakeoffOrchestrator().build_takeoff_from_pulse(
                _make_pulse_result(), ProjectConfig(project_name="API Villa")
            )
        ),
    ):
        resp = client.post(
            "/api/qs/auto-takeoff",
            files=[("files", ("plan.dxf", b"0\nEOF\n", "application/dxf"))],
            data={"project_config": json.dumps({"project_name": "API Villa"})},
        )
    assert resp.status_code == 200
    assert resp.json()["project_name"] == "API Villa"


def test_boq_pdf_download_content_type(client: TestClient) -> None:
    with patch.object(
        DXFTakeoffOrchestrator,
        "run",
        new=AsyncMock(
            return_value=DXFTakeoffOrchestrator().build_takeoff_from_pulse(
                _make_pulse_result(), ProjectConfig(project_name="PDF Villa")
            )
        ),
    ):
        client.post(
            "/api/qs/auto-takeoff",
            files=[("files", ("plan.dxf", b"0\nEOF\n", "application/dxf"))],
            data={"project_config": json.dumps({"project_name": "PDF Villa"})},
        )
    pdf_resp = client.get("/api/qs/auto-takeoff/takeoff-1/pdf")
    assert pdf_resp.status_code == 200
    assert "application/pdf" in pdf_resp.headers["content-type"]
    assert pdf_resp.content.startswith(b"%PDF")


def test_rate_update_persists(client: TestClient) -> None:
    backup = RATES_FILE.read_text(encoding="utf-8") if RATES_FILE.exists() else None
    try:
        resp = client.post(
            "/api/qs/rates/update",
            json=[{"nrm2_code": "14.2.1.1", "rate_kes": 14250.0}],
        )
        assert resp.status_code == 200
        get_resp = client.get("/api/qs/rates")
        assert get_resp.status_code == 200
        assert get_resp.json()["rates"]["14.2.1.1"] == 14250.0
    finally:
        if backup is not None:
            RATES_FILE.write_text(backup, encoding="utf-8")
        elif RATES_FILE.exists():
            RATES_FILE.unlink()
