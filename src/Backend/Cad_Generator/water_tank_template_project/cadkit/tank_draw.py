"""Section A-A drawing functions for the underground water tank."""
from __future__ import annotations

import math

from shapely.geometry import LineString, Point as SPoint, Polygon, box
from shapely.ops import unary_union

from . import core
from .core import TXT_H, VBreak, Note
from .tank_model import Geometry

Point = tuple[float, float]


# ---- helpers ---------------------------------------------------------------
def _on_break(pt: Point, brks: list[VBreak]) -> bool:
    return any(LineString(b.points()).distance(SPoint(pt)) < 1e-6 for b in brks)


def draw_outline(msp, pts: list[Point], brks: list[VBreak], layer="OUTLINE"):
    """Closed outline, omitting edges that lie ON a break line (the break
    symbol replaces the boundary - never both)."""
    n = len(pts)
    keep = []
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        keep.append(not (_on_break(a, brks) and _on_break(b, brks) and _on_break(mid, brks)))
    if all(keep):
        core.poly(msp, pts, layer, close=True)
        return
    # rotate so a run starts right after a dropped edge, then emit open runs
    starts = [i for i in range(n) if keep[i] and not keep[i - 1]]
    if not starts:
        return
    start = starts[0]
    run: list[Point] = []
    for j in range(n):
        i = (start + j) % n
        if keep[i]:
            if not run:
                run = [pts[i]]
            run.append(pts[(i + 1) % n])
        elif run:
            core.poly(msp, run, layer, close=False)
            run = []
    if run:
        core.poly(msp, run, layer, close=False)


def solid_fill(msp, pts, layer):
    h = msp.add_hatch(color=256, dxfattribs={"layer": layer})
    h.set_solid_fill()
    h.paths.add_polyline_path(list(pts), is_closed=True)


def _breaks_for(name: str, g: Geometry) -> list[VBreak]:
    if name == "slab_R":
        return [g.breaks["slab"]]
    if name in ("bed", "screed", "mastic_h", "blinding"):
        return [g.breaks["floor_stack"]]
    if name in ("soil", "rock"):
        return [g.breaks["soil"]]
    return []


# ---- components -----------------------------------------------------------
HATCHERS = {
    "rc": core.hatch_rc,
    "masonry": core.hatch_masonry,
    "blinding": core.hatch_blinding,
    "earth": core.hatch_earth,
    "rock": core.hatch_rock,
    "metal": lambda m, p: core.hatch(m, p, "ANSI31", 8, 0, "HATCH-METAL"),
}


def draw_hatches(msp, g: Geometry):
    """Hatches first (background).  Thin membranes/screeds are drawn plain or
    solid: a hatch pattern cannot be read at <40 mm thickness."""
    for name, poly in g.solids.items():
        kind = g.hatch[name]
        pts = list(poly.exterior.coords)[:-1]
        if kind == "mastic":
            solid_fill(msp, pts, "MASTIC")
        elif kind in HATCHERS:
            HATCHERS[kind](msp, pts)


def draw_outlines(msp, g: Geometry):
    for name, poly in g.solids.items():
        pts = list(poly.exterior.coords)[:-1]
        draw_outline(msp, pts, _breaks_for(name, g))


