"""Engineering / geometric checks.  Passing DXF export alone proves nothing, so
these tests assert geometry, consistency between views and schedule, and that
invalid or unsupported configurations are rejected."""
import copy
import math
import os
import sys

import ezdxf
import pytest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from factory import make, KINDS
from kernel.core import fillet_polyline, sph_radius, Drafter
from kernel.rules import (ValidationError, bar_mass_per_m, anchorage_length, bend_centre_radius,
                          min_clear_spacing)
from units.box import RCBox, Pipe, Opening, Partition, Port, BoxReinf, BarSpec
from units.digester import FixedDomeDigester, RingBeam, Unsupported
from units.others import LeachTrench, FloatingDrumDigester, TubularBagDigester
from units.presets import reference_2306_304, septic_tank_two_chamber, anaerobic_baffled_reactor
from units.sizing import soakpit_sizing, septic_sizing, leach_trench_length, digester_volume
from units.soakpit import SoakPit, SlabReinf

OUT = os.path.join(os.path.dirname(__file__), "..", "out", "_test")
os.makedirs(OUT, exist_ok=True)


def codes(unit):
    return {i.code for i in unit.validate() if i.level == "ERROR"}


def saved(unit, name):
    d = unit.build()
    path = os.path.join(OUT, name + ".dxf")
    d.save(path)
    return d, ezdxf.readfile(path)


# ---------------------------------------------------------------- kernel maths
def test_fillet_length_90_bend():
    pts = [(0, 0), (0, 500), (300, 500)]
    r = 30.0
    verts, L = fillet_polyline(pts, r)
    assert L == pytest.approx((500 - r) + math.pi * r / 2 + (300 - r))


def test_fillet_rejects_short_leg():
    with pytest.raises(ValueError):
        fillet_polyline([(0, 0), (0, 10), (300, 10)], 30.0)


def test_bar_mass():
    assert bar_mass_per_m(12) == pytest.approx(0.888, abs=0.002)
    assert bar_mass_per_m(10) == pytest.approx(0.617, abs=0.002)


def test_sphere_radius_and_segment():
    assert sph_radius(1200, 600) == pytest.approx(1500)
    # hemisphere: rise = half chord -> radius = half chord
    assert sph_radius(1000, 1000) == pytest.approx(1000)


def test_anchorage_scales_with_diameter_and_strength():
    a12 = anchorage_length(12, 30)
    assert anchorage_length(24, 30) == pytest.approx(2 * a12)
    assert anchorage_length(12, 40) < a12


def test_sizing_requires_rate():
    with pytest.raises(ValueError):
        soakpit_sizing(1000, 0, depth_m=3)
    s = soakpit_sizing(1000, 50, depth_m=2.0)
    assert s["area_m2"] == pytest.approx(20.0)
    assert math.pi * s["dia_m"] * s["depth_m"] == pytest.approx(20.0)
    assert leach_trench_length(1000, 50, 0.6) == pytest.approx(1000 / (50 * 0.6))


# ----------------------------------------------------------- reference chamber
def test_reference_levels_and_dims():
    ch = reference_2306_304(False)
    G = ch.g()
    assert G["y_f"] == -1850                       # V50990 - V52840
    assert ch.lvl(G["y_bt"]) == 50950              # floor - 40 granolithic
    assert ch.lvl(G["y_bb"]) == 50625              # - 325 base
    assert ch.lvl(G["y_blb"]) == 50550             # - 75 blinding
    assert G["xo1"] == 2000
    d, doc = saved(ch, "ref")
    msp = doc.modelspace()
    # every dimension text must equal the geometry it measures
    labels = {t.dxf.text for t in msp.query("TEXT[layer=='DIM']")}
    for must in ("200", "1600", "600", "2290", "325", "1650"):
        assert must in labels, must


def test_reference_unreinforced_hatch_rules():
    ch = reference_2306_304(False)
    d, doc = saved(ch, "ref_u")
    layers = {}
    for h in doc.modelspace().query("HATCH"):
        layers.setdefault(h.dxf.layer, 0)
        layers[h.dxf.layer] += 1
    assert layers.get("HATCH-RC", 0) >= 3
    assert layers.get("HATCH-BLIND", 0) == 1
    assert layers.get("HATCH-SCREED", 0) == 1


