"""Engineering-logic tests.  Run: python3 -m pytest -q test_slab.py"""
import copy, json, pytest
from slab_model import *

INV = "inventory_S.json"

@pytest.fixture
def inv():
    return load_inventory(INV)

def errs(fs): return [f for f in fs if f.level == "ERROR"]

def test_reference_inventory_has_no_errors(inv):
    bars, zones, _ = inv
    assert errs(run_all(Params(), bars, zones)) == []

def test_grid_positions_follow_bays():
    P = Params(); assert P.grid_x[7] == 21700 and P.grid_x[4] == 10850
    P2 = Params(bays=(4000, 4000, 3000, 3000, 4000, 4000)); assert P2.grid_x[7] == 22000

def test_dimension_chain_flags_wrong_overall():
    assert any(f.code == "DIM-22000" for f in check_dimension_chain(Params(edge_overhang=100)))

def test_cover_violation_detected(inv):
    bars, _, _ = inv
    b = next(b for b in bars if b.kind == "B" and b.axis == "NS")
    b.a1 = Params().wing_depth - 5            # 5 mm from slab edge
    assert any(f.code == "COVER" for f in check_cover(Params(), [b]))

def test_larger_cover_input_propagates(inv):
    bars, _, _ = inv
    assert any(f.code == "COVER" for f in check_cover(Params(cover=60), bars))

def test_bar_through_opening_detected():
    P = Params(); x0, x1, u0, u1 = P.opening()
    assert any(f.code == "CLASH-OPENING" for f in check_openings(P, [Bar("B", "EW", (u0 + u1) / 2, x0 - 500, x1 + 500)]))

def test_bar_through_stair_detected():
    P = Params(); x0, x1, u0, u1 = P.stair()
    assert any(f.code == "CLASH-STAIR" for f in check_openings(P, [Bar("B", "NS", (x0 + x1) / 2, u0 - 200, u1 + 200)]))

def test_bar_outside_slab_detected():
    P = Params()
    assert any(f.code == "COVER-OUT" for f in check_cover(P, [Bar("B", "EW", 8700, 8500, 8800)]))   # between recess and projection edge, outside

def test_touching_parallel_bars_detected():
    P = Params()
    a, b = Bar("B", "EW", 1000, 0, 3000), Bar("B", "EW", 1005, 500, 2500)
    assert any(f.code == "BAR-OVERLAP" for f in check_parallel_overlap(P, [a, b]))

def test_zone_count_rule_and_mismatch():
    P = Params()
    assert check_zone_counts(P, [Zone("NS", 0, 200, 4200, 200, 21)]) == []
    assert any(f.level == "WARN" for f in check_zone_counts(P, [Zone("NS", 0, 200, 4200, 200, 25)]))

def test_slab_too_thin_for_two_layers():
    P = Params(slab_t=60, cover=25)
    assert any(f.code == "SLAB-DEPTH" and f.level == "ERROR" for f in check_cranks_and_hooks(P, []))

def test_crank_jog_smaller_than_bar_flagged():
    P = Params(); b = Bar("CR", "EW", 0, pts=[(0, 100), (500, 100), (700, 105), (2000, 105)])
    assert any(f.code == "CRANK-JOG" and f.level == "ERROR" for f in check_cranks_and_hooks(P, [b]))

def test_text_collision_detected():
    assert check_text_collisions([("a", 0, 0, 10, 10), ("b", 5, 5, 15, 15)])
    assert not check_text_collisions([("a", 0, 0, 10, 10), ("b", 20, 20, 30, 30)])

def test_reference_has_each_symbol_class(inv):
    bars, zones, tags = inv
    kinds = {b.kind for b in bars}
    assert {"B", "U", "CR"} <= kinds and "T" not in kinds and zones and tags   # no separate hollow loops remain


