import io
import zipfile

import pytest
from openpyxl import load_workbook

from bim.qs.export import to_zip
from bim.qs.measure import MeasurementError, bar_cut_length_mm
from bim.qs.service import QSService

TEST_RATE = 100.0  # dummy value, not a real KES rate

WALL = {"id": "w1", "type": "wall", "length": 5, "height": 3}
COLUMN = {"id": "c1", "type": "column", "width": 0.3, "depth": 0.3, "height": 3,
          "rebar": [{"diameter_mm": 16, "count": 4, "shape_code": "00", "dims_mm": {"A": 3000}}]}


@pytest.fixture
def svc():
    return QSService(lambda code, unit: TEST_RATE)


def add(e):
    return {"op": "add", "entity": e}


def items(svc):
    return {r["item_code"]: r for r in svc.boq("p")["items"]}


def test_add_wall_gives_15m2_plaster(svc):
    res = svc.sync("p", [add(WALL)])
    row = next(r for r in res["boq_delta"] if r["item_code"] == "L.PLASTER.WALL")
    assert row["description"].startswith("wall_plaster")
    assert (row["quantity"], row["unit"]) == (pytest.approx(15.0), "m2")
    assert row["amount_KES"] == 1500.0 and row["flash"] == "add"


def test_delete_column_removes_its_items(svc):
    svc.sync("p", [add(COLUMN)])
    assert {"E.CONC.C25", "F.FWK.COLUMN", "G.REBAR.Y16"} <= items(svc).keys()
    res = svc.sync("p", [{"op": "delete", "entity": {"id": "c1", "type": "column"}}])
    assert items(svc) == {} and res["total_KES"] == 0
    assert all(r["change"] == "removed" and r["quantity"] == 0 and r["flash"] == "delete"
               for r in res["boq_delta"])


def test_delete_keeps_other_entities_share(svc):
    svc.sync("p", [add(COLUMN), add({**COLUMN, "id": "c2"})])
    res = svc.sync("p", [{"op": "delete", "entity": {"id": "c1"}}])
    conc = items(svc)["E.CONC.C25"]
    assert conc["quantity"] == 0.27 and conc["entity_ids"] == ["c2"]
    assert all(r["flash"] == "delete" for r in res["boq_delta"])


def test_column_quantities(svc):
    svc.sync("p", [add(COLUMN)])
    got = items(svc)
    assert got["E.CONC.C25"]["quantity"] == 0.27
    assert got["F.FWK.COLUMN"]["quantity"] == 3.6
    assert got["G.REBAR.Y16"]["quantity"] == pytest.approx(4 * 3 * 1.579, abs=0.01)


@pytest.mark.parametrize("w,h,net", [(0.5, 1.0, 15.0), (1.0, 1.0, 14.0), (0.6, 0.6, 15.0)])
def test_opening_threshold(svc, w, h, net):
    svc.sync("p", [add({**WALL, "openings": [{"width": w, "height": h}]})])
    assert items(svc)["L.PLASTER.WALL"]["quantity"] == net


def test_hosted_window_updates_wall_once(svc):
    window = {"id": "o1", "type": "window", "host_id": "w1", "width": 1.5, "height": 1.2}
    svc.sync("p", [add({**WALL, "openings": [{"id": "o1", "width": 1.5, "height": 1.2}]})])
    svc.sync("p", [add(window)])
    assert items(svc)["L.PLASTER.WALL"]["quantity"] == 13.2  # not deducted twice
    svc.sync("p", [{"op": "modify", "entity": {**window, "width": 2.0}}])
    assert items(svc)["L.PLASTER.WALL"]["quantity"] == 12.6


def test_modify_replaces_and_resend_is_idempotent(svc):
    svc.sync("p", [add(WALL)])
    svc.sync("p", [{"op": "modify", "entity": {**WALL, "length": 4}}])
    assert items(svc)["L.PLASTER.WALL"]["quantity"] == 12.0
    assert svc.sync("p", [add({**WALL, "length": 4})])["boq_delta"] == []


