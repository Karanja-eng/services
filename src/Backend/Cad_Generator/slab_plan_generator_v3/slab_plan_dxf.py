#!/usr/bin/env python3
"""
Typical 1st-4th floor slab reinforcement plan -> DXF (BS EN ISO 128 conventions).

v2: reinforcement is drawn with the reference's own symbols
    B  solid thick line            bottom bar (+ tag dots where it meets a layer leader)
    T  hollow double-line loop     top bar; closed end(s) = bar bent down into the support
    CR cranked polyline            lapped bar: jogs in plan, tail overlaps the neighbour bar
    zone marker                    thin line + arrowheads + circled count (n = L/s + 1 checked)
    tag leader                     long thin line naming the layer (D10 B1 @ 200 ...)

Data: inventory_S.json (wing G-M, measured on the rectified photo).  Wing A-F is
the mirror of G-M about the gap centre line (ASSUMED, flagged in the report).
Run:  python3 slab_plan_dxf.py  [--inventory inventory_S.json] [--out file.dxf]
"""
import argparse, math, sys
import ezdxf
from ezdxf.enums import TextEntityAlignment as TA
from slab_model import (Params, load_inventory, run_all, check_text_collisions, Finding, crank_rise, developed_length)

P = Params()
TEXT_BOXES = []     # (name, x0, y0, x1, y1) for the collision check

LW = 18                                   # ONE lineweight (0.18 mm) for every line in the drawing
LAYERS = {   # name: (colour index, linetype)          one layer per component
    "GRID":          (5, "CENTER"),       # blue
    "GRID-BUBBLE":   (5, "Continuous"),
    "SLAB-OUTLINE":  (7, "Continuous"),   # white/black
    "OPENING":       (40, "DASHED"),      # orange-brown
    "BEAM":          (8, "DASHED"),       # grey
    "COLUMN":        (9, "Continuous"),   # light grey, solid fill
    "STAIR":         (30, "Continuous"),  # orange
    "REINF-BOTTOM":  (1, "Continuous"),   # red     straight bars
    "REINF-TOP-U":   (6, "Continuous"),   # magenta bars with U (hairpin) ends
    "REINF-CRANK":   (140, "Continuous"), # teal    cranked / lapped bars
    "REINF-DOT":     (1, "Continuous"),   # tag dots on bars
    "ZONE":          (3, "Continuous"),   # green   distribution-zone lines + arrowheads
    "ZONE-TEXT":     (3, "Continuous"),
    "TAG-LINE":      (253, "Continuous"), # grey    long layer leaders
    "TAG-TEXT":      (2, "Continuous"),   # yellow  D10 B1 @ 200 ...
    "DIM":           (4, "Continuous"),   # cyan
    "DIM-TEXT":      (4, "Continuous"),
    "ANN":           (2, "Continuous"),
    "TITLE":         (7, "Continuous"),
    "NOTES":         (2, "Continuous"),
}


# --------------------------------------------------------------------- helpers
def Y(wing, u):                       # wing-local u -> global y ; S = G-M below the gap, N = A-F above
    return -u if wing == "S" else P.gap + u


def line(msp, p, q, layer):
    return msp.add_line(p, q, dxfattribs={"layer": layer, "lineweight": LW})


def poly(msp, pts, layer, close=False, width=0):
    return msp.add_lwpolyline(pts, close=close, dxfattribs={"layer": layer, "lineweight": LW})


def text(msp, s, pos, h, layer, align=TA.MIDDLE_CENTER, rot=0, track=True):
    t = msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
    t.set_placement(pos, align=align)
    if track:
        w, hh = 0.62 * h * len(s), h
        if rot % 180 == 90:
            w, hh = hh, w
        cx, cy = pos
        if align in (TA.LEFT, TA.MIDDLE_LEFT, TA.BOTTOM_LEFT):
            x0, x1 = cx, cx + w
        elif align in (TA.RIGHT, TA.MIDDLE_RIGHT, TA.BOTTOM_RIGHT):
            x0, x1 = cx - w, cx
        else:
            x0, x1 = cx - w / 2, cx + w / 2
        if align in (TA.BOTTOM_LEFT, TA.BOTTOM_RIGHT, TA.BOTTOM_CENTER):
            y0, y1 = cy, cy + hh
        else:
            y0, y1 = cy - hh / 2, cy + hh / 2
        if rot % 180 == 90 and align in (TA.LEFT, TA.MIDDLE_LEFT):
            y0, y1 = cy, cy + 0.62 * h * len(s)
        TEXT_BOXES.append((s, x0, y0, x1, y1))
    return t


