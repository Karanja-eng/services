import unittest
from bim.section_cutter import cut_section, CONCRETE_HATCH, INSULATION_HATCH

PLANE_X = {"axis": "x", "offset_mm": 5000}


def wall(**kw):
    base = dict(id="w1", type="wall", start_mm=[3000, 2000], end_mm=[8000, 2000],
                thickness_mm=200, z_bottom_mm=0, z_top_mm=3000, wall_type="brick")
    base.update(kw)
    return base


def kinds(res, key="cut_entities"):
    return [e["type"] for e in res[key]]


class CutTests(unittest.TestCase):
    def test_wall_intersecting_x5000_returns_cut_polygon(self):
        res = cut_section([wall()], PLANE_X, "s1")
        polys = [e for e in res["cut_entities"] if e["type"] == "LWPOLYLINE"]
        self.assertEqual(len(polys), 1)
        p = polys[0]
        self.assertTrue(p["closed"])
        self.assertEqual(p["layer"], "SECTION_CUT_s1")
        self.assertEqual(p["lineweight"], 50)
        # axis x, direction +1 => u = -y ; wall y = 1900..2100 -> u = -2100..-1900
        us = sorted({v[0] for v in p["vertices"]})
        vs = sorted({v[1] for v in p["vertices"]})
        self.assertEqual(us, [-2100.0, -1900.0])
        self.assertEqual(vs, [0.0, 3000.0])
        self.assertEqual(res["elevation_entities"], [])  # perpendicular wall: nothing extra beyond

    def test_axis_y_maps_u_to_plus_x(self):
        res = cut_section([wall(start_mm=[2000, 3000], end_mm=[2000, 8000])],
                          {"axis": "y", "offset_mm": 5000}, "s")
        us = sorted({v[0] for v in res["cut_entities"][0]["vertices"]})
        self.assertEqual(us, [1900.0, 2100.0])

    def test_direction_flip_mirrors_u_and_swaps_beyond_side(self):
        a = cut_section([wall()], {**PLANE_X, "direction": 1}, "s")
        b = cut_section([wall()], {**PLANE_X, "direction": -1}, "s")
        ua = sorted({v[0] for v in a["cut_entities"][0]["vertices"]})
        ub = sorted({v[0] for v in b["cut_entities"][0]["vertices"]})
        self.assertEqual(ub, [-x for x in reversed(ua)])
        east = wall(id="e", start_mm=[7000, 0], end_mm=[7000, 4000])
        west = wall(id="w", start_mm=[1000, 0], end_mm=[1000, 4000])
        r1 = cut_section([east, west], {**PLANE_X, "direction": 1}, "s")
        r2 = cut_section([east, west], {**PLANE_X, "direction": -1}, "s")
        self.assertEqual({e["source_id"] for e in r1["elevation_entities"]}, {"e"})
        self.assertEqual({e["source_id"] for e in r2["elevation_entities"]}, {"w"})

    def test_beyond_entity_projected_as_elevation_rect(self):
        far = wall(id="far", start_mm=[7000, 0], end_mm=[7000, 4000])
        res = cut_section([far], PLANE_X, "s")
        self.assertEqual(res["cut_entities"], [])
        self.assertEqual(len(res["elevation_entities"]), 1)
        e = res["elevation_entities"][0]
        self.assertEqual(e["lineweight"], 18)
        us = sorted({v[0] for v in e["vertices"]})
        self.assertEqual(us, [-4000.0, 0.0])

    def test_entity_behind_plane_is_dropped(self):
        res = cut_section([wall(start_mm=[1000, 0], end_mm=[1000, 4000])], PLANE_X, "s")
        self.assertEqual(res["cut_entities"], [])
        self.assertEqual(res["elevation_entities"], [])

    def test_partly_beyond_wall_shows_only_uncovered_part(self):
        # wall along x from 3000..8000 cut at 5000, but ALSO a long wall along y
        # starting at the plane: part cut, rest beyond
        w = wall(id="L", start_mm=[5000, 0], end_mm=[9000, 0], thickness_mm=200)
        res = cut_section([w], PLANE_X, "s")
        # footprint x 5000..9000, plane at 5000 -> face on plane, body beyond => cut (200 thick)
        self.assertEqual(len([e for e in res["cut_entities"] if e["type"] == "LWPOLYLINE"]), 1)

    def test_insulated_wall_gets_insulation_hatch(self):
        res = cut_section([wall(wall_type="cavity_insulated")], PLANE_X, "s")
        hatches = [e for e in res["cut_entities"] if e["type"] == "HATCH"]
        self.assertEqual([h["pattern_name"] for h in hatches], [INSULATION_HATCH])
        self.assertEqual(cut_section([wall()], PLANE_X, "s")["cut_entities"][0]["type"], "LWPOLYLINE")
        self.assertNotIn("HATCH", kinds(cut_section([wall()], PLANE_X, "s")))

    def test_column_solid_fill_colour_1(self):
        col = dict(id="c1", type="column", center_mm=[5000, 1000], width_mm=300, depth_mm=300,
                   z_bottom_mm=0, z_top_mm=3000)
        res = cut_section([col], PLANE_X, "s")
        h = [e for e in res["cut_entities"] if e["type"] == "HATCH"][0]
        self.assertTrue(h["solid_fill"])
        self.assertEqual(h["pattern_name"], "SOLID")
        self.assertEqual(h["color"], 1)

    def test_concrete_slab_gets_ansi31_hatch(self):
        slab = dict(id="sl", type="slab", footprint_mm=[[0, 0], [10000, 0], [10000, 8000], [0, 8000]],
                    z_top_mm=3000, thickness_mm=200, material="concrete")
        res = cut_section([slab], PLANE_X, "s")
        h = [e for e in res["cut_entities"] if e["type"] == "HATCH"]
        self.assertEqual(len(h), 1)
        self.assertEqual(h[0]["pattern_name"], CONCRETE_HATCH)
        self.assertEqual(CONCRETE_HATCH, "ANSI31")
        self.assertFalse(h[0]["solid_fill"])
        vs = sorted({v[1] for v in h[0]["paths"][0]})
        self.assertEqual(vs, [2800.0, 3000.0])

    def test_non_concrete_slab_is_not_concrete_hatched(self):
        slab = dict(id="sl", type="slab", footprint_mm=[[0, 0], [10000, 0], [10000, 8000], [0, 8000]],
                    z_top_mm=3000, thickness_mm=200, material="timber")
        self.assertNotIn("HATCH", kinds(cut_section([slab], PLANE_X, "s")))

    def test_u_shaped_slab_cut_through_both_legs_gives_two_polygons(self):
        u = [[0, 0], [9000, 0], [9000, 6000], [6000, 6000], [6000, 2000], [3000, 2000], [3000, 6000], [0, 6000]]
        # plane y=4000 crosses both legs (x 0..3000 and 6000..9000)
        slab = dict(id="u", type="slab", footprint_mm=u, z_top_mm=3000, thickness_mm=200)
        res = cut_section([slab], {"axis": "y", "offset_mm": 4000}, "s")
        polys = [e for e in res["cut_entities"] if e["type"] == "LWPOLYLINE"]
        self.assertEqual(len(polys), 2)

    def test_beam_with_rebar_gets_circles(self):
        beam = dict(id="b1", type="beam", start_mm=[5000, 0], end_mm=[5000, 6000], width_mm=300,
                    z_top_mm=3000, depth_mm=500,
                    rebar={"bottom_count": 3, "top_count": 2, "dia_mm": 20, "cover_mm": 30})
        # plane y=3000 crosses a beam running along y? beam axis is y => plane normal is y => perpendicular
        res = cut_section([beam], {"axis": "y", "offset_mm": 3000}, "s")
        circles = [e for e in res["cut_entities"] if e["type"] == "CIRCLE"]
        self.assertEqual(len(circles), 5)
        self.assertTrue(all(abs(c["radius"] - 10) < 1e-9 for c in circles))

    def test_beam_without_rebar_has_no_circles_and_oblique_beam_warns(self):
        beam = dict(id="b1", type="beam", start_mm=[5000, 0], end_mm=[5000, 6000], width_mm=300,
                    z_top_mm=3000, depth_mm=500)
        self.assertNotIn("CIRCLE", kinds(cut_section([beam], {"axis": "y", "offset_mm": 3000}, "s")))
        beam["rebar"] = {"bottom_count": 3, "dia_mm": 20, "cover_mm": 30}
        # plane x=5000 runs ALONG this beam -> not a cross-section
        res = cut_section([beam], {"axis": "x", "offset_mm": 5000}, "s")
        self.assertNotIn("CIRCLE", kinds(res))
        self.assertTrue(any("oblique" in w for w in res["warnings"]))

    def test_unusable_entities_are_reported_not_dropped(self):
        bad = [dict(id="a", type="door"), dict(id="b", type="wall"),
               dict(id="c", type="wall", start_mm=[0, 0], end_mm=[1, 1], thickness_mm=100)]
        res = cut_section(bad, PLANE_X, "s")
        reasons = {s["id"]: s["reason"] for s in res["skipped"]}
        self.assertIn("unsupported", reasons["a"])
        self.assertIn("footprint", reasons["b"])
        self.assertIn("z range", reasons["c"])

    def test_extent_clips_cut_and_beyond(self):
        w = wall(id="w", start_mm=[5000, 0], end_mm=[5000, 10000])  # runs along the plane
        res = cut_section([w], {**PLANE_X, "extent_mm": [2000, 4000]}, "s")
        us = sorted({v[0] for v in res["cut_entities"][0]["vertices"]})
        self.assertEqual(us, [-4000.0, -2000.0])

    def test_bounds_and_validation(self):
        res = cut_section([wall()], PLANE_X, "s")
        self.assertEqual(res["bounds"], {"min_u": -2100.0, "min_v": 0.0, "max_u": -1900.0, "max_v": 3000.0})
        self.assertIsNone(cut_section([], PLANE_X, "s")["bounds"])
        with self.assertRaises(ValueError):
            cut_section([], {"axis": "z", "offset_mm": 0}, "s")
        with self.assertRaises(ValueError):
            cut_section([], {**PLANE_X, "direction": 0}, "s")


if __name__ == "__main__":
    unittest.main()
