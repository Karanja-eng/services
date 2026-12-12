import io
import shutil
import subprocess
import tempfile
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import create_engine, insert
from sqlalchemy.orm import Session

from bim.boq import create_full_boq_router, get_rate_table
from bim.boq.csmm import ENTITY_PRIMARY_SECTION, SECTION_CODES, SECTIONS, sheet_name
from bim.boq.export_pdf import build_pdf
from bim.boq.export_xlsx import BRAND_PURPLE, build_workbook
from bim.boq.measure import BLOCK_THICKNESSES, CONCRETE_GRADE_KEYS, REBAR_DIAMETERS
from bim.boq.models import ProjectInfo
from bim.boq.repository import InMemoryEntityRepository, SqlAlchemyEntityRepository, _metadata, canonical_entities, projects
from bim.boq.service import ProjectNotFound, assemble, build_full_boq, measure_entities

PROJECT = ProjectInfo(id="p1", name="Kileleshwa Residence", client="Mr. Otieno", location="Nairobi", qs_firm="Fundi QS Ltd", nca_reg_no="NCA/QS/1234")

ALL_TYPES = [
    {"id": "F1", "type": "footing", "kind": "pad", "length": 1.5, "width": 1.5, "depth": 0.6, "count": 4, "storey": "Foundation"},
    {"id": "C1", "type": "column", "width": 0.3, "depth": 0.3, "height": 3.0, "count": 4, "storey": "Ground Floor"},
    {"id": "B1", "type": "beam", "length": 5.0, "width": 0.23, "depth": 0.45, "storey": "Ground Floor"},
    {"id": "S0", "type": "slab", "kind": "ground", "length": 5.0, "width": 4.0, "thickness": 0.125, "storey": "Ground Floor"},
    {"id": "S1", "type": "slab", "kind": "suspended", "length": 5.0, "width": 4.0, "thickness": 0.15, "storey": "First Floor"},
    {"id": "W1", "type": "wall", "length": 5.0, "height": 3.0, "thickness": 0.15, "storey": "Ground Floor"},
    {"id": "D1", "type": "door", "host_id": "W1", "width": 0.9, "height": 2.1, "storey": "Ground Floor"},
    {"id": "WIN1", "type": "window", "host_id": "W1", "width": 1.2, "height": 1.2, "storey": "Ground Floor"},
    {"id": "R1", "type": "room", "length": 5.0, "width": 4.0, "storey": "Ground Floor"},
    {"id": "RF1", "type": "roof", "area": 30.0, "storey": "Roof"},
    {"id": "ST1", "type": "steel_member", "length": 6.0, "mass_per_m": 25.0, "storey": "First Floor"},
    {"id": "P1", "type": "pipe", "material": "upvc", "diameter_mm": 110, "length": 8.0, "storey": "Ground Floor"},
    {"id": "X1", "type": "fixture", "kind": "wc", "storey": "Ground Floor"},
    {"id": "E1", "type": "electrical", "kind": "socket", "count": 6, "storey": "Ground Floor"},
    {"id": "EX1", "type": "excavation", "kind": "topsoil", "area": 40.0, "storey": "Foundation"},
    {"id": "DEM1", "type": "demolition", "material": "masonry", "length": 4.0, "height": 2.5, "thickness": 0.2, "storey": "Ground Floor"},
    {"id": "U1", "type": "underpinning", "length": 3.0, "width": 0.9, "depth": 1.0, "storey": "Foundation"},
    {"id": "RW1", "type": "rubble_wall", "length": 10.0, "height": 1.0, "thickness": 0.45, "storey": "Foundation"},
    {"id": "A1", "type": "asphalt", "area": 100.0, "storey": "External"},
]


def boq_for(entities, **kw):
    return assemble(measure_entities(entities), PROJECT, get_rate_table(), **kw)


def section(boq, code):
    return next(s for s in boq.sections if s.code == code)


def item(boq, code, key, storey=None):
    return next(i for i in section(boq, code).items if i.rate_key == key and (storey is None or i.storey == storey))


# ---- the three required tests --------------------------------------------------------


def test_concrete_column_is_section_d_with_correct_volume():
    # 0.5 m x 1.0 m x 3.0 m column = 1.5 m³
    boq = boq_for([{"id": "C", "type": "column", "width": 0.5, "depth": 1.0, "height": 3.0}])
    concrete = item(boq, "D", "concrete_grade25")
    assert concrete.section == "D"
    assert concrete.unit == "m³"
    assert concrete.quantity == 1.5