def solid_circle(msp, c, r, layer):
    msp.add_circle(c, r, dxfattribs={"layer": layer, "lineweight": LW})
    h = msp.add_hatch(color=1, dxfattribs={"layer": layer})
    h.set_solid_fill(color=1)
    h.paths.add_edge_path().add_arc(c, r, 0, 360)


def arrowhead(msp, tip, direction, layer, size=None):
    """Filled triangle whose apex is `tip`, pointing along `direction` (dx,dy)."""
    size = size or P.arrow
    dx, dy = direction
    n = math.hypot(dx, dy)
    dx, dy = dx / n, dy / n
    bx, by = tip[0] - dx * size, tip[1] - dy * size
    nx, ny = -dy * size * 0.28, dx * size * 0.28
    h = msp.add_hatch(color=3, dxfattribs={"layer": layer})
    h.set_solid_fill(color=3)
    h.paths.add_polyline_path([tip, (bx + nx, by + ny), (bx - nx, by - ny)], is_closed=True)


def tick(msp, p, layer="DIM", s=None):
    s = s or 0.9 * P.scale
    line(msp, (p[0] - s, p[1] - s), (p[0] + s, p[1] + s), layer)


def dim_h(msp, x0, x1, y, y_ref, label=None):
    sgn = 1 if y > y_ref else -1
    for x in (x0, x1):
        line(msp, (x, y_ref + sgn * 0.7 * P.scale), (x, y + sgn * 1.2 * P.scale), "DIM")
        tick(msp, (x, y))
    line(msp, (x0, y), (x1, y), "DIM")
    text(msp, label or f"{abs(x1 - x0):.0f}", ((x0 + x1) / 2, y + 0.9 * P.text_h), P.text_h_small, "DIM-TEXT")


def dim_v(msp, y0, y1, x, x_ref, label=None):
    sgn = 1 if x > x_ref else -1
    for y in (y0, y1):
        line(msp, (x_ref + sgn * 0.7 * P.scale, y), (x + sgn * 1.2 * P.scale, y), "DIM")
        tick(msp, (x, y))
    line(msp, (x, y0), (x, y1), "DIM")
    text(msp, label or f"{abs(y1 - y0):.0f}", (x - 0.9 * P.text_h, (y0 + y1) / 2), P.text_h_small, "DIM-TEXT", rot=90)


def bubble(msp, c, label):
    msp.add_circle(c, P.bubble_r, dxfattribs={"layer": "GRID-BUBBLE", "lineweight": LW})
    text(msp, label, c, P.text_h * 1.2, "GRID-BUBBLE", track=False)


# ----------------------------------------------------------------- set-up
def make_layers(doc):
    for n, (col, lt) in LAYERS.items():
        doc.layers.add(n, color=col, linetype=lt, lineweight=LW)
    doc.header["$LWDISPLAY"] = 1
    doc.header["$INSUNITS"] = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2
    doc.header["$LTSCALE"] = P.scale * 0.6


# ------------------------------------------------------------- components
def draw_slab(msp, wing):
    poly(msp, [(x, Y(wing, u)) for x, u in P.slab_polygon()], "SLAB-OUTLINE", close=True)


