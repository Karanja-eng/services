import unittest

try:
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    HAVE = True
except Exception:  # fastapi/httpx not installed
    HAVE = False


@unittest.skipUnless(HAVE, "fastapi + httpx not installed")
class RouteTests(unittest.TestCase):
    def setUp(self):
        from bim.routes_cut_section import build_router
        model = {"p1": [dict(id="w1", type="wall", start_mm=[3000, 2000], end_mm=[8000, 2000],
                             thickness_mm=200, z_bottom_mm=0, z_top_mm=3000)]}

        async def load(pid):
            return model[pid]  # KeyError -> 404

        app = FastAPI()
        app.include_router(build_router(load))
        self.client = TestClient(app)

    def body(self, **kw):
        b = {"project_id": "p1", "section_id": "s1", "cut_plane": {"axis": "x", "offset_mm": 5000}}
        b.update(kw)
        return b

    def test_wall_intersecting_x5000_returns_cut_polygon(self):
        r = self.client.post("/api/bim/cut-section", json=self.body())
        self.assertEqual(r.status_code, 200)
        data = r.json()
        self.assertIn("cut_entities", data)
        self.assertIn("elevation_entities", data)
        self.assertEqual(data["cut_entities"][0]["type"], "LWPOLYLINE")

    def test_unknown_project_404_bad_axis_422(self):
        self.assertEqual(self.client.post("/api/bim/cut-section", json=self.body(project_id="nope")).status_code, 404)
        bad = self.body(cut_plane={"axis": "z", "offset_mm": 1})
        self.assertEqual(self.client.post("/api/bim/cut-section", json=bad).status_code, 422)


if __name__ == "__main__":
    unittest.main()