def test_ten_by_five_by_three_column_is_150_m3():
    # The brief says 10m x 5m x 3m gives 1.5 m³; the arithmetic is 150 m³ (1.5 is 0.5 x 1.0 x 3.0).
    boq = boq_for([{"id": "C", "type": "column", "width": 10, "depth": 5, "height": 3}])
    assert item(boq, "D", "concrete_grade25").quantity == 150.0


def test_rate_table_returns_18500_for_concrete_grade25():
    assert get_rate_table().rate("concrete_grade25") == 18500


def test_excel_export_has_sheet_d_concrete_work():
    boq = boq_for(ALL_TYPES)
    wb = load_workbook(io.BytesIO(build_workbook(boq)))
    assert "D — Concrete Work" in wb.sheetnames


# ---- rate table ------------------------------------------------------------------------


def test_rate_table_has_50_positive_items_and_given_rates():
    t = get_rate_table()
    assert len(t) == 50
    assert all(i.rate > 0 for i in t)
    assert t.rate("reinforcement_y16") == 125
    assert t.rate("formwork_soffit") == 850
    assert t.rate("blockwork_150") == 1200
    assert t.rate("plaster_and_paint") == 450


def test_every_rate_key_used_by_rules_exists():
    t = get_rate_table()
    keys = set(CONCRETE_GRADE_KEYS.values()) | set(BLOCK_THICKNESSES.values()) | {f"reinforcement_y{d}" for d in REBAR_DIAMETERS}
    for k in keys:
        assert k in t
    boq = boq_for(ALL_TYPES)
    for s in boq.sections:
        for i in s.items:
            if s.code != "A":
                assert i.rate_key in t
                assert t.item(i.rate_key).section == s.code
                assert i.rate_KES == t.rate(i.rate_key)


def test_unknown_rate_raises():
    with pytest.raises(KeyError):
        get_rate_table().rate("nope")


# ---- sections and grouping -----------------------------------------------------------------


def test_sections_are_csmm_a_to_p_in_order():
    boq = boq_for(ALL_TYPES)
    assert [s.code for s in boq.sections] == list("ABCDEFGH") + ["J", "K", "L", "M", "N", "P"]
    assert [s.code for s in boq.sections] == SECTION_CODES
    assert all(len(sheet_name(c)) <= 31 for c in SECTION_CODES)


def test_all_sections_populate_from_representative_model():
    boq = boq_for(ALL_TYPES)
    assert not boq.warnings
    for s in boq.sections:
        assert s.items, f"section {s.code} empty"


def test_each_entity_type_lands_in_its_primary_section():
    for e in ALL_TYPES:
        if e["type"] in ("door", "window"):
            continue  # priced per rate: flush door -> J, window -> L
        boq = boq_for([e])
        codes = {s.code for s in boq.sections if s.items} - {"A"}
        assert ENTITY_PRIMARY_SECTION[e["type"]] in codes, e["type"]


def test_item_refs_and_section_totals_add_up():
    boq = boq_for(ALL_TYPES)
    for s in boq.sections:
        assert [i.ref for i in s.items] == [f"{s.code}{n:03d}" for n in range(1, len(s.items) + 1)]
        assert s.total_KES == float(sum(Decimal(str(i.amount_KES)) for i in s.items))
        for i in s.items:
            # Excel ROUND semantics: half up on the decimal product
            expected = float((Decimal(str(i.quantity)) * Decimal(str(i.rate_KES))).quantize(Decimal("0.01"), ROUND_HALF_UP))
            assert i.amount_KES == expected
    assert boq.grand_total_KES == pytest.approx(sum(s.total_KES for s in boq.sections), abs=0.005)


def test_wall_net_of_openings_and_plaster_both_faces():
    boq = boq_for(ALL_TYPES)
    net = 5 * 3 - 0.9 * 2.1 - 1.2 * 1.2  # 11.67
    assert item(boq, "E", "blockwork_150").quantity == pytest.approx(net, abs=0.001)
    # wall faces (2 x net) plus ceiling of the 5 x 4 room
    assert item(boq, "P", "plaster_and_paint").quantity == pytest.approx(2 * net + 20.0, abs=0.001)


def test_beam_slab_footing_quantities():
    boq = boq_for(ALL_TYPES)
    assert item(boq, "D", "formwork_soffit", "Ground Floor").quantity == pytest.approx(5 * 0.23)
    assert item(boq, "D", "formwork_sides", "Ground Floor").quantity == pytest.approx(2 * 5 * 0.45)
    footing_conc = 1.5 * 1.5 * 0.6 * 4
    assert item(boq, "D", "concrete_grade25", "Foundation").quantity == pytest.approx(footing_conc)
    assert item(boq, "C", "excavate_foundation_trench").quantity == pytest.approx(1.5 * 1.5 * 0.65 * 4)
    assert item(boq, "C", "hardcore_filling").quantity == pytest.approx(5 * 4 * 0.15)
    assert item(boq, "K", "structural_steel").quantity == 150.0


