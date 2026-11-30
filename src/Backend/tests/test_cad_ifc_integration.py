"""
Phase 11 API Integration Tests for CAD Generator, Rasterizer, and Multi-Solver Orchestrator.
Uses FastAPI TestClient against cad_ifc.router without requiring IfcOpenShell.
"""
import os
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

os.environ.setdefault("FUNDI_ARTIFACT_DIR", tempfile.mkdtemp(prefix="fundi_test_art_"))

from fastapi import FastAPI
from fastapi.testclient import TestClient
import ezdxf

from cad_ifc.router import router as cad_ifc_router

app = FastAPI()
app.include_router(cad_ifc_router, prefix="/api/cad-ifc")
client = TestClient(app)


class TestCadIfcIntegrationAPI(unittest.TestCase):
    def test_1_templates_catalogue_and_generate(self):
        r = client.get("/api/cad-ifc/templates")
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertGreaterEqual(data["count"], 19)
        self.assertIn("beam", data["supported"])
        self.assertIn("slab_plan", data["supported"])
        self.assertIn("stair_detail_dxf", data["supported"])

        g = client.post("/api/cad-ifc/templates/generate", json={
            "member_type": "beam",
            "element_id": "test-beam-1",
            "parameters": {"span_clear_mm": 6500.0, "width_mm": 300.0, "depth_mm": 550.0},
        })
        self.assertEqual(g.status_code, 200)
        body = g.json()
        self.assertTrue(body["success"])
        self.assertEqual(body["params_used"]["span_clear_mm"], 6500.0)
        self.assertGreater(body["entity_count"], 5)
        self.assertGreater(body["xdata_count"], 0)

    def test_2_phase12_draw_and_render_png_svg(self):
        r = client.post("/api/cad-ifc/draw", json={
            "project_id": "proj-api",
            "element_id": "col-c1",
            "element_type": "column",
            "design_revision": 2,
            "drawing_revision": 1,
            "parameters": {"width_mm": 400.0, "depth_mm": 400.0, "height_mm": 3500.0},
            "preview_format": "png",
            "sheet_size": "A3",
            "include_dxf_base64": True,
        })
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertTrue(body["success"])
        self.assertIsNotNone(body["dxf_base64"])
        self.assertTrue(body["preview_api_url"].endswith(".png"))

        # Verify downloadable DXF & PNG via /api/cad-ifc/file/...
        dwg_id = body["drawing_id"]
        f_dxf = client.get(f"/api/cad-ifc/file/{dwg_id}.dxf")
        self.assertEqual(f_dxf.status_code, 200)
        f_png = client.get(f"/api/cad-ifc/file/{dwg_id}.png")
        self.assertEqual(f_png.status_code, 200)
        self.assertTrue(f_png.content.startswith(b"\x89PNG\r\n\x1a\n"))

        # Verify POST /render SVG
        rend = client.post("/api/cad-ifc/render", json={"drawing_id": dwg_id, "format": "svg"})
        self.assertEqual(rend.status_code, 200)
        self.assertIn(b"<svg", rend.content)

    def test_3_analysis_capabilities_and_orchestrate(self):
        cap = client.get("/api/cad-ifc/analysis/capabilities")
        self.assertEqual(cap.status_code, 200)
        solvers = cap.json()["solvers"]
        self.assertIn("anastruct", solvers)
        self.assertIn("pynite", solvers)
        self.assertIn("opensees", solvers)

        # 2D beam via orchestrator
        res = client.post("/api/cad-ifc/analysis/orchestrate", json={
            "model_id": "api-beam-2d",
            "nodes": [{"id": "N1", "x": 0, "y": 0}, {"id": "N2", "x": 6, "y": 0}],
            "members": [{"id": "B1", "start_node_id": "N1", "end_node_id": "N2", "E": 30e9, "A": 0.1, "Iy": 1e-3, "Iz": 1e-3}],
            "supports": [{"node_id": "N1", "dx": True, "dy": True}, {"node_id": "N2", "dy": True}],
            "distributed_loads": [{"member_id": "B1", "direction": "Fy", "w1": -10000}],
        })
        self.assertEqual(res.status_code, 200)
        out = res.json()
        self.assertEqual(out["solver_key"], "anastruct")
        self.assertAlmostEqual(out["cases"][0]["reactions"]["N1"]["fy"], 30000.0, delta=50.0)

        # Unsupported unstable model -> 422
        bad = client.post("/api/cad-ifc/analysis/orchestrate", json={
            "model_id": "bad-unstable",
            "nodes": [{"id": "N1", "x": 0, "y": 0}, {"id": "N2", "x": 6, "y": 0}],
            "members": [{"id": "B1", "start_node_id": "N1", "end_node_id": "N2", "E": 30e9, "A": 0.1, "Iy": 1e-3, "Iz": 1e-3}],
            "supports": [],
        })
        self.assertEqual(bad.status_code, 422)


if __name__ == "__main__":
    unittest.main()
