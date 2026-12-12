import gzip
import re

import ezdxf
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bim.svg_renderer import dxf_to_svg
from api.routers import bim_view_svg


def _doc():
    doc = ezdxf.new("R2010")
    for name in ("A-WALL", "A-COLUMN", "A-3D-MASS", "A-RENDER-LIGHT", "A-ROOM-LABEL"):
        doc.layers.add(name)
    msp = doc.modelspace()
    msp.add_line((0, 0), (5000, 0), dxfattribs={"layer": "A-WALL"})
    msp.add_line((0, 0), (0, 3000), dxfattribs={"layer": "A-3D-MASS"})
    msp.add_circle((100, 100), 150, dxfattribs={"layer": "A-COLUMN"})
    msp.add_text("LOUNGE", height=200, dxfattribs={"layer": "A-ROOM-LABEL", "insert": (1000, 1000)})
    msp.add_3dface([(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], dxfattribs={"layer": "A-WALL"})
    return doc


def test_wall_line_at_correct_coordinates():
    svg = dxf_to_svg(_doc())
    m = re.search(r'<line x1="([\d.\-]+)" y1="([\d.\-]+)" x2="([\d.\-]+)" y2="([\d.\-]+)"[^>]*data-layer="A-WALL"', svg)
    assert m and tuple(map(float, m.groups())) == (0.0, 0.0, 5000.0, 0.0)


def test_excludes_3d_and_render_and_includes_labels():
    svg = dxf_to_svg(_doc())
    assert "A-3D-MASS" not in svg and "3DFACE" not in svg
    assert "<circle" in svg and "LOUNGE" in svg


@pytest.fixture
def client(tmp_path, monkeypatch):
    _doc().saveas(tmp_path / "v1.dxf")
    monkeypatch.setattr(bim_view_svg, "DXF_DIR", tmp_path)
    monkeypatch.setattr(bim_view_svg, "dxf_resolver", bim_view_svg.resolve_dxf_path)
    app = FastAPI(); app.include_router(bim_view_svg.router)
    return TestClient(app)


def test_route_gzip_and_cache_hit(client):
    r1 = client.get("/api/bim/view-svg?view_id=v1", headers={"accept-encoding": "gzip"})
    assert r1.status_code == 200 and r1.headers["x-cache"] == "MISS"
    r2 = client.get("/api/bim/view-svg?view_id=v1", headers={"accept-encoding": "gzip"})
    assert r2.headers["x-cache"] == "HIT" and r2.headers["content-encoding"] == "gzip"
    assert "<svg" in r2.text


def test_route_rejects_bad_id_and_missing_view(client):
    assert client.get("/api/bim/view-svg?view_id=../x").status_code == 400
    assert client.get("/api/bim/view-svg?view_id=nope").status_code == 404