def draw_opening_and_stair(msp, wing):
    x0, x1, u0, u1 = P.opening()
    poly(msp, [(x0, Y(wing, u0)), (x1, Y(wing, u0)), (x1, Y(wing, u1)), (x0, Y(wing, u1))], "OPENING", close=True)
    text(msp, "OPENING", ((x0 + x1) / 2, Y(wing, (u0 + u1) / 2)), P.text_h, "OPENING")
    sx0, sx1, su0, su1 = P.stair()
    poly(msp, [(sx0, Y(wing, su0)), (sx1, Y(wing, su0)), (sx1, Y(wing, su1)), (sx0, Y(wing, su1))], "STAIR", close=True)
    mid = (sx0 + sx1) / 2
    band0 = su0 + 0.40 * (su1 - su0)          # flights occupy the lower part of the stair zone (reference)
    line(msp, (sx0, Y(wing, band0)), (sx1, Y(wing, band0)), "STAIR")
    line(msp, (mid, Y(wing, band0)), (mid, Y(wing, su1)), "STAIR")
    treads = 8                                # schematic only: stair detail is not slab reinforcement
    for k in range(1, treads):
        u = band0 + (su1 - band0) * k / treads
        line(msp, (sx0, Y(wing, u)), (mid - 60, Y(wing, u)), "STAIR")
        line(msp, (mid + 60, Y(wing, u)), (sx1, Y(wing, u)), "STAIR")
    text(msp, "STAIR (SCHEMATIC)", (mid, Y(wing, (su0 + band0) / 2)), P.text_h_small, "ANN")


def draw_beams(msp, wing):
    for x0, x1, u0, u1 in P.beams():
        poly(msp, [(x0, Y(wing, u0)), (x1, Y(wing, u0)), (x1, Y(wing, u1)), (x0, Y(wing, u1))], "BEAM", close=True)


def draw_columns(msp, wing):
    g = P.grid_x
    for gn, u in P.columns():
        x, y = g[gn], Y(wing, u)
        pts = [(x - P.col_x / 2, y - P.col_u / 2), (x + P.col_x / 2, y - P.col_u / 2),
               (x + P.col_x / 2, y + P.col_u / 2), (x - P.col_x / 2, y + P.col_u / 2)]
        h = msp.add_hatch(color=7, dxfattribs={"layer": "COLUMN"})
        h.set_solid_fill()
        h.paths.add_polyline_path(pts, is_closed=True)
        poly(msp, pts, "COLUMN", close=True)


def draw_grids(msp):
    g = P.grid_x
    y_bot = -P.wing_depth - 1800
    y_top = P.gap + P.wing_depth + 3600
    for n, x in g.items():
        line(msp, (x, y_bot), (x, y_top), "GRID")
        bubble(msp, (x, y_bot - P.bubble_r), str(n))
        bubble(msp, (x, y_top + P.bubble_r), str(n))
    rows_s = [("G", P.u_G), ("H", P.u_H), ("J", P.u_J), ("K", P.u_K), ("L", P.u_L), ("M", P.u_M)]
    rows_n = [("F", P.u_G), ("E", P.u_H), ("D", P.u_J), ("C", P.u_K), ("B", P.u_L), ("A", P.u_M)]
    x_lab = P.slab_x0 - 1500
    for wing, rows in (("S", rows_s), ("N", rows_n)):
        for name, u in rows:
            y = Y(wing, u)
            line(msp, (x_lab, y), (P.slab_x1 + 600, y), "GRID")
            bubble(msp, (x_lab - P.bubble_r, y), name)


def draw_dimensions(msp):
    g = P.grid_x
    xs = [g[i] for i in range(1, 8)]
    y0 = -P.wing_depth - 700
    for a, b in zip(xs[:-1], xs[1:]):
        dim_h(msp, a, b, y0, -P.wing_depth)
    dim_h(msp, P.slab_x0, P.slab_x1, y0 - 700, -P.wing_depth, f"{P.span_x + 2 * P.edge_overhang}")
    xr = P.slab_x1 + 3600
    dim_v(msp, -P.wing_depth, 0, xr, P.slab_x1, f"{P.wing_depth}")
    dim_v(msp, 0, P.gap, xr, P.slab_x1, f"{P.gap}")
    dim_v(msp, P.gap, P.gap + P.wing_depth, xr, P.slab_x1, f"{P.wing_depth}")
    dim_v(msp, -P.wing_depth, P.gap + P.wing_depth, xr + 900, P.slab_x1, f"{2 * P.wing_depth + P.gap}")


