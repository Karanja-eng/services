"""Tests for Structure Builder BBS, MemberPipeline, CadBridge, and unified router."""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import patch

import ezdxf
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cad_intelligence.api.job_store import JobStore
from cad_intelligence.contracts.drawing_contract import FundiPulseResult, StructuralModel
from structure.bar_bending_schedule import (
    BarBendingScheduleGenerator,
    BarShape,
    BeamDesignOutput,
    ColumnDesignOutput,
    FoundationDesignOutput,
    SlabDesignOutput,
)
from structure.cad_bridge import CadBridge
from structure.member_pipeline import (
    BeamDesignParams,
    ColumnDesignParams,
    FoundationDesignParams,
    MemberPipeline,
    SlabDesignParams,
)
from structure.router import router as structure_router


@pytest.fixture()
def client() -> TestClient:
    app = FastAPI()
    app.state.cad_job_store = JobStore()
    app.include_router(structure_router, prefix="/api/structure")
    return TestClient(app)


def test_beam_pipeline_bs8110_end_to_end() -> None:
    res = MemberPipeline().run_beam(BeamDesignParams(code="BS8110", span_m=5.0, member_ref="B1"))
    assert res.member_id == "B1"
    assert res.member_type == "beam"
    assert res.design_output["code"] == "BS8110"
    assert res.bbs.total_steel_kg > 0
    assert res.dxf_bytes is not None
    assert len(res.takeoff_items) == 2


def test_column_pipeline_returns_bbs() -> None:
    res = MemberPipeline().run_column(ColumnDesignParams(code="BS8110", storey_height_m=3.0, member_ref="C1"))
    assert res.member_id == "C1"
    assert res.member_type == "column"
    assert len(res.bbs.bars) == 3
    assert any(b.bar_ref.startswith("Y") for b in res.bbs.bars)


def test_slab_pipeline_returns_bbs() -> None:
    res = MemberPipeline().run_slab(SlabDesignParams(span_x_m=4.0, span_y_m=5.0, member_ref="S1"))
    assert res.member_id == "S1"
    assert res.bbs.total_steel_kg > 0


def test_foundation_pipeline_returns_bbs() -> None:
    res = MemberPipeline().run_foundation(FoundationDesignParams(foundation_type="pad", member_ref="F1"))
    assert res.member_id == "F1"
    assert res.bbs.total_steel_kg > 0


def test_bbs_beam_straight_bar_length_correct() -> None:
    gen = BarBendingScheduleGenerator()
    bbs = gen.beam_bbs(BeamDesignOutput(span_mm=5000.0, bottom_bar_dia_mm=16))
    bot = next(b for b in bbs.bars if b.mark.endswith("-B1"))
    # anchorage = max(12*16, 200) = 200mm each end -> 5000 + 400 = 5400
    assert bot.shape_code == BarShape.CODE_00
    assert bot.length_mm == 5400.0
    assert bot.bar_ref == "Y16"


def test_bbs_beam_stirrup_count_correct() -> None:
    gen = BarBendingScheduleGenerator()
    bbs = gen.beam_bbs(BeamDesignOutput(span_mm=5000.0, link_spacing_mm=200.0))
    links = next(b for b in bbs.bars if b.shape_code == BarShape.CODE_25)
    # end_zone = min(50, 250) = 50 -> (5000 - 100)//200 + 1 = 25
    assert links.no_of_bars == 25
    assert links.bar_ref == "R8"


def test_bbs_column_lap_length_40d() -> None:
    gen = BarBendingScheduleGenerator()
    bbs = gen.column_bbs(ColumnDesignOutput(storey_height_mm=3000.0, main_bar_dia_mm=16))
    main = next(b for b in bbs.bars if b.mark.endswith("-M1"))
    # 3000 + 2 * (40 * 16) = 3000 + 1280 = 4280
    assert main.length_mm == 4280.0


def test_bbs_slab_top_bar_length_0_3_span() -> None:
    gen = BarBendingScheduleGenerator()
    bbs = gen.slab_bbs(SlabDesignOutput(span_x_mm=4000.0, main_bar_dia_mm=12))
    top = next(b for b in bbs.bars if b.mark.endswith("-T1"))
    # 0.3 * 4000 + max(12*12, 200) = 1200 + 200 = 1400
    assert top.shape_code == BarShape.CODE_11
    assert top.length_mm == 1400.0


def test_bbs_total_steel_kg_correct() -> None:
    gen = BarBendingScheduleGenerator()
    bbs = gen.beam_bbs(BeamDesignOutput())
    expected = round(sum(b.mass_kg for b in bbs.bars), 2)
    assert bbs.total_steel_kg == expected
    assert round(sum(bbs.summary.values()), 2) == expected


def test_bbs_to_csv_has_correct_columns() -> None:
    gen = BarBendingScheduleGenerator()
    bbs = gen.beam_bbs(BeamDesignOutput())
    csv_str = gen.to_csv(bbs)
    header = csv_str.splitlines()[0]
    for col in ("Mark", "Bar Ref", "Shape Code", "No. of Bars", "Length (mm)", "Mass (kg)"):
        assert col in header
    assert "TOTAL STEEL (kg)" in csv_str


def test_cad_bridge_text_scale_fix() -> None:
    doc = ezdxf.new("R2010")
    doc.modelspace().add_text("BEAM B1", dxfattribs={"height": 100.0})
    import io
    s = io.StringIO()
    doc.write(s)
    scaled_bytes = CadBridge().fix_text_scale(s.getvalue().encode("utf-8"), 0.1)
    doc2 = ezdxf.read(io.StringIO(scaled_bytes.decode("utf-8")))
    texts = [e for e in doc2.modelspace() if e.dxftype() == "TEXT"]
    assert texts[0].dxf.height == pytest.approx(10.0)


def test_structure_router_beam_returns_200(client: TestClient) -> None:
    resp = client.post("/api/structure/design/beam", json={"span_m": 6.0, "member_ref": "B99"})
    assert resp.status_code == 200
    data = resp.json()
    assert data["member_id"] == "B99"
    assert data["bbs"]["total_steel_kg"] > 0


def test_structure_router_bbs_csv_download(client: TestClient) -> None:
    client.post("/api/structure/design/beam", json={"span_m": 5.0, "member_ref": "B10"})
    resp = client.get("/api/structure/bbs/B10/csv")
    assert resp.status_code == 200
    assert "text/csv" in resp.headers["content-type"]
    assert "BBS_B10.csv" in resp.headers["content-disposition"]


def test_structure_router_cad_download(client: TestClient) -> None:
    client.post("/api/structure/design/column", json={"storey_height_m": 3.0, "member_ref": "C10"})
    resp = client.get("/api/structure/cad/C10")
    assert resp.status_code == 200
    assert "C10.dxf" in resp.headers["content-disposition"]


def test_full_structure_from_pulse_result() -> None:
    pulse = FundiPulseResult(
        job_id="p-struct",
        structural_model=StructuralModel(
            model_id="sm1",
            members_count=3,
            elements=[
                {"element_type": "beam"},
                {"element_type": "column"},
                {"element_type": "slab"},
            ],
        ),
    )
    res = MemberPipeline().run_full_structure(pulse, code="BS8110")
    assert len(res.members) == 3
    assert res.steel_kg_total > 0
    assert res.concrete_m3_total > 0
    assert res.dxf_assembly_job_id is not None