def test_reinforced_has_no_rc_hatch():
    ch = reference_2306_304(True)
    d, doc = saved(ch, "ref_r")
    n = sum(1 for h in doc.modelspace().query("HATCH") if h.dxf.layer == "HATCH-RC")
    assert n == 0
    assert any(h.dxf.layer == "REINF" for h in doc.modelspace().query("HATCH"))
    assert not [i for i in d.issues if i.code == "HATCH-OVER-REINF"]


def test_bars_inside_concrete_and_clear_of_pipe_openings():
    ch = reference_2306_304(True)
    G, L, R = ch.g(), ch.layout(), ch.reinf
    c = R.cover
    # every layer centre must sit at least cover + radius inside the face
    assert L["base_bot"][0] - R.base_x.dia / 2 == pytest.approx(G["y_bb"] + c)
    assert L["roof_top"][0] + R.roof_x.dia / 2 == pytest.approx(G["y_rt"] - c)
    assert L["wall_L"]["out_h"] - R.wall_h.dia / 2 == pytest.approx(G["xo0"] + c)
    # layers inside one slab never overlap
    for key in ("base_bot", "base_top", "roof_top", "roof_bot"):
        ys = sorted(L[key])
        assert all(b - a >= 10 - 1e-9 for a, b in zip(ys[:-1], ys[1:]))
    # wall bar pieces never cross a pipe opening
    for p in ch.pipes:
        zl, zh = ch.pipe_zone(p)
        for a, b in ch.wall_pieces(p.side, L["base_bot"][2], L["roof_top"][2], c):
            assert b <= zl or a >= zh


def test_schedule_consistent_with_geometry():
    ch = reference_2306_304(True)
    ch.build()
    S = ch.sched
    assert S.total_mass() > 100
    mk = {m.shape + m.loc: m for m in S.marks}
    base_bot_x = [m for m in S.marks if m.loc == "base bottom (along X)"][0]
    assert base_bot_x.length == pytest.approx(ch.g()["Lo"] - 2 * ch.reinf.cover)
    cbar = [m for m in S.marks if m.shape.startswith("C-bar")][0]
    L = ch.layout()
    r = L["rv"]
    h = L["roof_top"][2] - L["base_bot"][2]
    expect = h - 2 * r + 2 * (L["foot"] - r) + math.pi * r
    assert cbar.length == pytest.approx(expect, abs=1.0)


def test_parametric_change_propagates():
    a = reference_2306_304(False)
    b = reference_2306_304(False)
    b.clear_len = 2200
    da, db = a.build(), b.build()
    ga, gb = a.g(), b.g()
    assert gb["xo1"] - ga["xo1"] == 600
    assert [c.x1 for c in db.components if c.name.startswith("Blinding")][0] - \
           [c.x1 for c in da.components if c.name.startswith("Blinding")][0] == 600


def test_breaks_lie_on_boundary():
    ch = reference_2306_304(False)
    d = ch.build()
    G = ch.g()
    for b in d.breaks:
        if b.element.startswith("Pipe L") and "plan" not in b.element:
            assert b.pos == -ch.pipe_out_len() and b.orientation == "vertical"
    ew = ch._ew
    earth = [b for b in d.breaks if b.element == "Earth L"][0]
    assert earth.pos == -ch.blind_proj - ew


# ------------------------------------------------------- invalid configurations
@pytest.mark.parametrize("mut,code", [
    (lambda c: setattr(c.pipes[1], "invert", 52500), "BACKFALL"),            # outlet above inlet
    (lambda c: setattr(c.pipes[0], "invert", 52800), "PIPE-HITS-ROOF"),
    (lambda c: setattr(c.pipes[0], "invert", 50900), "PIPE-BELOW-FLOOR"),
    (lambda c: setattr(c, "t_wall", -1), "DIM-NONPOS"),
    (lambda c: setattr(c, "pipes", c.pipes[:1]), "OUTLET-COUNT"),
    (lambda c: setattr(c, "openings", [Opening(2000, 450)]), "OPENING-OUT"),
    (lambda c: setattr(c.pipes[0], "y_off", 20), "PIPE-EDGE"),
    (lambda c: (setattr(c, "t_wall", 100), setattr(c, "t_base", 100), setattr(c, "t_roof", 100),
                setattr(c, "water_table_level", 52840)), "FLOTATION"),
])
def test_chamber_rejects(mut, code):
    ch = reference_2306_304(False)
    mut(ch)
    assert code in codes(ch)
    with pytest.raises(ValidationError):
        ch.build()


