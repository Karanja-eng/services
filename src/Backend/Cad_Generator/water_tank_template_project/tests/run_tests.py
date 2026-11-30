"""Engineering/geometry test-suite for the tank template.  Run:
    python tests/run_tests.py
Exit code != 0 on any failure.
"""
import copy, os, sys, tempfile
from dataclasses import replace

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from shapely.geometry import box
from cadkit import core, tank, tank_checks as C
from cadkit.tank_model import (TankParams, UnsupportedConfig, build,
                               preset_tank1, preset_tank1_stepped, preset_tank2)

TMP = tempfile.mkdtemp()
fails, passes = [], 0


def run(name, p, expect_clean=True):
    global passes
    path = os.path.join(TMP, name + ".dxf")
    g, groups, dims, doc, extra, pl = tank.generate(p, path)
    errs = C.check_model(g) + C.check_drawing(g, path, groups, dims, extra)
    if "dim_box" in pl:                       # plan diameter text: clear of cover, inside circle
        c = g.p.cover_size / 2 + g.p.frame_w
        yc = pl["dim_box"].centroid.y
        cover_sq = box(g.k["cx"] - c, -1e9, g.k["cx"] + c, 1e9)
        # cover square is centred on the section line; test the text against a
        # square of the same size placed at the same plan position
        from shapely.geometry import Point as SP
        cen = SP(g.p.half_span, 0)
        # text box must stay at least cover half-diagonal from the plan centre
        # (plan centre y is not exposed, so use the box's own distance along 30deg)
        import math
        ctr = pl["dim_box"].centroid
        d = math.hypot(ctr.x - g.p.half_span, ctr.y - pl["yc"])
        if d - 0.5 * math.hypot(*[v for v in (pl["dim_box"].bounds[2]-pl["dim_box"].bounds[0], pl["dim_box"].bounds[3]-pl["dim_box"].bounds[1])]) < c * 1.4142 - 1e-6 + 0:
            errs.append("plan diameter text too close to cover")
        wbox = pl["dim_box"].bounds[2] - pl["dim_box"].bounds[0]
        if pl["dim_inside"] and d + 0.5 * wbox > g.p.half_span:
            errs.append("plan diameter text outside tank circle")
        if not pl["dim_inside"] and d - 0.5 * wbox < g.p.half_span + 470:
            errs.append("outboard plan text overlaps the tank rings")
    if errs:
        fails.append((name, errs))
        print(f"FAIL {name}: {errs}")
    else:
        passes += 1
        print(f"ok   {name}")
    return g


# ---- 1. valid configurations ---------------------------------------------------------
base = preset_tank1()
VALID = {
    "tank1": base,
    "tank1_stepped": preset_tank1_stepped(),
    "tank2_rect": preset_tank2(),
    "deeper_6000": replace(base, depth_gl_to_blinding=6000),
    "thin_wall_150": replace(base, wall_t=150, slab_t=125, step_embed=80,
                             frame_h=100, cover_t=40, waterbar_w=100),
    "thick_wall_300": replace(base, wall_t=300, slab_t=200, bed_t=350, blinding_t=100),
    "no_plaster_screed": replace(base, plaster_t=0, screed_t=0),
    "no_waterbar_no_fillet": replace(base, waterbar=False, fillet=0),
    "no_rock": replace(base, rock_depth=None),
    "small_tank_3000": replace(base, internal_dia=3000, cover_cx=1500),
    "big_tank_9000": replace(base, internal_dia=9000, depth_gl_to_blinding=5200),
    "off_centre_cover": replace(base, cover_cx=1200),
    "high_slab_900": replace(base, slab_soffit_above_gl=900),
    "stepped_400_1500": replace(base, blinding_step=400, blinding_low_len=1500),
    "step_pitch_250": replace(base, step_pitch=250),
    "big_cover_900": replace(base, cover_size=900, frame_h=120, slab_t=160),
    "rect_other": replace(preset_tank2(), internal_length=9000, internal_width=6000, cover_cx=2000),
}
for n, p in VALID.items():
    run(n, p)