def test_same_item_in_two_storeys_is_listed_per_storey():
    boq = boq_for(ALL_TYPES)
    storeys = {i.storey for i in section(boq, "D").items if i.rate_key == "concrete_grade25"}
    assert storeys == {"Foundation", "Ground Floor", "First Floor"}


# ---- bad input never crashes the BOQ -------------------------------------------------------------


def test_bad_entities_become_warnings():
    boq = boq_for([
        {"id": "ok", "type": "column", "width": 0.3, "depth": 0.3, "height": 3},
        {"id": "no-height", "type": "column", "width": 0.3, "depth": 0.3},
        {"id": "neg", "type": "beam", "length": -1, "width": 0.2, "depth": 0.4},
        {"id": "g40", "type": "column", "width": 0.3, "depth": 0.3, "height": 3, "grade": "G40"},
        {"id": "sofa", "type": "furniture"},
        {"id": "sofa2", "type": "furniture"},
    ])
    msgs = " | ".join(w.message for w in boq.warnings)
    assert "needs 'height'" in msgs and "invalid length" in msgs and "G40" in msgs
    assert "2 'furniture' entities not measured" in msgs
    assert boq.entity_count == 6 and boq.measured_entity_count == 1
    assert item(boq, "D", "concrete_grade25").entity_ids == ["ok"]


def test_empty_project():
    boq = boq_for([])
    assert boq.grand_total_KES == 0 and all(not s.items for s in boq.sections)


# ---- preliminaries and filters ---------------------------------------------------------------------


def test_preliminaries_are_percentage_of_works():
    boq = boq_for(ALL_TYPES)
    works = sum(s.total_KES for s in boq.sections if s.code != "A")
    a = section(boq, "A")
    assert len(a.items) == 1 and a.items[0].unit == "sum"
    assert a.total_KES == pytest.approx(works * 0.08, abs=0.01)
    assert boq_for(ALL_TYPES, preliminaries_pct=0).sections[0].items == []


def test_storey_filter_recomputes_preliminaries_and_totals():
    full = boq_for(ALL_TYPES)
    f = boq_for(ALL_TYPES, storeys=["Foundation"])
    works = sum(s.total_KES for s in f.sections if s.code != "A")
    assert {i.storey for s in f.sections for i in s.items if s.code != "A"} == {"Foundation"}
    assert section(f, "A").total_KES == pytest.approx(works * 0.08, abs=0.01)
    assert f.grand_total_KES < full.grand_total_KES
    assert f.storeys == full.storeys  # filter options stay complete


def test_section_filter_hides_sections_but_keeps_prelim_basis():
    full = boq_for(ALL_TYPES)
    f = boq_for(ALL_TYPES, sections=["d", "A"])
    assert [s.code for s in f.sections if s.items] == ["A", "D"]
    assert section(f, "A").total_KES == section(full, "A").total_KES
    assert f.grand_total_KES == pytest.approx(section(f, "A").total_KES + section(f, "D").total_KES, abs=0.01)
    with pytest.raises(ValueError):
        boq_for(ALL_TYPES, sections=["Z"])


# ---- Excel -----------------------------------------------------------------------------------------


def test_excel_structure_header_and_autofit():
    boq = boq_for(ALL_TYPES)
    wb = load_workbook(io.BytesIO(build_workbook(boq)))
    assert wb.sheetnames[0] == "Summary"
    assert wb.sheetnames[1:] == [sheet_name(s.code) for s in boq.sections if s.items]
    for ws in wb.worksheets:
        cells = [ws.cell(5, c) for c in range(1, ws.max_column + 1)]
        assert all(c.fill.start_color.rgb.endswith(BRAND_PURPLE) for c in cells)
        assert all(c.font.color.rgb.endswith("FFFFFF") and c.font.bold for c in cells)
        assert all((ws.column_dimensions[c.column_letter].width or 0) >= len(str(c.value)) for c in cells)
    d = wb["D — Concrete Work"]
    assert d.column_dimensions["B"].width > d.column_dimensions["E"].width  # description wider than unit


def test_excel_only_populated_sections_get_sheets():
    boq = boq_for([{"id": "C", "type": "column", "width": 0.3, "depth": 0.3, "height": 3}])
    names = load_workbook(io.BytesIO(build_workbook(boq))).sheetnames
    assert names == ["Summary", "A — Preliminaries", "D — Concrete Work"]