def test_flotation_ok_for_reference_with_high_water_table():
    ch = reference_2306_304(False)
    ch.water_table_level = 52840
    issues = ch.validate()
    f = [i for i in issues if i.code == "FLOTATION"][0]
    assert f.level == "INFO"           # reference chamber self-weight FoS > 1.1 even with water at GL


def test_free_drop_warning_not_error():
    ch = reference_2306_304(False)
    issues = ch.validate()
    assert any(i.code == "FREE-DROP" and i.level == "WARN" for i in issues)


@pytest.mark.parametrize("mut,code", [
    (lambda r: setattr(r, "cover", 20), "COVER"),
    (lambda r: setattr(r, "wall_h", BarSpec(10, 12)), "BAR-SPACING"),
    (lambda r: setattr(r, "roof_x", BarSpec(25, 200)), "CLASH"),
])
def test_reinf_rejects(mut, code):
    ch = reference_2306_304(True)
    mut(ch.reinf)
    assert code in codes(ch)


def test_thin_slab_clash_detected():
    ch = reference_2306_304(True)
    ch.t_roof = 120
    assert "CLASH" in codes(ch)


def test_foot_clash_in_short_compartment():
    ch, _ = septic_tank_two_chamber(20, reinforced=True)
    ch.partitions[0].x = ch.clear_len - 500      # partition too near right wall
    c = codes(ch)
    assert c & {"PART-POSITION", "FOOT-CLASH"}


def test_unreinforced_when_requested():
    ch, _ = septic_tank_two_chamber(20, reinforced=False)
    d, doc = saved(ch, "septic_u")
    assert not any(h.dxf.layer == "REINF" for h in doc.modelspace().query("HATCH"))
    assert d.bars == []


# ------------------------------------------------------------- septic and ABR
def test_septic_volume_and_compartments():
    ch, sz = septic_tank_two_chamber(20)
    comp = ch.compartments()
    assert len(comp) == 2
    L1 = comp[0][1] - comp[0][0]
    L2 = comp[1][1] - comp[1][0]
    assert L1 == pytest.approx(sz["len1"]) and L2 == pytest.approx(sz["len2"])
    vol = ch.liquid_volume_m3()
    assert vol == pytest.approx((L1 + L2) * ch.clear_wid * (ch.liquid_y() - ch.g()["y_f"]) / 1e9)
    assert sz["volume_m3"] >= 2.0


def test_septic_port_below_liquid_and_outlet_at_liquid():
    ch, _ = septic_tank_two_chamber(20)
    G = ch.g()
    q = G["parts"][0]["p"].ports[0]
    assert G["y_f"] < q.invert - ch.gl_level < ch.liquid_y()


def test_abr_alternating_baffles():
    ch = anaerobic_baffled_reactor(4)
    kinds = [p.kind for p in ch.partitions]
    assert kinds == ["hanging", "rising", "hanging"]
    G = ch.g()
    assert G["parts"][0]["y_hi"] == G["y_rb"]               # hangs from roof
    assert G["parts"][1]["y_lo"] == G["y_bt"]               # rises from floor
    d, doc = saved(ch, "abr")
    assert d.bars


# --------------------------------------------------------------------- soak pit
def test_soakpit_invalid():
    with pytest.raises(ValidationError):
        SoakPit(dia_int=1500, depth=3000, water_table_depth=3500).build()    # base within 1 m of water
    with pytest.raises(ValidationError):
        SoakPit(dia_int=1500, depth=3000, opening_dia=1400).build()
    with pytest.raises(ValidationError):
        SoakPit(dia_int=1500, depth=3000, pipe_drop=2900).build()
    with pytest.raises(ValidationError):
        SoakPit(dia_int=1500, depth=3000, honeycomb=True, open_frac=0.9).build()
    with pytest.raises(ValidationError):
        SoakPit(dia_int=1500, depth=3000, slab_t=80, reinf=SlabReinf()).build()