# ---------------------------------------------------------- reinforcement
def _xy(b, wing, a, p):
    """(along-axis coordinate a, perpendicular p) -> global (x,y)."""
    return (a, Y(wing, p)) if b.axis == "EW" else (p, Y(wing, a))


def draw_solid_bar(msp, b, wing):
    p, q = _xy(b, wing, b.a0, b.pos), _xy(b, wing, b.a1, b.pos)
    line(msp, p, q, "REINF-BOTTOM")
    for d in b.dots:
        solid_circle(msp, _xy(b, wing, d, b.pos), 0.55 * P.scale, "REINF-DOT")


def draw_u_bar(msp, b, wing):
    """ONE continuous bar: return leg -> U turn -> span (-> second U turn when bent at both ends)."""
    poly(msp, [(x, Y(wing, u)) for x, u in b.pts], "REINF-TOP-U")
    for x, u in b.dots:
        solid_circle(msp, (x, Y(wing, u)), 0.55 * P.scale, "REINF-DOT")


def draw_crank_bar(msp, b, wing):
    poly(msp, [(x, Y(wing, u)) for x, u in b.pts], "REINF-CRANK")


def draw_zone(msp, z, wing):
    """Thin line, outward arrowheads at both ends, circled count with computed check."""
    n_calc = round((z.a1 - z.a0) / z.spacing) + 1
    n = z.n_drawn or n_calc
    if z.axis == "NS":
        p, q = (z.pos, Y(wing, z.a0)), (z.pos, Y(wing, z.a1))
    else:
        p, q = (z.a0, Y(wing, z.pos)), (z.a1, Y(wing, z.pos))
    line(msp, p, q, "ZONE")
    d = (q[0] - p[0], q[1] - p[1])
    arrowhead(msp, p, (-d[0], -d[1]), "ZONE")
    arrowhead(msp, q, d, "ZONE")
    mid = ((p[0] + q[0]) / 2, (p[1] + q[1]) / 2)
    off = 1.6 * P.scale
    if z.axis == "NS":
        text(msp, f"({n})", (mid[0] - off, mid[1]), P.text_h_small, "ZONE-TEXT", rot=90)
    else:
        text(msp, f"({n})", (mid[0], mid[1] + off), P.text_h_small, "ZONE-TEXT")


def draw_tags(msp, tags, wing):
    """Vertical leaders run the full plan height once (wing S call draws both wings); horizontal per wing."""
    for t in tags:
        if t.axis == "EW":
            y = Y(wing, t.pos)
            x_end = P.slab_x1 + 500
            line(msp, (P.slab_x0, y), (x_end + 2600, y), "TAG-LINE")
            text(msp, t.label, (x_end + 100, y + 0.25 * P.text_h), P.text_h_small, "TAG-TEXT", TA.BOTTOM_LEFT)


def draw_vertical_tags(msp, tags):
    y_lo = -P.wing_depth
    y_hi = P.gap + P.wing_depth + 400
    for t in tags:
        if t.axis != "NS":
            continue
        line(msp, (t.pos, y_lo), (t.pos, y_hi + 2400), "TAG-LINE")
        text(msp, t.label, (t.pos - 0.3 * P.text_h, y_hi + 100), P.text_h_small, "TAG-TEXT", TA.LEFT, rot=90)


def draw_reinforcement(msp, bars, zones, tags):
    """ALWAYS the last draw group before save."""
    for wing in ("S", "N"):
        for b in bars:
            {"B": draw_solid_bar, "U": draw_u_bar, "CR": draw_crank_bar}[b.kind](msp, b, wing)
        for z in zones:
            draw_zone(msp, z, wing)
        draw_tags(msp, tags, wing)
    draw_vertical_tags(msp, tags)