def test_u_bar_is_one_continuous_polyline_with_span(inv):
    bars, _, _ = inv
    us = [b for b in bars if b.kind == "U"]
    assert us and all(len(b.pts) >= 4 for b in us)
    # at least one U bar has a U turn at ONE end only and a long run carrying on (span >> return leg)
    one_end = [b for b in us if len(b.pts) == 4]
    assert one_end
    for b in one_end:
        assert developed_length(b) > 2 * Params().u_return - 1


def test_every_u_bar_hairpin_legs_do_not_touch(inv):
    bars, _, _ = inv
    assert all(hairpin_width(b) >= max(Params().bar_dia.values()) for b in bars if b.kind == "U")


def test_stock_length_exceeded_is_flagged():
    P = Params()
    long_bar = Bar("B", "EW", 1000, 0, 13000)
    assert any(f.code == "STOCK-LENGTH" and f.level == "ERROR" for f in check_stock_length(P, [long_bar]))
    assert not any(f.level == "ERROR" for f in check_stock_length(Params(stock_length=14000), [long_bar]))


def test_u_bar_length_includes_the_bent_legs():
    P = Params()
    b = Bar("U", "EW", 0, pts=[[1200, 100], [0, 100], [0, 0], [10000, 0]])
    assert developed_length(b) == 1200 + 100 + 10000
    assert any(f.code == "STOCK-LENGTH" and f.level == "ERROR" for f in check_stock_length(Params(stock_length=11000), [b]))


def test_touching_hairpin_legs_flagged():
    P = Params(); b = Bar("U", "EW", 0, pts=[[1200, 5], [0, 5], [0, 0], [5000, 0]])
    assert any(f.code == "HAIRPIN-WIDTH" for f in check_cranks_and_hooks(P, [b]))


def test_short_lap_warned_and_longer_lap_passes():
    P = Params(lap_length=450)
    a, b = Bar("B", "EW", 1000, 0, 5000), Bar("B", "EW", 1080, 4800, 9000)
    assert any(f.code == "LAP" and f.level == "WARN" for f in check_laps(P, [a, b]))
    b2 = Bar("B", "EW", 1080, 4500, 9000)
    assert any(f.code == "LAP" and f.level == "INFO" for f in check_laps(P, [a, b2]))

def test_dxf_roundtrip_and_layers(tmp_path):
    import subprocess, sys, ezdxf
    out = tmp_path / "t.dxf"
    r = subprocess.run([sys.executable, "slab_plan_dxf.py", "--out", str(out)], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout[-400:]
    doc = ezdxf.readfile(out)
    names = {l.dxf.name for l in doc.layers}
    need = {"GRID", "SLAB-OUTLINE", "BEAM", "COLUMN", "OPENING", "STAIR", "REINF-BOTTOM", "REINF-TOP-U",
            "REINF-CRANK", "REINF-DOT", "ZONE", "TAG-LINE", "TAG-TEXT", "DIM", "DIM-TEXT", "TITLE"}
    assert need <= names
    msp = doc.modelspace()
    # reinforcement group is drawn last
    last = list(msp)[-1].dxf.layer
    assert last in {"TAG-LINE", "TAG-TEXT", "REINF-BOTTOM", "REINF-TOP-U", "REINF-CRANK", "REINF-DOT", "ZONE", "ZONE-TEXT"}
    # ONE lineweight for every line, and nothing sits on layer 0
    lw = {e.dxf.lineweight for e in msp if e.dxftype() in ("LINE", "LWPOLYLINE")}
    assert lw == {18}
    assert all(e.dxf.const_width == 0 for e in msp if e.dxftype() == "LWPOLYLINE")
    assert not any(e.dxf.layer == "0" for e in msp)
    # different components have different colours
    cols = {n: doc.layers.get(n).dxf.color for n in ("REINF-BOTTOM", "REINF-TOP-U", "REINF-CRANK", "BEAM", "GRID", "ZONE", "DIM")}
    assert len(set(cols.values())) == len(cols)
    # each reinforcement type is only on its own layer
    for e in msp:
        if e.dxf.layer == "REINF-TOP-U":
            assert e.dxftype() == "LWPOLYLINE"