def test_soakpit_modes_and_hatch():
    lined, doc1 = saved(SoakPit(mode="lined", dia_int=1500, depth=2500), "soak_l")
    filled, doc2 = saved(SoakPit(mode="filled", dia_int=1500, depth=2500, lining_t=0.0), "soak_f")
    l1 = {h.dxf.layer for h in doc1.modelspace().query("HATCH")}
    l2 = {h.dxf.layer for h in doc2.modelspace().query("HATCH")}
    assert "HATCH-MASONRY" in l1 and "HATCH-MASONRY" not in l2
    assert "HATCH-FILL" in l2


def test_soakpit_slab_bar_schedule_vs_plan():
    p = SoakPit(dia_int=1600, depth=2500, reinf=SlabReinf())
    d = p.build()
    # total length of scheduled bars equals the chords that survive the opening
    total = sum(m.count * m.length for m in p.sched.marks if "bottom" in m.loc)
    G = p.g()
    R = p.reinf
    from units.box import _layout_positions
    offs = _layout_positions(-G["r_s"], G["r_s"], R.bars.spacing, R.bars.dia, R.cover)
    expect = 0
    op = p.opening_dia / 2
    for u in offs:
        h = math.sqrt((G["r_s"] - R.cover) ** 2 - u * u)
        if abs(u) <= op + R.bars.dia:           # bar lies within the opening's lateral guard
            expect += 2 * 2 * (h - (op + R.cover))   # two directions, two pieces each (bbox cut, conservative for round)
        else:
            expect += 2 * 2 * h
    assert total == pytest.approx(expect, rel=0.002)


def test_vip_pit_vent_and_opening_clash():
    u = make("vip_latrine_pit", dia_int=1400, depth=2500, reinf=SlabReinf())
    d, doc = saved(u, "vip")
    assert any(e.dxf.layer == "PIPE" for e in doc.modelspace().query("LINE"))
    bad = make("vip_latrine_pit", dia_int=1400, depth=2500, vent_x=100)
    with pytest.raises(ValidationError):
        bad.build()


# -------------------------------------------------------------------- digesters
def test_dome_geometry_exact():
    dg = FixedDomeDigester(reinf=RingBeam())
    G = dg.g()
    # inner dome sphere passes through crown and springing edge
    assert G["c1y"] + G["R1"] == pytest.approx(G["y_cr"])
    assert math.hypot(G["r_i"], G["y_s"] - G["c1y"]) == pytest.approx(G["R1"])
    assert math.hypot(G["r_i"], G["y_cb"] - G["c2y"]) == pytest.approx(G["R2"])
    assert G["c2y"] - G["R2"] == pytest.approx(G["y_fb"])
    V = dg.volumes()
    r = dg.dia / 2
    v_dome = math.pi * dg.rise_dome / 6 * (3 * r * r + dg.rise_dome ** 2) / 1e9
    assert V["gas_m3"] == pytest.approx(v_dome)
    assert V["total_m3"] == pytest.approx(V["liquid_m3"] + V["gas_m3"])


@pytest.mark.parametrize("kw,code", [
    (dict(rise_dome=1500), "SEGMENT"),
    (dict(neck_dia=1400), "NECK"),
    (dict(inlet_slope_deg=95), "INLET-SLOPE"),
    (dict(inlet_level_above_base=900), "INLET-LEVEL"),
    (dict(zero_level_below_spring=-50), "ZERO-LEVEL"),
    (dict(h_cyl=0), "KIND"),
])
def test_dome_rejects(kw, code):
    dg = FixedDomeDigester(**kw)
    try:
        c = {i.code for i in dg.validate() if i.level == "ERROR"}
    except Exception:
        c = set()
    assert code in c


def test_dome_weight_by_pappus_matches_closed_forms():
    from kernel.core import revolved_volume
    dg = FixedDomeDigester()
    G = dg.g()
    S = dg.solids_right(G)
    # cylinder wall
    assert revolved_volume(S["wall"]) == pytest.approx(math.pi * (G["r_o"] ** 2 - G["r_i"] ** 2) * dg.h_cyl, rel=1e-9)
    # floor shell: independent shell-method integration, V = int 2*pi*r*(top(r)-bottom(r)) dr
    N = 20000
    V_ref = 0.0
    for k in range(N):
        r = (k + 0.5) * G["r_o"] / N
        bottom = G["c2y"] - math.sqrt(max(G["R2o"] ** 2 - r * r, 0.0))
        top = (G["c2y"] - math.sqrt(max(G["R2"] ** 2 - r * r, 0.0))) if r < G["r_i"] else G["y_cb"]
        V_ref += 2 * math.pi * r * (top - bottom) * G["r_o"] / N
    assert revolved_volume(S["floor"]) == pytest.approx(V_ref, rel=2e-3)


