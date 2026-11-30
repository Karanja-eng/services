"""Parametric underground water tank detail generator (section A-A + plan).

    python -m cadkit.tank --preset tank1 --out out/water_tank_tank1.dxf
"""
from __future__ import annotations

import argparse
import math
import sys
from dataclasses import replace

from shapely.geometry import Polygon, box
from shapely.ops import unary_union

from . import core, tank_draw as D
from .core import TXT_H, TXT_H_TITLE
from .tank_model import (Geometry, TankParams, UnsupportedConfig, build,
                         preset_tank1, preset_tank1_stepped, preset_tank2)

PRESETS = {"tank1": preset_tank1, "tank1_stepped": preset_tank1_stepped,
           "tank2": preset_tank2}


# ---- plan ---------------------------------------------------------------------
def plan_offsets(p: TankParams) -> dict[str, float]:
    wo = p.wall_t
    return dict(inner=0.0, wall=wo, brick=wo + p.mastic_v_t + p.brick_t,
                slab=wo + p.mastic_v_t + p.brick_t + p.slab_overhang)


def plan_extent(g: Geometry) -> tuple[float, float]:
    """Half-extent of the plan slab outline in x and y."""
    p = g.p
    o = plan_offsets(p)["slab"]
    if p.plan_shape == "circular":
        return p.half_span + o, p.half_span + o
    return p.half_span + o, p.internal_width / 2 + o


def draw_plan(msp, g: Geometry, yc: float) -> dict:
    p, k = g.p, g.k
    xc = p.half_span                          # plan centre in section x-coordinates
    o = plan_offsets(p)
    out = {}
    if p.plan_shape == "circular":
        r = p.half_span
        msp.add_circle((xc, yc), r + o["slab"], dxfattribs={"layer": "OUTLINE"})
        for key in ("brick", "wall", "inner"):
            msp.add_circle((xc, yc), r + o[key], dxfattribs={"layer": "HIDDEN"})
    else:
        hx, hy = p.half_span, p.internal_width / 2
        msp.add_lwpolyline([(xc - hx - o["slab"], yc - hy - o["slab"]),
                            (xc + hx + o["slab"], yc - hy - o["slab"]),
                            (xc + hx + o["slab"], yc + hy + o["slab"]),
                            (xc - hx - o["slab"], yc + hy + o["slab"])], close=True,
                           dxfattribs={"layer": "OUTLINE"})
        for key in ("brick", "wall", "inner"):
            d = o[key]
            msp.add_lwpolyline([(xc - hx - d, yc - hy - d), (xc + hx + d, yc - hy - d),
                                (xc + hx + d, yc + hy + d), (xc - hx - d, yc + hy + d)],
                               close=True, dxfattribs={"layer": "HIDDEN"})
    # cover and frame, positioned on the section line at x = cx
    c, f = p.cover_size / 2, p.cover_size / 2 + p.frame_w
    cx = k["cx"]
    msp.add_lwpolyline([(cx - f, yc - f), (cx + f, yc - f), (cx + f, yc + f),
                        (cx - f, yc + f)], close=True, dxfattribs={"layer": "OUTLINE"})
    msp.add_lwpolyline([(cx - c, yc - c), (cx + c, yc - c), (cx + c, yc + c),
                        (cx - c, yc + c)], close=True, dxfattribs={"layer": "OUTLINE"})
    # section line A-A with arrows, extended past the slab edge
    ex, _ = plan_extent(g)
    for sx in (-1, 1):
        xe = xc + sx * (ex + 450)
        msp.add_line((xe, yc), (xe, yc + 500), dxfattribs={"layer": "TITLE"})
        core.arrow_head(msp, (xe, yc + 500), (0, 1), "TITLE", 220)
        core.text(msp, "A", (xe, yc + 560), TXT_H * 1.4, 0, "TITLE", "BOTTOM_CENTER")
    msp.add_line((xc - ex - 450, yc), (xc + ex + 450, yc), dxfattribs={"layer": "CENTRELINE"})
    # diametral / span dimension
    if p.plan_shape == "circular":
        a = math.radians(30)
        r = p.half_span
        t0 = (xc - r * math.cos(a), yc - r * math.sin(a))
        t1 = (xc + r * math.cos(a), yc + r * math.sin(a))
        msp.add_line(t0, t1, dxfattribs={"layer": "DIM"})
        core.arrow_head(msp, t0, (t0[0] - t1[0], t0[1] - t1[1]), "DIM")
        core.arrow_head(msp, t1, (t1[0] - t0[0], t1[1] - t0[1]), "DIM")
        lab = f"{p.internal_dia:g} mm dia"
        tw = core._text_w(lab)
        c_diag = (p.cover_size / 2 + p.frame_w) * math.sqrt(2)
        dist = c_diag + tw / 2 + 150          # text centre, clear of the cover
        inside = dist + tw / 2 <= r - 2 * core.ARROW
        if not inside:       # small tank: put the text beyond the slab edge on an extension
            dist = r + o["slab"] + 150 + tw / 2
            ext = (xc + (dist + tw / 2) * math.cos(a), yc + (dist + tw / 2) * math.sin(a))
            msp.add_line(t1, ext, dxfattribs={"layer": "DIM"})
        out["dim_inside"] = inside
        n = (-math.sin(a), math.cos(a))
        tp = (xc + dist * math.cos(a) + 40 * n[0], yc + dist * math.sin(a) + 40 * n[1])
        core.text(msp, lab, tp, TXT_H, 30, "DIM", "BOTTOM_CENTER")
        from shapely import affinity
        tb = box(tp[0] - tw / 2, tp[1], tp[0] + tw / 2, tp[1] + TXT_H)
        out["dim_box"] = affinity.rotate(tb, 30, origin=tp)
    else:
        hx, hy = p.half_span, p.internal_width / 2
        core.dim_linear(msp, (xc - hx, yc - hy), (xc + hx, yc - hy), 0,
                        f"{p.internal_length:g}", at=yc - hy - o["slab"] - 500)
        core.dim_linear(msp, (xc + hx, yc - hy), (xc + hx, yc + hy), 0,
                        f"{p.internal_width:g}", vertical=True,
                        at=xc + hx + o["slab"] + 500)
    out["yc"] = yc
    return out


