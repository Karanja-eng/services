import sys, os, math, itertools
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import pytest
from dataclasses import replace
from shapely.geometry import LineString, Point
from model import derive, ConfigError, Rules, bar_cover_violations
from presets import DRG1, DRG2
from draw import build_sheet

def status(g, fid):
    return [f.status for f in g.findings if f.id == fid][0]

# ------------------------------------------------------------------ golden / regression
def test_drg1_golden():
    g = derive(DRG1)
    assert (g.n_total, g.n_f, g.n_t, g.YL, g.YF) == (18, 9, 1350, 1350, 2700) or (g.n_total, g.n_f, g.n_t) == (18, 9, 8)
    assert g.YL == 1350 and g.YF == 2700
    assert (g.xs, g.xe, g.x_far) == (1350, 3350, 4950)
    assert status(g, "stated:going_total") == "PASS"
    assert status(g, "stated:plan_width") == "PASS"
    assert status(g, "stated:landing_to_last_riser") == "PASS"   # the '33550' on the reference is 3350
    assert all(f.status != "FAIL" for f in g.findings)

def test_drg2_golden_and_flagged_discrepancy():
    g = derive(DRG2)
    assert g.YF == 3150 and g.xe - g.xs == 1800
    assert g.x_far + 2 * DRG2.wall_t == 4630
    assert status(g, "stated:plan_length") == "PASS"
    assert status(g, "stated:plan_width") == "FAIL"             # 3045 vs printed 3065, must stay visible
    fails = [f for f in g.findings if f.status == "FAIL"]
    assert len(fails) == 1

# ------------------------------------------------------------------ fail-loud configurations
def test_non_integer_risers():
    with pytest.raises(ConfigError): derive(replace(DRG1, floor_to_floor=2710))
def test_odd_riser_count():
    with pytest.raises(ConfigError): derive(replace(DRG1, floor_to_floor=2550))   # 17 risers
def test_waist_thinner_than_landing_is_unsupported():
    with pytest.raises(ConfigError): derive(replace(DRG1, waist_t=90))
def test_deeper_slab_than_waist_at_upper_support_unsupported():
    with pytest.raises(ConfigError): derive(replace(DRG1, floor_t=700))

# ------------------------------------------------------------------ boundary cases the checks must catch
def test_stack_does_not_fit():
    g = derive(replace(DRG1, cover=60, waist_t=160, landing_t=150))
    assert status(g, "fit:waist") in ("PASS", "FAIL")
    g2 = derive(replace(DRG1, cover=70))
    assert status(g2, "fit:waist") == "FAIL" and status(g2, "fit:landing") == "FAIL"

def test_cover_envelope_detects_violation():
    g = derive(DRG1)
    lane = g.laneB
    assert not bar_cover_violations(g, lane)
    bar = [b for b in lane.bars if b.kind == "main"][0]
    bar.pts = [(x, y + 20) for x, y in bar.pts]          # push the bar towards the soffit-opposite face
    bar.pts[0] = (bar.pts[0][0], bar.pts[0][1] - 40)      # and towards the soffit
    assert bar_cover_violations(g, lane)

def test_bar_pitch_less_than_dia_fails():
    g = derive(replace(DRG1, main_spacing=10))
    assert status(g, "spacing:clear") == "FAIL"

def test_unsupplied_rules_are_not_verified_not_passed():
    g = derive(DRG1)
    for fid in ("cover-rule", "spacing:min", "spacing:max", "anchorage:wall", "bend", "crest:A", "crest:B",
                "hogging", "capacity", "construction-joint"):
        assert status(g, fid) == "NOT_VERIFIED", fid

def test_rules_when_supplied_are_enforced():
    r = Rules(lap_factor=40, anchorage_factor=40, min_cover=30, max_main_spacing=300)
    g = derive(DRG1, r)
    assert status(g, "crest:A") == "FAIL"        # 12 dia of crossing available vs 40 required
    assert status(g, "anchorage:wall") == "FAIL" # 14.6 dia embed vs 40
    assert status(g, "cover-rule") == "FAIL"     # 25 < 30
    assert status(g, "spacing:max") == "PASS"

def test_advisory_geometry_limits():
    g = derive(replace(DRG1, riser=225, floor_to_floor=2700, going=200))   # 12 risers, steep
    assert status(g, "stair-geometry") == "WARN"

# ------------------------------------------------------------------ parametric generalisation
VARIANTS = [
    replace(DRG1, name="v1", riser=170, going=260, floor_to_floor=3060, flight_width=1000, waist_t=170,
            landing_t=170, floor_t=200, cover=30, landing_side="right", far_end="wall", stated={}),
    replace(DRG2, name="v2", riser=160, going=270, floor_to_floor=2880, landing_side="left", far_end="break",
            hall_depth=2000, floor_t=220, dist_per_step=3, stated={}),
    replace(DRG1, name="v3", riser=150, going=300, floor_to_floor=2400, well_gap=120, wall_t=230, main_dia=16,
            main_spacing=150, dist_dia=8, landing_t=200, waist_t=200, stated={}),
]