def test_excel_formulas_recalculate_to_api_totals():
    soffice = shutil.which("soffice") or shutil.which("libreoffice")
    if not soffice:
        pytest.skip("LibreOffice not available")
    boq = boq_for(ALL_TYPES)
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp, "in.xlsx")
        src.write_bytes(build_workbook(boq))
        out = Path(tmp, "out")
        subprocess.run([soffice, "--headless", "--convert-to", "xlsx", "--outdir", str(out), str(src)],
                       check=True, capture_output=True, timeout=120)
        wb = load_workbook(out / "in.xlsx", data_only=True)
    summary = wb["Summary"]
    rows = {summary.cell(r, 1).value: summary.cell(r, 3).value for r in range(6, summary.max_row + 1) if summary.cell(r, 1).value}
    for s in boq.sections:
        if s.items:
            assert rows[s.code] == pytest.approx(s.total_KES, abs=0.01)
    grand = next(summary.cell(r, 3).value for r in range(6, summary.max_row + 1) if summary.cell(r, 2).value == "GRAND TOTAL (KES)")
    assert grand == pytest.approx(boq.grand_total_KES, abs=0.01)


# ---- PDF -----------------------------------------------------------------------------------------------


def test_pdf_builds_with_title_block_pages():
    pdf = build_pdf(boq_for(ALL_TYPES))
    assert pdf.startswith(b"%PDF")
    assert pdf.count(b"/Type /Page\n") + pdf.count(b"/Type /Page ") >= 2


# ---- route ---------------------------------------------------------------------------------------------


@pytest.fixture
def client():
    repo = InMemoryEntityRepository()
    repo.add_project(PROJECT, ALL_TYPES)
    app = FastAPI()
    app.include_router(create_full_boq_router(lambda: repo))
    return TestClient(app)


def test_route_returns_full_boq_json(client):
    r = client.post("/api/bim/full-boq", json={"project_id": "p1"})
    assert r.status_code == 200
    body = r.json()
    assert body["currency"] == "KES" and body["project"]["name"] == "Kileleshwa Residence"
    assert [s["code"] for s in body["sections"]] == SECTION_CODES
    d = next(s for s in body["sections"] if s["code"] == "D")
    first = d["items"][0]
    assert {"ref", "description", "quantity", "unit", "rate_KES", "amount_KES", "storey"} <= first.keys()
    assert body["grand_total_KES"] == pytest.approx(sum(s["total_KES"] for s in body["sections"]), abs=0.01)


def test_route_errors(client):
    assert client.post("/api/bim/full-boq", json={"project_id": "missing"}).status_code == 404
    assert client.post("/api/bim/full-boq", json={"project_id": "p1", "sections": ["Z"]}).status_code == 422
    assert client.post("/api/bim/full-boq", json={}).status_code == 422


def test_route_exports(client):
    x = client.post("/api/bim/full-boq/export/xlsx", json={"project_id": "p1", "storeys": ["Foundation"]})
    assert x.status_code == 200 and "spreadsheetml" in x.headers["content-type"]
    assert ".xlsx" in x.headers["content-disposition"]
    wb = load_workbook(io.BytesIO(x.content))
    assert "D — Concrete Work" in wb.sheetnames and "E — Brickwork and Blockwork" not in wb.sheetnames
    p = client.post("/api/bim/full-boq/export/pdf", json={"project_id": "p1"})
    assert p.status_code == 200 and p.content.startswith(b"%PDF")


# ---- SQLAlchemy repository ------------------------------------------------------------------------------


def test_sqlalchemy_repository_end_to_end():
    engine = create_engine("sqlite://")
    _metadata.create_all(engine)
    with Session(engine) as session:
        session.execute(insert(projects).values(id="p9", name="Mombasa Warehouse", nca_reg_no="NCA/9"))
        session.execute(insert(canonical_entities), [
            {"id": "c1", "project_id": "p9", "type": "column", "storey": "Ground Floor", "props": {"width": 0.5, "depth": 1.0, "height": 3.0}},
            {"id": "c2", "project_id": "other", "type": "column", "storey": "Ground Floor", "props": {"width": 9, "depth": 9, "height": 9}},
        ])
        session.commit()
        repo = SqlAlchemyEntityRepository(session)
        boq = build_full_boq(repo, "p9")
        assert boq.project.name == "Mombasa Warehouse" and boq.project.nca_reg_no == "NCA/9"
        assert item(boq, "D", "concrete_grade25").quantity == 1.5  # other project's column not included
        with pytest.raises(ProjectNotFound):
            build_full_boq(repo, "nope")


def test_section_titles_match_csmm_map():
    assert dict(SECTIONS)["D"] == "Concrete Work" and dict(SECTIONS)["P"] == "Finishes"