def draw_notes_and_title(msp):
    y = -P.wing_depth - 4200
    x = P.slab_x0
    text(msp, "TYPICAL 1ST, 2ND, 3RD & 4TH FLOOR SLAB REINFORCEMENT DETAILS", (x, y), P.text_h * 1.6, "TITLE", TA.LEFT)
    line(msp, (x, y - 0.8 * P.text_h), (x + 26000, y - 0.8 * P.text_h), "TITLE")
    text(msp, f"SCALE 1:{P.scale}", (x, y - 2.6 * P.text_h), P.text_h, "TITLE", TA.LEFT)
    key = ["KEY:  red = straight bar (dot = bar tagged by the nearest layer leader)",
           "      magenta = ONE continuous bar with a U (hairpin) end bent into the support, span carries on and laps;  teal = cranked/lapped bar",
           "      thin line with arrows = distribution zone, (n) = bars in zone = L/s + 1",
           "NOTES: cover 25 mm ASSUMED.  Wing A-F taken as mirror of G-M.  Stair is schematic.",
           "       Unresolved items are listed in the generator report, not drawn."]
    for i, k in enumerate(key):
        text(msp, k, (x, y - (4.6 + 1.9 * i) * P.text_h), P.text_h_small, "NOTES", TA.LEFT)


# ------------------------------------------------------------------ report
def print_report(bars, zones, findings, moved_note=True):
    print("\nGEOMETRY (wing-local, mm)")
    g = P.grid_x
    print("  grids x:", {k: v for k, v in g.items()}, "| slab", P.slab_x0, "..", P.slab_x1)
    print("  opening (x0,x1,u0,u1):", P.opening(), "| stair:", P.stair())
    print("  rows u: G", P.u_G, "H", P.u_H, "J", P.u_J, "K", P.u_K, "L", P.u_L, "M", P.u_M)
    print("\nREINFORCEMENT (per wing): %d bars  [B=%d  U=%d  CR=%d]  %d zone markers" % (
        len(bars), sum(b.kind == "B" for b in bars), sum(b.kind == "U" for b in bars),
        sum(b.kind == "CR" for b in bars), len(zones)))
    print(f"{'kind':5}{'axis':5}{'pos':>8}{'a0':>8}{'a1':>8}  cap   dots")
    for b in bars:
        if b.kind in ("CR", "U"):
            print(f"{b.kind:5}{b.axis:5}{b.pos:8.0f}  len={developed_length(b):6.0f}  pts={[(round(x), round(u)) for x, u in b.pts]}")
        else:
            print(f"{b.kind:5}{b.axis:5}{b.pos:8.0f}{b.a0:8.0f}{b.a1:8.0f}  {str(b.cap):5} {b.dots}")
    print("\nENGINEERING CHECKS")
    for lvl in ("ERROR", "WARN", "INFO"):
        fs = [f for f in findings if f.level == lvl]
        print(f"  {lvl}: {len(fs)}")
        for f in fs:
            if lvl != "INFO" or "ZONE-N" not in f.code:
                print("    ", f)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--inventory", default="inventory_S.json")
    ap.add_argument("--out", default="floor_slab_reinforcement_typical.dxf")
    a = ap.parse_args()
    bars, zones, tags = load_inventory(a.inventory)
    doc = ezdxf.new("R2010", setup=True)
    make_layers(doc)
    msp = doc.modelspace()
    for wing in ("S", "N"):
        draw_slab(msp, wing)
        draw_beams(msp, wing)
        draw_opening_and_stair(msp, wing)
        draw_columns(msp, wing)
    draw_grids(msp)
    draw_dimensions(msp)
    draw_notes_and_title(msp)
    draw_reinforcement(msp, bars, zones, tags)          # LAST
    doc.saveas(a.out)
    findings = run_all(P, bars, zones) + check_text_collisions(TEXT_BOXES)
    print("saved", a.out)
    print_report(bars, zones, findings)
    return 1 if any(f.level == "ERROR" for f in findings) else 0


if __name__ == "__main__":
    sys.exit(main())