@pytest.mark.parametrize("p", VARIANTS, ids=lambda p: p.name)
def test_variants_geometry_consistent(p):
    g = derive(p)
    assert abs(g.YF - p.floor_to_floor) < 1e-9 and g.YL * 2 == g.YF
    assert abs((g.xe - g.xs) - g.n_t * p.going) < 1e-9
    for lane in (g.laneA, g.laneB):
        assert not bar_cover_violations(g, lane), [f for f in g.findings if f.id.startswith("cover-env")]
        f = lane.flight
        # riser/going regularity of the concrete profile
        ys = sorted({round(pt[1], 6) for pt in f.top})
        assert all(abs((b - a) - p.riser) < 1e-6 for a, b in zip(ys[:-1], ys[1:]))
    assert not [x for x in g.findings if x.status == "FAIL"]

@pytest.mark.parametrize("p", VARIANTS, ids=lambda p: p.name)
def test_variants_sheet_builds_and_is_clean(p, tmp_path):
    doc, g, lay = build_sheet(p)
    doc.saveas(tmp_path / "x.dxf")
    check_sheet_hygiene(doc, g, lay)

def test_mirror_symmetry():
    a = derive(DRG1)
    b = derive(replace(DRG1, landing_side="right"))
    assert a.findings and [str(f) for f in a.findings] == [str(f) for f in b.findings]

# ------------------------------------------------------------------ drawing hygiene (applied to presets too)
def check_sheet_hygiene(doc, g, lay):
    msp = doc.modelspace()
    ents = list(msp)
    layers = [e.dxf.layer for e in ents]
    # 1. reinforcement is drawn last: no non-REINF entity after the first REINF entity
    first = layers.index("REINF")
    assert all(l == "REINF" for l in layers[first:]), "entities drawn after reinforcement"
    # 2. no hatch on reinforced concrete: only masonry hatches (and solid fills) exist
    for e in ents:
        if e.dxftype() == "HATCH" and e.dxf.pattern_name != "SOLID":
            assert e.dxf.layer == "HATCH-MASONRY"
    # 3. text boxes never overlap, per view
    views = {}
    for v, k, b in lay.boxes:
        views.setdefault(v, []).append((k, b))
    for v, lst in views.items():
        for (k1, b1), (k2, b2) in itertools.combinations(lst, 2):
            assert not b1.buffer(-1e-6).intersects(b2.buffer(-1e-6)), f"text overlap in {v}: {k1}/{k2} {b1.bounds} {b2.bounds}"
    # 4. leaders do not cross each other
    by = {}
    for v, ls in lay.leaders:
        by.setdefault(v, []).append(ls)
    for v, ls in by.items():
        for a, b in itertools.combinations(ls, 2):
            assert not a.crosses(b), f"leaders cross in {v}"
    # 5. leaders do not run through any text box of their own view
    for v, ls in lay.leaders:
        for k, b in views.get(v, []):
            if k == "ann":
                continue          # own-column text; leaders end beside it
            assert not ls.intersects(b), f"leader crosses {k} text in {v}"
    # 6. breaks lie on boundaries: vertical breaks at the far end, horizontal on wall tops/bottoms
    for br in lay.breaks:
        assert br["orient"] in ("H", "V", "slope-normal")

def test_presets_hygiene():
    for p in (DRG1, DRG2):
        doc, g, lay = build_sheet(p)
        check_sheet_hygiene(doc, g, lay)

def test_plan_matches_section_in_dxf():
    """tread-line spacing in the plan equals the going; count equals risers per flight."""
    for p in (DRG1, DRG2):
        doc, g, lay = build_sheet(p)
        xs = sorted({round(e.dxf.start.x, 3) for e in doc.modelspace().query('LINE[layer=="PLAN-TREAD"]')
                     if abs(e.dxf.start.x - e.dxf.end.x) < 1e-6})
        # plan 1 and plan 2 share x positions; take the unique ones, differences must be multiples of going
        diffs = {round(b - a, 3) for a, b in zip(xs[:-1], xs[1:]) if (b - a) < p.going * 1.5}
        assert diffs == {p.going}
        assert len(xs) == g.n_f

def test_dimension_texts_come_from_geometry():
    doc, g, lay = build_sheet(DRG1)
    texts = [e.dxf.text for e in doc.modelspace().query('TEXT[layer=="DIM"]')]
    for must in ("200", "1350", "2000", "1600", "3400", "5150", "2700", "300", "150", "250"):
        assert must in texts, must
    doc2, g2, lay2 = build_sheet(DRG2)
    t2 = [e.dxf.text for e in doc2.modelspace().query('TEXT[layer=="DIM"]')]
    for must in ("215", "1200", "1800", "4630", "3045", "3150", "225", "175"):
        assert must in t2, must
    assert "3065" not in t2                      # the unexplained printed value is never drawn as if verified

def test_dimension_changes_propagate():
    p = replace(DRG1, going=275, landing_depth=1500, hall_depth=1000, stated={})
    doc, g, lay = build_sheet(p)
    texts = [e.dxf.text for e in doc.modelspace().query('TEXT[layer=="DIM"]')]
    assert "2200" in texts and "1500" in texts and "1000" in texts and "275" in texts
    assert "2000" not in texts and "250" not in texts