def draw_ground(msp, g: Geometry):
    k, p = g.k, g.p
    x0, x1 = k["xe"] - 250, k["xb0"]
    msp.add_line((x0, 0), (x1, 0), dxfattribs={"layer": "GROUND"})
    n = int((x1 - k["xe"]) // 100)
    for i in range(n + 1):
        x = x1 - 50 - i * 100
        if x - 60 >= k["xe"] + 60:
            msp.add_line((x, 0), (x - 60, -60), dxfattribs={"layer": "GROUND"})
    core.text(msp, "G.L.", (k["xs0"] - 20, 40), TXT_H, 0, "ANN", "BOTTOM_RIGHT")


def draw_breaks(msp, g: Geometry):
    for br in g.breaks.values():
        core.draw_break(msp, br)


def draw_centreline(msp, g: Geometry):
    k, p = g.k, g.p
    msp.add_line((k["cx"], k["y_bb_out"] - 250), (k["cx"], k["y_top"] + 300),
                 dxfattribs={"layer": "CENTRELINE"})
    core.text(msp, "C/L", (k["cx"], k["y_top"] + 330), TXT_H, 0, "ANN", "BOTTOM_CENTER")


def draw_embedded(msp, g: Geometry):
    """Embedded items (step irons, water bar) - the last draw call so they sit
    visibly over every hatch.  No structural reinforcement is drawn (note 3)."""
    for name, poly in g.embeds.items():
        pts = list(poly.exterior.coords)[:-1]
        if name.startswith("step"):
            solid_fill(msp, pts, "STEPIRON")
            core.poly(msp, pts, "STEPIRON")
        else:                                   # PVC water bar
            xc = (poly.bounds[0] + poly.bounds[2]) / 2
            yc = (poly.bounds[1] + poly.bounds[3]) / 2
            w = (poly.bounds[2] - poly.bounds[0]) / 2
            msp.add_line((xc - w, yc), (xc + w, yc),
                         dxfattribs={"layer": "DPM", "lineweight": core.LW_GROUND})
            msp.add_line((xc, yc - 25), (xc, yc + 25),
                         dxfattribs={"layer": "DPM", "lineweight": core.LW_GROUND})
            for sx in (-w, w):
                msp.add_circle((xc + sx, yc), 10, dxfattribs={"layer": "DPM"})


# ---- dimensions -------------------------------------------------------------
def draw_dimensions(msp, g: Geometry) -> list[Polygon]:
    """Returns approximate text boxes of every dimension (for collision tests).
    Overhang and half-span dimensions go under the slab when the soffit is high
    enough above GL, otherwise above the slab."""
    from .tank_model import DIM_BELOW_SLAB_MIN
    p, k = g.p, g.k
    boxes: list[Polygon] = []
    xd = k["xe"] - 540                      # shared vertical dimension line
    xs = k["xe"] - 80
    vdims = []
    if p.slab_soffit_above_gl > 0:
        vdims.append((0.0, k["y_soff"], f"{p.slab_soffit_above_gl:g}"))
    vdims.append((0.0, k["y_bb_out"], f"{p.depth_gl_to_blinding:g}"))
    for y0, y1, lab in vdims:
        core.dim_linear(msp, (xs, y0), (xs, y1), 0, lab, vertical=True, at=xd)
        ym, w = (y0 + y1) / 2, core._text_w(lab)
        boxes.append(box(xd - TXT_H * 1.6, ym - w / 2, xd, ym + w / 2))
    below = p.slab_soffit_above_gl >= DIM_BELOW_SLAB_MIN
    yd = k["y_soff"] - 250 if below else k["y_top"] + 250
    ya = k["y_soff"] if below else k["y_top"]
    core.dim_linear(msp, (k["xs0"], ya), (k["xb0"], ya), 0, f"{p.slab_overhang:g}", at=yd)
    tw = core._text_w(f"{p.slab_overhang:g}")
    boxes.append(box(k["xs0"] - tw - 2 * core.ARROW, yd, k["xb0"], yd + TXT_H * 1.2))
    lab = f"{k['cx']:g}"
    core.dim_linear(msp, (0.0, ya), (k["cx"], ya), 0, lab, at=yd)
    boxes.append(box(k["cx"] / 2 - core._text_w(lab) / 2, yd,
                     k["cx"] / 2 + core._text_w(lab) / 2, yd + TXT_H * 1.2))
    return boxes


# ---- annotations ------------------------------------------------------------
def build_notes(g: Geometry) -> dict[str, list[Note]]:
    p, k = g.p, g.k
    mix = p.concrete_mix
    R: list[Note] = []
    steps = sorted(k["step_ys"], reverse=True)
    fixed_ys = [k["y_top"] - 20, (k["y_soff"] + k["y_top"]) / 2]
    if p.topsoil:
        fixed_ys.append(-p.topsoil / 2)
    if p.rock_depth is not None:
        fixed_ys.append(-p.rock_depth - 100)
    if p.waterbar:
        fixed_ys.append(k["y_bt"] + 25)
    # tip levels for the tall members: midway between step irons (never on one),
    # spread down the wall, and clear of every other tip level
    lo, hi = k["y_scr"] + 500, k["y_soff"] - 150
    cand = [(a + b) / 2 for a, b in zip(steps, steps[1:])] if len(steps) > 1 else []
    cand = [y for y in cand if lo <= y <= hi and all(abs(y - f) > 60 for f in fixed_ys)]
    if len(cand) < 6:                         # few steps: fall back to even spacing
        cand = [hi - (hi - lo) * (i + 0.5) / 6 for i in range(6)]
        cand = [y if all(abs(y - s) > 40 for s in steps + fixed_ys) else y + 70
                for y in cand]
    pick = [cand[round(i * (len(cand) - 1) / 5)] for i in range(6)]
    y_plaster, y_step, y_wall, y_int, y_mv, y_brick = pick
    R.append(Note("cover", (k["cx"] + p.cover_size / 2 - 60, k["y_top"] - 20),
                  [f"{p.cover_size:g}x{p.cover_size:g} HEAVY DUTY CAST IRON",
                   "COVER AND FRAME"]))
    R.append(Note("slab", (k["xo_r"] + 120, (k["y_soff"] + k["y_top"]) / 2),
                  [f"{p.slab_t:g} THICK REINFORCED CONCRETE", f"({mix}) SLAB"]))
    if p.topsoil:
        R.append(Note("topsoil", ((k["xe"] + k["xb0"]) / 2, -p.topsoil / 2),
                      [f"{p.topsoil:g} AVERAGE TOP SOIL"]))
    R.append(Note("wall", (-p.wall_t / 2, y_wall),
                  [f"{p.wall_t:g} THICK REINFORCED CONCRETE", f"({mix}) WALL"]))
    R.append(Note("mastic_v", (k["x_mv"] + p.mastic_v_t / 2, y_mv),
                  [f"{p.mastic_v_t:g} THICK MASTIC ASPHALT"]))
    R.append(Note("brick", ((k["xb0"] + k["x_mv"]) / 2, y_brick),
                  [f"{p.brick_t:g} THICK PROTECTIVE", "BRICK WALL"]))
    if p.plaster_t:
        R.append(Note("plaster", (p.plaster_t / 2, y_plaster),
                      [f"{p.plaster_t:g} THICK WATERPROOF PLASTER"]))
    if steps:
        # a step iron level; its leader runs along the bar, so no other tip may share it
        ys = min((s for s in steps if all(abs(s - q) > 40 for q in pick + fixed_ys)),
                 key=lambda s: abs(s - y_step), default=None)
        if ys is not None:
            R.append(Note("step", (p.step_proj / 2, ys),
                          [f"{p.step_dia:g} dia MILD STEEL STEP IRON", f"AT {p.step_pitch:g} c/c"]))
    span = (f"{p.internal_dia:g} mm INTERNAL DIAMETER" if p.plan_shape == "circular"
            else f"{p.internal_length:g} x {p.internal_width:g} INTERNAL")
    R.append(Note("internal", (p.plaster_t, y_int), [span]))
    if p.rock_depth is not None:
        y_rock = -p.rock_depth - 100          # just inside the rock
        if y_rock >= k["y_scr"] + 150:        # run stays in the tank void, clear of the floor
            R.append(Note("rock", ((k["xe"] + k["xb0"]) / 2, y_rock),
                          [f"ROCK COMMENCES {p.rock_depth / 1000:g} m", "BELOW GROUND LEVEL"]))
    if p.waterbar:
        R.append(Note("waterbar", (k["x_wo"] / 2, k["y_bt"] + 25),
                      [f"PVC WATER BAR {p.waterbar_t:g} mm"]))
    T = ([Note("throat", (k["tx"], k["y_soff"] + p.throat_dia / 2),
               [f"{p.throat_dia:g} mm dia THROATING"], side="T")] if p.throat_dia else [])
    # bottom group: vertical leaders at distinct x
    Bn: list[Note] = []
    xm = k["x_brk"] - 1400
    if p.screed_t:
        Bn.append(Note("screed", (xm + 900, k["y_bt"] + p.screed_t / 2),
                       [f"{p.screed_t:g} THICK WATERPROOF SCREED"], side="B"))
    Bn.append(Note("bed", (xm + 600, (k["y_mh1"] + k["y_bt"]) / 2),
                   [f"{p.bed_t:g} THICK REINFORCED CONCRETE", f"({mix}) BED"], side="B"))
    Bn.append(Note("mastic_h", (xm + 300, (k["y_bl1"] + k["y_mh1"]) / 2),
                   [f"{p.mastic_h_t:g} THICK MASTIC ASPHALT"], side="B"))
    bl = [f"{p.blinding_t:g} THICK PLAIN CONCRETE", f"({p.blinding_mix}) BLINDING"]
    if p.blinding_step:
        bl.append(f"THICKENED {p.blinding_step:g} FOR {p.blinding_low_len:g} FROM OUTER FACE")
    Bn.append(Note("blinding", (xm, (k["y_bl1"] + k["y_bb_in"]) / 2), bl, side="B"))
    if p.fillet:
        f = p.fillet
        Bn.append(Note("fillet", (k["x_mv"] - f / 3, k["y_mh1"] + f / 3),
                       ["MASTIC ASPHALT", f"{f:g}x{f:g} ANGLE FILLET"], side="B"))
    return {"R": R, "T": T, "B": Bn}


def layout_all(g: Geometry, groups: dict[str, list[Note]]) -> float:
    """Place every note.  Returns the lowest y used (for sheet layout)."""
    p, k = g.p, g.k
    x_el = k["x_brk"] + g.breaks["floor_stack"].amp + 350
    core.layout_notes(groups["R"], x_el, x_el + 300 + 0, k["y_top"] + 120, 330.0, "R")
    for n in groups["T"]:
        n.label_y = k["y_top"] + 420
        n.path = [n.tip, (n.tip[0], n.label_y), (n.tip[0] - 250, n.label_y)]
        w = core._text_w(n.lines[0])
        x0 = n.tip[0] - 250 - TXT_H * 0.4
        n.text_box = box(x0 - w, n.label_y - TXT_H * 0.7, x0, n.label_y + TXT_H * 0.7)
    Bn = sorted(groups["B"], key=lambda n: -n.tip[0])
    x_tb = max(n.tip[0] for n in Bn) + 300
    top = k["y_bb_out"] - 400.0                  # top edge of the first text box
    y = top
    for n in Bn:
        hgt = TXT_H * 1.4 * len(n.lines)
        n.label_y = y - hgt / 2
        n.path = [n.tip, (n.tip[0], n.label_y), (x_tb, n.label_y)]
        w = max(core._text_w(s) for s in n.lines)
        x0 = x_tb + TXT_H * 0.4
        n.text_box = box(x0, y - hgt, x0 + w, y)
        y -= hgt + TXT_H * 0.8
    return y


def draw_annotations(msp, groups: dict[str, list[Note]]):
    core.draw_notes(msp, groups["R"])
    for n in groups["T"]:
        msp.add_lwpolyline(n.path, dxfattribs={"layer": "ANN"})
        core.arrow_head(msp, n.tip, (0, -1))
        core.text(msp, n.lines[0], (n.path[-1][0] - TXT_H * 0.4, n.label_y), TXT_H, 0,
                  "ANN", "MIDDLE_RIGHT")
    for n in groups["B"]:
        msp.add_lwpolyline(n.path, dxfattribs={"layer": "ANN"})
        core.arrow_head(msp, n.tip, (0, 1))
        nl = len(n.lines)
        for i, s in enumerate(n.lines):
            yy = n.label_y + (nl - 1) / 2 * TXT_H * 1.4 - i * TXT_H * 1.4
            core.text(msp, s, (n.path[-1][0] + TXT_H * 0.4, yy), TXT_H, 0, "ANN", "MIDDLE_LEFT")