def draw_notes_block(msp, g: Geometry, at: tuple[float, float]) -> Polygon:
    x, y = at
    core.text(msp, "NOTES:", (x, y), TXT_H * 1.2, 0, "ANN", "TOP_LEFT")
    widest = 0.0
    y -= TXT_H * 2.2
    for i, s in enumerate(g.p.notes, 1):
        line = f"{i}.  {s}"
        core.text(msp, line, (x, y), TXT_H, 0, "ANN", "TOP_LEFT")
        widest = max(widest, core._text_w(line))
        y -= TXT_H * 1.8
    return box(x, y, x + widest, at[1])


def draw_title(msp, text_, at, underline=True):
    core.text(msp, text_, at, TXT_H_TITLE * 0.7, 0, "TITLE", "TOP_CENTER")
    if underline:
        w = core._text_w(text_, TXT_H_TITLE * 0.7)
        msp.add_line((at[0] - w / 2, at[1] - TXT_H_TITLE * 0.95),
                     (at[0] + w / 2, at[1] - TXT_H_TITLE * 0.95),
                     dxfattribs={"layer": "TITLE", "lineweight": core.LW_OUTLINE})


# ---- audit ----------------------------------------------------------------------
def audit_text(g: Geometry) -> str:
    out = []
    hdr = f"{'Component':10s} {'X0':>8s} {'X1':>8s} {'Y0':>8s} {'Y1':>8s} {'W':>7s} {'H':>7s}  {'Hatch':9s} Break edges"
    out += ["GEOMETRY TABLE", hdr, "-" * len(hdr)]
    be = {"slab_R": "R (slab break)", "bed": "R (stack break)", "screed": "R (stack break)",
          "mastic_h": "R (stack break)", "blinding": "R (stack break)",
          "soil": "L (soil break)", "rock": "L (soil break)"}
    for n, pg in g.solids.items():
        x0, y0, x1, y1 = pg.bounds
        out.append(f"{n:10s} {x0:8.1f} {x1:8.1f} {y0:8.1f} {y1:8.1f} {x1 - x0:7.1f} "
                   f"{y1 - y0:7.1f}  {g.hatch[n]:9s} {be.get(n, '-')}")
    out += ["", "BREAK LINE TABLE", f"{'Element':16s} {'Edge':6s} {'Orientation':12s} {'X':>8s} {'Span (Y0..Y1)':>22s} {'Amp':>6s}"]
    nm = {"slab": "slab", "floor_stack": "floor stack", "soil": "soil/rock"}
    for key, b in g.breaks.items():
        edge = "left" if key == "soil" else "right"
        out.append(f"{nm[key]:16s} {edge:6s} {'vertical':12s} {b.x:8.1f} "
                   f"{b.y0:10.1f}..{b.y1:<10.1f} {b.amp:6.1f}")
    out += ["", "REINFORCEMENT TABLE",
            "  none drawn - reference note 3 'Ignore reinforcement' (concrete hatched).",
            "  Embedded items (drawn last):"]
    for n, pg in g.embeds.items():
        x0, y0, x1, y1 = pg.bounds
        out.append(f"  {n:10s} Y={(y0 + y1) / 2:9.1f}  X {x0:7.1f}..{x1:7.1f}  dia/t {y1 - y0:g}")
    return "\n".join(out)