def test_bad_batch_changes_nothing(svc):
    with pytest.raises(MeasurementError, match="b1"):
        svc.sync("p", [add(WALL), add({"id": "b1", "type": "beam", "length": -1})])
    assert items(svc) == {}


def test_projects_are_separate(svc):
    svc.sync("p", [add(WALL)])
    assert svc.boq("other")["items"] == []


def test_missing_rates_are_not_priced():
    res = QSService().sync("p", [add(WALL)])
    assert all(r["rate_KES"] is None and r["amount_KES"] is None for r in res["boq_delta"])
    assert res["unrated_count"] == 2 and res["total_KES"] == 0


def test_every_type_measures(svc):
    chamber = {"length": 1, "width": 1, "depth": 1.2}
    svc.sync("p", [add(e) for e in [
        WALL, COLUMN,
        {"id": "b", "type": "beam", "length": 4, "width": 0.2, "depth": 0.4},
        {"id": "s", "type": "slab", "length": 4, "width": 3, "thickness": 0.15},
        {"id": "st", "type": "stair", "risers": 16, "rise": 0.17, "going": 0.28, "width": 1.2, "waist": 0.15},
        {"id": "r", "type": "roof", "plan_area": 100, "pitch_deg": 30},
        {"id": "m", "type": "manhole", **chamber},
        {"id": "sp", "type": "septic", **chamber},
        {"id": "wn", "type": "window", "width": 1.2, "height": 1.2},
        {"id": "d", "type": "door", "width": 0.9, "height": 2.1},
    ]])
    got = items(svc)
    assert got["F.FWK.BEAM"]["quantity"] == 4.0
    assert got["F.FWK.SLAB"]["quantity"] == 14.1
    assert got["J.ROOF.iron-sheet"]["quantity"] == 115.47
    assert got["E.SLAB.AREA"]["amount_KES"] is None
    sections = [r["section"] for r in svc.boq("p")["items"]]
    assert sections == sorted(sections)


@pytest.mark.parametrize("shape,dims,dia,expected", [
    ("00", {"A": 3000}, 16, 3000),
    ("11", {"A": 1000, "B": 300}, 12, 1300),            # 1300-12-12 = 1276
    ("21", {"A": 500, "B": 1000, "C": 500}, 12, 1975),  # 2000-24-24 = 1952
    ("51", {"A": 400, "B": 200, "C": 100}, 8, 1325),    # 1400-40-40 = 1320
])
def test_bar_lengths(shape, dims, dia, expected):
    assert bar_cut_length_mm(shape, dims, dia) == expected


def test_export_contains_xlsx_and_pdf(svc):
    svc.sync("p", [add({**WALL, "material": "block"})])
    z = zipfile.ZipFile(io.BytesIO(to_zip("=p", svc.boq("p"))))
    assert sorted(z.namelist()) == ["BOQ.pdf", "BOQ.xlsx"]
    assert z.read("BOQ.pdf").startswith(b"%PDF")
    ws = load_workbook(io.BytesIO(z.read("BOQ.xlsx"))).active
    values = [c.value for row in ws.iter_rows() for c in row]
    assert "L.PLASTER.WALL" in values and any(str(v).startswith("=ROUND(") for v in values)


def test_http_routes():
    pytest.importorskip("fastapi")
    pytest.importorskip("httpx")
    from fastapi import FastAPI
    from fastapi.testclient import TestClient

    from api.routers import qs_sync

    app = FastAPI()
    app.include_router(qs_sync.router)
    client = TestClient(app)
    res = client.post("/api/bim/qs-sync", json={"project_id": "h", "entities_delta": [add(WALL)]})
    assert res.status_code == 200 and res.json()["boq_delta"]
    bad = client.post("/api/bim/qs-sync", json={"project_id": "h", "entities_delta": [add({"id": "x", "type": "?"})]})
    assert bad.status_code == 422
    assert client.get("/api/bim/boq", params={"project_id": "h"}).json()["items"]
    assert client.post("/api/bim/export-boq", json={"project_id": "h"}).content[:2] == b"PK"