# ---- 2. unsupported configurations must be rejected, not drawn -----------------------------
BAD = {
    "zero wall": replace(base, wall_t=0),
    "negative brick": replace(base, brick_t=-5),
    "soffit below GL": replace(base, slab_soffit_above_gl=-100),
    "no internal height": replace(base, depth_gl_to_blinding=600),
    "cover on the wall": replace(base, cover_cx=200),
    "cover through far wall": replace(base, cover_cx=5300),
    "frame taller than slab": replace(base, frame_h=160),
    "cover plate thicker than frame": replace(base, cover_t=90),
    "step embed >= wall": replace(base, step_embed=200),
    "rock below blinding": replace(base, rock_depth=5000),
    "step run > low length": replace(base, blinding_step=300, blinding_low_len=250),
    "step beyond break": replace(base, blinding_step=300, blinding_low_len=9000),
    "rect without size": replace(base, plan_shape="rectangular"),
    "unknown shape": replace(base, plan_shape="oval"),
    "throat + low slab": replace(base, slab_soffit_above_gl=200),
    "throat too big": replace(base, throat_dia=90),
    "water bar as wide as wall": replace(base, wall_t=150, step_embed=80, waterbar_w=150),
}
for n, p in BAD.items():
    try:
        build(p)
        fails.append((f"unsupported:{n}", ["was accepted"]))
        print(f"FAIL unsupported '{n}' was accepted")
    except UnsupportedConfig as e:
        passes += 1
        print(f"ok   rejects {n}: {e}")

# ---- 3. mutation tests: the checks must catch deliberately injected defects --------------------------
def mutate(label, fn, want):
    global passes
    g = build(base)
    fn(g)
    errs = C.check_model(g)
    if any(want in e for e in errs):
        passes += 1
        print(f"ok   detects {label}")
    else:
        fails.append((f"mutation:{label}", [f"not detected; got {errs}"]))
        print(f"FAIL mutation '{label}' not detected: {errs}")

from shapely import affinity
mutate("overlapping layers", lambda g: g.solids.__setitem__("bed", affinity.translate(g.solids["bed"], 0, 40)), "OVERLAP")
mutate("gap in wall stack", lambda g: g.solids.__setitem__("brick", affinity.translate(g.solids["brick"], -30, 0)), "wall stack")
mutate("floor layer thickness", lambda g: g.solids.__setitem__("bed", box(-200, g.k["y_mh1"], 3000, g.k["y_bt"] - 50)), "floor stack")
mutate("brick floating", lambda g: g.solids.__setitem__("brick", affinity.translate(g.solids["brick"], 0, 60)), "brick")
mutate("step iron piercing outer face", lambda g: g.embeds.__setitem__("step_1", box(-260, -6, 150, 6)), "pierces")
mutate("water bar off joint", lambda g: g.embeds.__setitem__("waterbar", affinity.translate(g.embeds["waterbar"], 0, 80)), "water bar")
mutate("slab overhang wrong", lambda g: g.solids.__setitem__("slab_L", affinity.translate(g.solids["slab_L"], -50, 0)), "overhang")
mutate("mastic discontinuity", lambda g: g.solids.__setitem__("mastic_v", affinity.translate(g.solids["mastic_v"], 0, 500)), "mastic")

# drawing-level mutation: duplicate a break edge as an OUTLINE line, and cross two leaders
path = os.path.join(TMP, "mut.dxf")
g, groups, dims, doc, extra, pl = tank.generate(base, path)
import ezdxf
d2 = ezdxf.readfile(path)
br = g.breaks["slab"]
d2.modelspace().add_lwpolyline(br.points(), dxfattribs={"layer": "OUTLINE"})
d2.saveas(path)
errs = C.check_drawing(g, path, groups, dims, extra)
if any("duplicates a break line" in e for e in errs):
    passes += 1; print("ok   detects outline duplicating a break")
else:
    fails.append(("mutation:dup break", errs)); print("FAIL dup-break not detected", errs)
notes = [n for grp in groups.values() for n in grp]
a, b = groups["R"][0], groups["R"][-1]
pa, pb = a.path[:], b.path[:]
a.path = [pa[0], pa[1], pb[2], pb[3]]      # send each leader to the other's label row
b.path = [pb[0], pb[1], pa[2], pa[3]]
errs = core.check_leaders(notes)
if any("CROSS" in e for e in errs):
    passes += 1; print("ok   detects crossing leaders")
else:
    fails.append(("mutation:cross", errs)); print("FAIL crossing leaders not detected", errs)

print(f"\n{passes} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