# ---- orchestration ------------------------------------------------------------
def generate(p: TankParams, out_dxf: str):
    g = build(p)
    doc, msp = core.new_doc()
    groups = D.build_notes(g)
    y_low = D.layout_all(g, groups)
    D.draw_hatches(msp, g)
    D.draw_outlines(msp, g)
    D.draw_ground(msp, g)
    D.draw_breaks(msp, g)
    D.draw_centreline(msp, g)
    dim_boxes = D.draw_dimensions(msp, g)
    D.draw_annotations(msp, groups)
    # sheet layout: section title, then plan
    xmid = g.k["cx"]
    draw_title(msp, "SECTION A-A", (xmid, y_low - 150))
    ex, ey = plan_extent(g)
    yc = y_low - 150 - TXT_H_TITLE * 1.6 - 700 - ey
    pl = draw_plan(msp, g, yc)
    draw_title(msp, f"PLAN: {p.title}", (g.p.half_span, yc - ey - 700))
    nb = draw_notes_block(msp, g, (g.p.half_span + ex + 900, yc + ey))
    D.draw_embedded(msp, g)                    # LAST draw call
    doc.saveas(out_dxf)
    extra = [nb] + ([pl["dim_box"]] if "dim_box" in pl else [])
    return g, groups, dim_boxes, doc, extra, pl


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--preset", default="tank1", choices=PRESETS)
    ap.add_argument("--out", default=None)
    ap.add_argument("--set", action="append", default=[], metavar="FIELD=VALUE",
                    help="override any TankParams field, e.g. --set wall_t=250 --set rock_depth=None")
    a = ap.parse_args(argv)
    p = PRESETS[a.preset]()
    import ast, dataclasses
    fields = {f.name for f in dataclasses.fields(TankParams)}
    for kv in a.set:
        key, _, val = kv.partition("=")
        if key not in fields:
            print(f"unknown parameter {key!r}", file=sys.stderr)
            return 2
        try:
            val = ast.literal_eval(val)
        except (ValueError, SyntaxError):
            pass
        p = replace(p, **{key: val})
    out = a.out or f"out/water_tank_{a.preset}.dxf"
    try:
        g = generate(p, out)[0]
    except UnsupportedConfig as e:
        print(f"UNSUPPORTED CONFIGURATION: {e}", file=sys.stderr)
        return 2
    print(audit_text(g))
    print("\nASSUMPTIONS / UNCERTAINTIES")
    for s in g.assumptions:
        print(" -", s)
    print(f"\nwrote {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
