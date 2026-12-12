import io
import re

import ezdxf
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pypdf import PdfReader

from api.routers.export_layout import Frame, Layout, Project, get_layout_source, router

PT = 72 / 25.4


def plan_doc(units=4, k=1.0):
    doc = ezdxf.new("R2010", setup=True)
    doc.units = units
    doc.layers.add("WALLS", color=1, lineweight=50)
    doc.layers.add("NOPRINT").dxf.plot = 0
    m = doc.modelspace()
    m.add_lwpolyline([(0, 0), (20000 * k, 0), (20000 * k, 12000 * k), (0, 12000 * k)],
                     close=True, dxfattribs={"layer": "WALLS"})
    m.add_line((0, 6000 * k), (20000 * k, 6000 * k), dxfattribs={"linetype": "DASHED", "color": 3})
    m.add_line((0, 0), (99999999, 0), dxfattribs={"layer": "NOPRINT"})
    m.add_circle((5000 * k, 3000 * k), 800 * k)
    m.add_text("LOUNGE", height=300 * k).set_placement((10000 * k, 3000 * k))
    m.add_mtext("BED 1\n12 m2", dxfattribs={"char_height": 250 * k, "insert": (10000 * k, 9000 * k)})
    h = m.add_hatch()
    h.set_pattern_fill("ANSI31", scale=50 * k)
    h.paths.add_polyline_path([(0, 0), (2000 * k, 0), (2000 * k, 2000 * k)], is_closed=True)
    m.add_linear_dim(base=(0, 11000 * k), p1=(0, 12000 * k), p2=(5000 * k, 12000 * k),
                     override={"dimtxt": 250 * k, "dimasz": 200 * k, "dimlfac": 1 / k}).render()
    return doc


class Source:
    def __init__(self, size="A1", scale=100, doc=None, x=30):
        self.size, self.scale, self.doc, self.x = size, scale, doc or plan_doc(), x

    def project(self, pid):
        if pid != "p1":
            raise KeyError(pid)
        return Project(name="Kileleshwa Apartments", client="Acme Ltd", location="Nairobi")

    def layout(self, pid, lid):
        frame = Frame(viewId="gf", viewType="floorPlan", name="Ground Floor Plan",
                      scale=self.scale, x=self.x, y=10, w=210, h=140)
        return Layout(size=self.size, number=1, title="PLANS", date="2026-12-08", revision="A", frames=[frame])

    def view_dxf(self, pid, frame):
        return self.doc


def post(fmt="pdf", source=None, pid="p1"):
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_layout_source] = lambda: source or Source()
    return TestClient(app).post("/api/bim/export-layout", json={"project_id": pid, "layout_id": "l1", "format": fmt})


@pytest.mark.parametrize("size,w,h", [("A0", 1189, 841), ("A1", 841, 594), ("A2", 594, 420)])
def test_pdf_page_dimensions(size, w, h):
    r = post(source=Source(size))
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    box = PdfReader(io.BytesIO(r.content)).pages[0].mediabox
    assert float(box.width) == pytest.approx(w * PT, abs=0.01)
    assert float(box.height) == pytest.approx(h * PT, abs=0.01)


def test_pdf_text_lineweight_scale_and_black_only():
    page = PdfReader(io.BytesIO(post().content)).pages[0]
    text = page.extract_text()
    for s in ("Kileleshwa Apartments", "GROUND FLOOR PLAN 1:100", "LOUNGE", "BED 1", "5000"):
        assert s in text
    assert "500000" not in text
    ops = page.get_contents().get_data().decode("latin-1")
    widths = [float(v) for v in re.findall(r"([\d.]+) w\b", ops)]
    assert any(v == pytest.approx(0.5 * PT, abs=0.01) for v in widths)
    assert not re.search(r"\b(rg|RG|k|K)\b(?=\s*\n)", ops)  # no RGB or CMYK
    # 20 000 mm wall at 1:100 must plot exactly 200 mm long
    nums = re.findall(r"([\d.]+) ([\d.]+) m\s+([\d.]+) ([\d.]+) l", ops)
    assert any(abs(float(c) - float(a) - 200 * PT) < 0.05 for a, b, c, d in nums)


def test_metre_units_are_converted():
    assert post(source=Source(doc=plan_doc(units=6, k=0.001))).status_code == 200


def test_too_big_for_frame_is_refused_not_rescaled():
    r = post(source=Source(scale=50))
    assert r.status_code == 422 and "1:50" in r.json()["detail"]


def test_unsupported_entity_is_refused():
    doc = plan_doc()
    doc.modelspace().add_ray((0, 0), (1, 0))
    assert post(source=Source(doc=doc)).status_code == 422


def test_frame_in_binding_margin_is_refused_and_unknown_project_404():
    assert post(source=Source(x=10)).status_code == 422
    assert post(pid="nope").status_code == 404


def test_dxf_has_view_block_at_scale(tmp_path):
    r = post("dxf")
    assert r.status_code == 200
    f = tmp_path / "a.dxf"
    f.write_bytes(r.content)
    doc = ezdxf.readfile(f)
    ref = doc.modelspace().query("INSERT")[0]
    assert ref.dxf.name == "VIEW_01" and ref.dxf.xscale == pytest.approx(0.01)
    assert not doc.audit().errors