def test_dome_flotation_includes_dome_and_neck_displacement():
    dg = FixedDomeDigester(water_table_depth=300)
    G = dg.g()
    f = [i for i in dg.validate() if i.code == "FLOTATION"][0]
    assert "uplift" in f.msg
    # displaced volume of the whole buried body must exceed cylinder + floor cap alone
    top = -300
    N = 4000
    dy = (top - G["y_fbo"]) / N
    V = sum(math.pi * dg.envelope_radius(G["y_fbo"] + (k + .5) * dy, G) ** 2 * dy for k in range(N))
    V_cyl = math.pi * G["r_o"] ** 2 * (G["y_do"] - G["y_fo"])
    assert V > V_cyl


def test_dome_ring_beam_checks():
    dg = FixedDomeDigester(reinf=RingBeam(long_bars=3))
    assert "RING-BARS" in codes(dg)
    dg = FixedDomeDigester(reinf=RingBeam(width=60))
    assert "RING-COVER" in codes(dg)
    dg = FixedDomeDigester(water_table_depth=300)
    assert "FLOTATION" in codes(dg)


def test_all_digesters_build_and_audit_clean(tmp_path):
    for name, u in (("dome", FixedDomeDigester(reinf=RingBeam())),
                    ("deen", make("biodigester_deenbandhu", reinf=RingBeam())),
                    ("float", FloatingDrumDigester()),
                    ("tube", TubularBagDigester()),
                    ("leach", LeachTrench())):
        d, doc = saved(u, "dg_" + name)
        auditor = doc.audit()
        assert not auditor.errors, (name, auditor.errors)
        assert not [i for i in d.issues if i.level == "ERROR"], name


def test_floating_drum_and_bag_and_trench_rejects():
    with pytest.raises(ValidationError):
        FloatingDrumDigester(drum_clear=10).build()
    with pytest.raises(ValidationError):
        FloatingDrumDigester(drum_dip=50).build()
    with pytest.raises(ValidationError):
        TubularBagDigester(trench_bottom_w=700).build()
    with pytest.raises(ValidationError):
        TubularBagDigester(liquid_fraction=0.95).build()
    with pytest.raises(ValidationError):
        LeachTrench(depth=400).build()
    with pytest.raises(ValidationError):
        LeachTrench(trench_w=250).build()


def test_unsupported_kinds_raise():
    for k in ("imhoff_tank", "biodigester_prefabricated", "twin_pit_latrine", "nonsense"):
        with pytest.raises(Unsupported):
            make(k)


def test_digester_volume_input_driven():
    v = digester_volume(50, 40)
    assert v["liquid_volume_m3"] == pytest.approx(2.0)
    assert "gas_holder_m3" not in v           # not assumed


# ------------------------------------------------------------------ all kinds
def test_every_kind_builds_with_audit_clean():
    makers = {
        "inspection_chamber": dict(reinforced=True),
        "septic_tank_two_chamber": dict(users=30),
        "anaerobic_baffled_reactor": dict(n_chambers=5),
        "soak_pit": dict(dia_int=1500, depth=2500, reinf=SlabReinf()),
        "vip_latrine_pit": dict(dia_int=1400, depth=2500, reinf=SlabReinf()),
        "leach_trench": dict(),
        "biodigester_fixed_dome": dict(reinf=RingBeam()),
        "biodigester_deenbandhu": dict(reinf=RingBeam()),
        "biodigester_floating_drum": dict(),
        "biodigester_tubular_bag": dict(),
    }
    for kind, kw in makers.items():
        u = make(kind, **kw)
        d, doc = saved(u, "all_" + kind)
        assert not doc.audit().errors, kind
        assert not [i for i in d.issues if i.level == "ERROR"], kind
