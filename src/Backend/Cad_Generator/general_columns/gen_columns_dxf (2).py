#!/usr/bin/env python3
"""
RC column reinforcement details C1 (200x400) and C2 (400x400 / 300x400)
Elevation + cross-sections, scale 1:30, drawn 1:1 in millimetres.

v2 - engineer-validated revision
  * links: closed rounded loop + two 135-degree hook tails (tail from tangent
    point of the closing corner, exactly 135 deg to the leg), bends derived
    from the former diameter
  * diamond tie is a real closed link with its own 135-degree hooks
  * bar positions derived from the link bends (no overlap bar/link)
  * lap splice: lower bar jogs inward below the joint, runs through joint
    and slab and LAPS the upper bar above the slab; both bars drawn at true
    diameter; lap dimension drawn
  * deterministic geometric checks (CHECKS list) - hard errors raise

Origin (0,0): top of ground slab at the LEFT face of each column elevation.
+X right, +Y up. Clear height 2400 is COMPRESSED to CLEAR_D; each break
represents BREAK_REPRESENTS mm of column.
"""
import math
import sys
import ezdxf
from ezdxf.enums import TextEntityAlignment as TA

# ═══════════════════════════ CONSTANTS ═══════════════════════════════
OUT_DXF = "RC_columns_C1_C2.dxf"
OUT_PNG = "RC_columns_C1_C2_preview.png"

# --- true dimensions READ FROM DRAWING (mm)
CLEAR_TRUE = 2400
JOINT = 300
SLAB = 150
N_STOREYS = 5
FLOOR_NAMES = ["ground flr", "1st flr", "2nd flr", "3rd flr", "4th flr"]

# --- compressed drawing
SEG_LOW = 900
SEG_UP = 900
CLEAR_D = SEG_LOW + SEG_UP
BREAK_REPRESENTS = CLEAR_TRUE - CLEAR_D
PITCH = CLEAR_D + JOINT + SLAB
FOOT = 300
BREAK_AMP_RATIO = 0.20
SLAB_R = 600
SLAB_L = 250

# --- DESIGN INPUTS NOT ON THE SOURCE DRAWING (assumptions - verify!) -----
COVER = 25                  # to outside of link
LINK_D = 8                  # Y8 links
R16 = 8.0
R20 = 10.0
LINK_FORMER_F = 4           # bend former diameter = 4 x link dia (BS 8666 recall - VERIFY)
HOOK_ANGLE = 135            # shown on drawing request
HOOK_TAIL_F = 10            # tail >= 10 x link dia ...
HOOK_TAIL_MIN = 70          # ... and >= 70 mm (BS 8666 recall - VERIFY)
LAP_F = 40                  # lap = 40 x bar dia  (PLACEHOLDER - designer must set per BS 8110 3.12.8)
JOG_SLOPE = 6               # offset bend slope 1:6 (common practice - VERIFY)
H_AGG = 20                  # max aggregate size for spacing check (BS 8110 3.12.11.1: >= hagg+5 or bar dia)
ROOF_HOOK_CLEAR = 45

# --- layout
EXT_OFF = 100
LINK_LEADER_Y = 1350
BAR_LEADER_Y = 850
SEC_GAP = 1000
SEC_Y = 1250
DIM_OFF_BOTTOM = 260
DIM_OFF_RIGHT = 330
LAP_DIM_OFF = 170           # lap dimension line distance left of column face
TEXT_S = 50
TEXT_H = 60
TEXT_T = 90
ARROW = 70
TICK = 40
CHAIN_OFF = 1900
LABEL_X_OFF = 80
HATCH_SCALE = 25

LAYERS = {
    "OUTLINE": (7, 50, "Continuous"), "HATCH-RC": (8, 13, "Continuous"),
    "HATCH-MASONRY": (9, 13, "Continuous"), "HATCH-BLIND": (253, 13, "Continuous"),
    "HATCH-FILL": (32, 13, "Continuous"), "HATCH-EARTH": (34, 13, "Continuous"),
    "REINF": (1, 70, "Continuous"), "DPM": (4, 25, "Continuous"),
    "BREAKLINE": (7, 35, "Continuous"), "DIM": (3, 18, "Continuous"),
    "ANN": (5, 18, "Continuous"), "CENTRELINE": (6, 13, "CENTER"),
    "TITLE": (7, 35, "Continuous"),
}
SQ2 = math.sqrt(2)


# ═══════════════════ DERIVED REINFORCEMENT GEOMETRY ══════════════════
def rc():            # centreline bend radius of a link
    return LINK_FORMER_F * LINK_D / 2 + LINK_D / 2


def hook_tail():
    return max(HOOK_TAIL_F * LINK_D, HOOK_TAIL_MIN)


def side_inset(r):   # bar touching straight leg of the link
    return COVER + LINK_D + r


def corner_inset(r):  # bar nestled in the link corner bend (never inside the link band)
    arc_c = COVER + LINK_D / 2 + rc()
    ri = rc() - LINK_D / 2
    return max(side_inset(r), arc_c - max(ri - r, 0) / SQ2)


def diamond_apex():  # inset of diamond-tie centreline apex: touches main link leg
    return COVER + 1.5 * LINK_D


def diamond_vertex():
    return diamond_apex() - rc() * (SQ2 - 1)


def diamond_bar_inset(r):
    return diamond_apex() + LINK_D / 2 + r


def lap_len(dia):
    return LAP_F * dia


def jog(r_lower, r_upper):
    return r_lower + r_upper          # bars touch in the lap


def storey(W, D, layout, ref, diamond, dimw, dimd, link_label=None):
    return dict(W=W, D=D, layout=layout, ref=ref, diamond=diamond,
                dimw=dimw, dimd=dimd, link_label=link_label)


COLUMNS = [
    dict(name="C1", title="200X400mm COLUMN C1", xe=2600,
         storeys=[storey(200, 400, "6", "6D16", False, "200", "400", "D8-200")
                  for _ in range(N_STOREYS)]),
    dict(name="C2", title="400X400mm COLUMN C2", xe=10600,
         storeys=[storey(400, 400, "4+4", ("4D20", "4D16"), True, "0.400", "0.400")
                  for _ in range(3)]
         + [storey(400, 400, "8", "8D16", True, "0.400", "0.400"),
            storey(300, 400, "6", "6D16", False, "0.300", "0.400")]),
]

GEOM, BREAKS, REINF_ROWS, ANN_LOG, JOINT_RECTS, BAR_PTS, CHECKS = [], [], [], [], [], [], []


def chk(level, msg):
    CHECKS.append((level, msg))


# ═══════════════════════════ GENERIC HELPERS ═════════════════════════
def vsub(a, b): return (a[0] - b[0], a[1] - b[1])
def vadd(a, b): return (a[0] + b[0], a[1] + b[1])
def vmul(a, k): return (a[0] * k, a[1] * k)
def vlen(a): return math.hypot(a[0], a[1])
def vunit(a): n = vlen(a); return (a[0] / n, a[1] / n)
def cross(a, b): return a[0] * b[1] - a[1] * b[0]


def rounded_loop(pts, r):
    """Closed lwpolyline vertices (x,y,0,0,bulge) with every corner filleted by r."""
    out, n = [], len(pts)
    for i in range(n):
        p0, p1, p2 = pts[i - 1], pts[i], pts[(i + 1) % n]
        din, dout = vunit(vsub(p1, p0)), vunit(vsub(p2, p1))
        th = math.acos(max(-1, min(1, din[0] * dout[0] + din[1] * dout[1])))
        t = r * math.tan(th / 2)
        sgn = 1 if cross(din, dout) > 0 else -1
        a = vsub(p1, vmul(din, t))
        b = vadd(p1, vmul(dout, t))
        out.append((a[0], a[1], 0, 0, sgn * math.tan(th / 4)))
        out.append((b[0], b[1], 0, 0, 0))
    return out


def seg_pt_dist(p, a, b):
    ab = vsub(b, a)
    t = max(0, min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / (ab[0] ** 2 + ab[1] ** 2)))
    return vlen(vsub(p, vadd(a, vmul(ab, t))))


def seg_seg_dist(a, b, c, d):
    def ccw(p, q, r):
        return cross(vsub(q, p), vsub(r, p))
    if (ccw(a, b, c) * ccw(a, b, d) < 0) and (ccw(c, d, a) * ccw(c, d, b) < 0):
        return 0.0
    return min(seg_pt_dist(a, c, d), seg_pt_dist(b, c, d), seg_pt_dist(c, a, b), seg_pt_dist(d, a, b))


def line(msp, p0, p1, layer="OUTLINE"):
    return msp.add_line(p0, p1, dxfattribs={"layer": layer})


def poly(msp, pts, layer="OUTLINE", closed=False, width=0):
    e = msp.add_lwpolyline(pts, close=closed, dxfattribs={"layer": layer})
    if width:
        e.dxf.const_width = width
    return e


def text(msp, s, pos, h=TEXT_H, layer="ANN", align=TA.BOTTOM_LEFT, rot=0):
    t = msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
    t.set_placement(pos, align=align)
    return t


def horizontal_break(msp, x0, x1, y, amp, label=""):
    mid, d = (x0 + x1) / 2, amp * 0.6
    poly(msp, [(x0, y), (mid - 2 * d, y), (mid - d, y + amp), (mid + d, y - amp),
               (mid + 2 * d, y), (x1, y)], "BREAKLINE")
    BREAKS.append((label, "bottom/mid edge", "horizontal", f"Y={y:.0f}", f"X {x0:.0f}..{x1:.0f}"))


def vertical_break(msp, x, y0, y1, amp, label=""):
    mid, d = (y0 + y1) / 2, amp * 0.6
    poly(msp, [(x, y0), (x, mid - 2 * d), (x + amp, mid - d), (x - amp, mid + d),
               (x, mid + 2 * d), (x, y1)], "BREAKLINE")
    BREAKS.append((label, "slab end", "vertical", f"X={x:.0f}", f"Y {y0:.0f}..{y1:.0f}"))


def solid_bar(msp, cx, cy, r, layer="REINF"):
    h = msp.add_hatch(color=256, dxfattribs={"layer": layer})
    h.set_solid_fill()
    h.paths.add_polyline_path([(cx - r, cy, 1), (cx + r, cy, 1)], is_closed=True)
    msp.add_circle((cx, cy), r, dxfattribs={"layer": layer})


def hatch_rect(msp, x0, y0, x1, y1, layer, pattern="ANSI31", scale=HATCH_SCALE, angle=0):
    h = msp.add_hatch(color=256, dxfattribs={"layer": layer})
    h.set_pattern_fill(pattern, scale=scale, angle=angle)
    h.paths.add_polyline_path([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], is_closed=True)


def solid_arrow(msp, tip, u, layer="DIM", size=ARROW * 1.3):
    bx, by = tip[0] - u[0] * size, tip[1] - u[1] * size
    nx, ny = -u[1] * size * 0.17, u[0] * size * 0.17
    h = msp.add_hatch(color=256, dxfattribs={"layer": layer})
    h.set_solid_fill()
    h.paths.add_polyline_path([tip, (bx + nx, by + ny), (bx - nx, by - ny)], is_closed=True)


def open_arrow(msp, tip, frm, layer="ANN", size=ARROW):
    dx, dy = tip[0] - frm[0], tip[1] - frm[1]
    n = math.hypot(dx, dy)
    ux, uy = dx / n, dy / n
    bx, by = tip[0] - ux * size, tip[1] - uy * size
    nx, ny = -uy * size * 0.3, ux * size * 0.3
    poly(msp, [tip, (bx + nx, by + ny), (bx - nx, by - ny)], layer, closed=True)


def leader(msp, tip, elbow, tail_x, lines, tag=""):
    open_arrow(msp, tip, elbow)
    poly(msp, [tip, elbow, (tail_x, elbow[1])], "ANN")
    x = min(tail_x, elbow[0])
    text(msp, lines[0], (x + 10, elbow[1] + 15), TEXT_H, "ANN", TA.BOTTOM_LEFT)
    if len(lines) > 1:
        text(msp, lines[1], (x + 10, elbow[1] - 15), TEXT_H, "ANN", TA.TOP_LEFT)
    ANN_LOG.append((tag, round(elbow[1], 1)))


def dim_tick(msp, x, y):
    line(msp, (x - TICK / 2, y - TICK / 2), (x + TICK / 2, y + TICK / 2), "DIM")


def dim_h(msp, x0, x1, y_dim, y_from, s):
    line(msp, (x0, y_from), (x0, y_dim - 30), "DIM")
    line(msp, (x1, y_from), (x1, y_dim - 30), "DIM")
    line(msp, (x0 - 30, y_dim), (x1 + 30, y_dim), "DIM")
    dim_tick(msp, x0, y_dim)
    dim_tick(msp, x1, y_dim)
    text(msp, s, ((x0 + x1) / 2, y_dim + 15), TEXT_S, "DIM", TA.BOTTOM_CENTER)


def dim_v(msp, y0, y1, x_dim, x_from, s):
    line(msp, (x_from, y0), (x_dim + 30, y0), "DIM")
    line(msp, (x_from, y1), (x_dim + 30, y1), "DIM")
    line(msp, (x_dim, y0 - 30), (x_dim, y1 + 30), "DIM")
    dim_tick(msp, x_dim, y0)
    dim_tick(msp, x_dim, y1)
    text(msp, s, (x_dim + 55, (y0 + y1) / 2), TEXT_S, "DIM", TA.MIDDLE_CENTER, rot=90)


# ═══════════════════════════ GEOMETRY ════════════════════════════════
def section_origin(col, i):
    W = col["storeys"][i]["W"]
    return col["xe"] - SEC_GAP - W, i * PITCH + SEC_Y


def section_bars(W, D, layout, diamond):
    def b(x, y, r, d, pos):
        return dict(x=x, y=y, r=r, dia=d, pos=pos)
    if layout == "6":
        c, s = corner_inset(R16), side_inset(R16)
        return [b(c, D - c, R16, "D16", "TL"), b(W - c, D - c, R16, "D16", "TR"),
                b(s, D / 2, R16, "D16", "L"), b(W - s, D / 2, R16, "D16", "R"),
                b(c, c, R16, "D16", "BL"), b(W - c, c, R16, "D16", "BR")]
    cR, cr = (corner_inset(R16), R16) if layout == "8" else (corner_inset(R20), R20)
    cdia = "D16" if layout == "8" else "D20"
    m = diamond_bar_inset(R16) if diamond else side_inset(R16)
    return [b(cR, D - cR, cr, cdia, "TL"), b(W / 2, D - m, R16, "D16", "T"),
            b(W - cR, D - cR, cr, cdia, "TR"), b(m, D / 2, R16, "D16", "L"),
            b(W - m, D / 2, R16, "D16", "R"), b(cR, cR, cr, cdia, "BL"),
            b(W / 2, m, R16, "D16", "B"), b(W - cR, cR, cr, cdia, "BR")]


def elev_bar(col, i):
    """x of the cover-side (upper) bar, and its radius, for storey i."""
    s = col["storeys"][i]
    r = R20 if s["layout"] == "4+4" else R16
    return col["xe"] + corner_inset(r), r


def link_geometry(W, D, diamond):
    """Returns main loop vertices, optional diamond vertices, hook definitions."""
    lx0, ly0 = COVER + LINK_D / 2, COVER + LINK_D / 2
    lx1, ly1 = W - lx0, D - ly0
    main = [(lx0, ly0), (lx1, ly0), (lx1, ly1), (lx0, ly1)]     # CCW, hook at index 3 (TL)
    dia = None
    if diamond:
        v = diamond_vertex()
        dia = [(W / 2, v), (W - v, D / 2), (W / 2, D - v), (v, D / 2)]   # CCW, hook at index 0 (B)
    return main, dia


def hook_tails(poly_pts, k):
    """Two 135-degree hook tails at 90-degree corner k. Tail starts at the
    tangent point on each leg (so the angle to the leg is exactly 135 deg)."""
    c = poly_pts[k]
    n = len(poly_pts)
    a = vunit(vsub(poly_pts[(k + 1) % n], c))
    b = vunit(vsub(poly_pts[(k - 1) % n], c))
    w = vunit(vadd(a, b))
    L = hook_tail()
    tails = []
    for leg in (a, b):
        s = vadd(c, vmul(leg, rc()))
        tails.append((s, vadd(s, vmul(w, L)), leg, w))
    return tails


def hook_angle_deg(leg, w):
    # leg points away from the corner; travelling INTO the corner direction is -leg
    d = -leg[0] * w[0] + -leg[1] * w[1]
    return math.degrees(math.acos(d))


# ═══════════════════════════ LAYERS ══════════════════════════════════
def make_layers(doc):
    for name, (col, lw, lt) in LAYERS.items():
        doc.layers.add(name, color=col, linetype=lt, lineweight=lw)
    doc.header["$INSUNITS"] = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2


# ═══════════════════════════ DRAW: HATCH / OUTLINE ═══════════════════
def draw_hatches(msp, columns):
    for col in columns:
        xe = col["xe"]
        for i, s in enumerate(col["storeys"]):
            jy0 = i * PITCH + CLEAR_D
            jy1 = jy0 + JOINT
            if i == N_STOREYS - 1:
                hatch = "NONE (roof bar hook visible)"
            else:
                hatch_rect(msp, xe, jy0, xe + s["W"], jy1, "HATCH-RC")
                JOINT_RECTS.append((xe, jy0, xe + s["W"], jy1))
                hatch = "ANSI31"
            GEOM.append((f'{col["name"]} S{i} joint', xe, xe + s["W"], jy0, jy1,
                         s["W"], JOINT, hatch, "none"))


def draw_outlines(msp, columns):
    for col in columns:
        xe, st = col["xe"], col["storeys"]
        top = N_STOREYS * PITCH
        line(msp, (xe, -FOOT), (xe, top))
        for i, s in enumerate(st):
            W = s["W"]
            ybot = -FOOT if i == 0 else i * PITCH
            y1 = (i + 1) * PITCH
            line(msp, (xe + W, ybot), (xe + W, y1))
            if i > 0 and st[i - 1]["W"] != W:
                line(msp, (xe + min(W, st[i - 1]["W"]), i * PITCH),
                     (xe + max(W, st[i - 1]["W"]), i * PITCH))
            jy0 = i * PITCH + CLEAR_D
            jy1 = jy0 + JOINT
            line(msp, (xe, jy0), (xe + W, jy0))
            line(msp, (xe, jy1), (xe + W, jy1))
            y0 = i * PITCH
            GEOM.append((f'{col["name"]} S{i} clear lower', xe, xe + W, y0, y0 + SEG_LOW,
                         W, SEG_LOW, "none (bars)", "top (mid-break)"))
            GEOM.append((f'{col["name"]} S{i} clear upper', xe, xe + W, y0 + SEG_LOW, y0 + CLEAR_D,
                         W, SEG_UP, "none (bars)", "bottom (mid-break)"))
        line(msp, (xe, top), (xe + st[-1]["W"], top))
        for f in range(N_STOREYS + 1):
            yf = f * PITCH
            W = st[max(f - 1, 0)]["W"]
            for y in (yf, yf - SLAB):
                line(msp, (xe + W, y), (xe + W + SLAB_R, y))
                line(msp, (xe - SLAB_L, y), (xe, y))
            GEOM.append((f'{col["name"]} slab F{f}', xe - SLAB_L, xe + W + SLAB_R, yf - SLAB, yf,
                         W + SLAB_R + SLAB_L, SLAB, "none", "L,R vertical"))
        for i, s in enumerate(st):
            sx, sy = section_origin(col, i)
            poly(msp, [(sx, sy), (sx + s["W"], sy), (sx + s["W"], sy + s["D"]), (sx, sy + s["D"])],
                 "OUTLINE", closed=True)
            GEOM.append((f'{col["name"]} S{i} section', sx, sx + s["W"], sy, sy + s["D"],
                         s["W"], s["D"], "NONE (reinforced)", "closed"))


def draw_break_lines(msp, columns):
    for col in columns:
        xe, st = col["xe"], col["storeys"]
        for i, s in enumerate(st):
            horizontal_break(msp, xe, xe + s["W"], i * PITCH + SEG_LOW,
                             BREAK_AMP_RATIO * s["W"], f'{col["name"]} S{i} column mid-clear')
        horizontal_break(msp, xe, xe + st[0]["W"], -FOOT, BREAK_AMP_RATIO * st[0]["W"],
                         f'{col["name"]} column foot')
        for f in range(N_STOREYS + 1):
            yf = f * PITCH
            W = st[max(f - 1, 0)]["W"]
            vertical_break(msp, xe + W + SLAB_R, yf - SLAB, yf, BREAK_AMP_RATIO * SLAB,
                           f'{col["name"]} slab F{f} right')
            vertical_break(msp, xe - SLAB_L, yf - SLAB, yf, BREAK_AMP_RATIO * SLAB,
                           f'{col["name"]} slab F{f} left')


# ═══════════════════════════ DIMENSIONS ══════════════════════════════
def lap_dim(msp, col, i):
    """Lap dimension at floor i+1: from slab top up to top of lower bar."""
    bx, r = elev_bar(col, i)
    xe = col["xe"]
    y0 = (i + 1) * PITCH
    L = lap_len(2 * r)
    y1 = y0 + L
    xd = xe - LAP_DIM_OFF
    xb_low = bx + jog(r, r)
    line(msp, (xd - 30, y0), (bx, y0), "DIM")
    line(msp, (xd - 30, y1), (xb_low, y1), "DIM")
    line(msp, (xd, y0), (xd, y1), "DIM")
    solid_arrow(msp, (xd, y0), (0, -1))
    solid_arrow(msp, (xd, y1), (0, 1))
    text(msp, f"LAP {L:.0f} ({LAP_F}D{2 * r:.0f})", (xd - 45, (y0 + y1) / 2), TEXT_S, "DIM",
         TA.MIDDLE_CENTER, rot=90)


def draw_dimensions(msp, columns):
    for col in columns:
        xe, st = col["xe"], col["storeys"]
        for i, s in enumerate(st):
            sx, sy = section_origin(col, i)
            dim_h(msp, sx, sx + s["W"], sy - DIM_OFF_BOTTOM, sy - 10, s["dimw"])
            dim_v(msp, sy, sy + s["D"], sx + s["W"] + DIM_OFF_RIGHT, sx + s["W"] + 10, s["dimd"])
        xd = xe + CHAIN_OFF
        spans = [(-SLAB, 0, "0.150")]
        for i in range(N_STOREYS):
            y0 = i * PITCH
            spans += [(y0, y0 + CLEAR_D, "2.400"),
                      (y0 + CLEAR_D, y0 + CLEAR_D + JOINT, "0.300"),
                      (y0 + CLEAR_D + JOINT, y0 + PITCH, "0.150")]
        line(msp, (xd, spans[0][0]), (xd, spans[-1][1]), "DIM")
        dim_tick(msp, xd, spans[0][0])
        for a, b, s in spans:
            dim_tick(msp, xd, b)
            text(msp, s, (xd - 55, (a + b) / 2), TEXT_S, "DIM", TA.MIDDLE_CENTER, rot=90)
        for i, s in enumerate(st):
            y0 = i * PITCH
            xl = xe + s["W"] + EXT_OFF
            line(msp, (xl, y0), (xl, y0 + CLEAR_D), "DIM")
            solid_arrow(msp, (xl, y0), (0, -1))
            solid_arrow(msp, (xl, y0 + CLEAR_D), (0, 1))
        for i in range(N_STOREYS - 1):          # lap at each intermediate floor
            lap_dim(msp, col, i)


# ═══════════════════════════ ANNOTATIONS ═════════════════════════════
def draw_annotations(msp, columns):
    for col in columns:
        xe, st = col["xe"], col["storeys"]
        nm = col["name"]
        for i, s in enumerate(st):
            y0 = i * PITCH
            W, D = s["W"], s["D"]
            sx, sy = section_origin(col, i)
            for b in section_bars(W, D, s["layout"], s["diamond"]):
                xc = min(max(b["x"], 50), W - 50)
                p = b["pos"]
                if p in ("TL", "T", "TR"):
                    text(msp, b["dia"], (sx + xc, sy + D + 30), TEXT_S, "ANN", TA.BOTTOM_CENTER)
                elif p in ("BL", "B", "BR"):
                    text(msp, b["dia"], (sx + xc, sy - 30), TEXT_S, "ANN", TA.TOP_CENTER)
                elif p == "L":
                    text(msp, b["dia"], (sx - 30, sy + D / 2), TEXT_S, "ANN", TA.MIDDLE_RIGHT)
                else:
                    text(msp, b["dia"], (sx + W + 30, sy + D / 2), TEXT_S, "ANN", TA.MIDDLE_LEFT)
            main, dia = link_geometry(W, D, s["diamond"])
            if s["link_label"]:                        # tip on left leg, between bars
                yy = sy + 0.28 * D
                leader(msp, (sx + main[0][0], yy), (sx - 100, yy), sx - 400, [s["link_label"]],
                       f"{nm} S{i} link")
            if i == 0:                                 # hook note, from end of tail B
                tails = hook_tails(main, 3)
                tb = tails[1][1]
                yy = sy + tb[1]
                leader(msp, (sx + tb[0], yy), (sx - 100, yy), sx - 560,
                       [f"{HOOK_ANGLE} DEG HOOK", f"TAIL {hook_tail():.0f} (10D)"], f"{nm} S{i} hook")
            bx, r = elev_bar(col, i)
            tip = (bx, y0 + BAR_LEADER_Y)
            ref = s["ref"] if isinstance(s["ref"], tuple) else (s["ref"],)
            leader(msp, tip, (bx - 200, tip[1] + 100), xe - 1100, list(ref), f"{nm} S{i} bars")
            xl = xe + W + EXT_OFF
            tip = (xl, y0 + LINK_LEADER_Y)
            leader(msp, tip, (xl + 200, tip[1] + 100), xl + 200, ["14 Y8-200"], f"{nm} S{i} links")
        xlab = xe + 400 + SLAB_R + LABEL_X_OFF
        for f, nmf in enumerate(FLOOR_NAMES):
            yf = f * PITCH
            text(msp, nmf, (xlab, yf + 15), TEXT_H, "ANN", TA.BOTTOM_LEFT)
            line(msp, (xlab, yf + 5), (xlab + len(nmf) * TEXT_H * 0.62, yf + 5), "ANN")
            ANN_LOG.append((f"{nm} {nmf}", yf + 15))
        top = N_STOREYS * PITCH
        text(msp, "ROOF BEAM", (xlab, top + 15), TEXT_H, "ANN", TA.BOTTOM_LEFT)
        line(msp, (xlab, top + 5), (xlab + 9 * TEXT_H * 0.62, top + 5), "ANN")
        ANN_LOG.append((f"{nm} roof", top + 15))


def draw_title(msp, columns):
    for col in columns:
        xe = col["xe"]
        y = -1100
        text(msp, col["title"], (xe - 800, y), TEXT_T, "TITLE", TA.BOTTOM_LEFT)
        line(msp, (xe - 800, y - 12), (xe - 800 + len(col["title"]) * TEXT_T * 0.66, y - 12), "TITLE")
        text(msp, "Scale 1:30", (xe - 800, y - 160), TEXT_T, "TITLE", TA.BOTTOM_LEFT)
        line(msp, (xe - 800, y - 172), (xe - 800 + 10 * TEXT_T * 0.66, y - 172), "TITLE")
        text(msp, f"NOTE: CLEAR HEIGHT 2400 SHOWN COMPRESSED. EACH BREAK = {BREAK_REPRESENTS} mm OF COLUMN.",
             (xe - 800, y - 330), TEXT_S, "ANN", TA.BOTTOM_LEFT)
        text(msp, f"LAP {LAP_F}D, COVER {COVER}, HOOK TAIL 10D = ASSUMED - VERIFY BEFORE ISSUE",
             (xe - 800, y - 430), TEXT_S, "ANN", TA.BOTTOM_LEFT)
        text(msp, "LAP: UPPER BAR (OUTER) STARTS AT SLAB TOP; LOWER BAR JOGS IN BELOW JOINT SOFFIT (INNER)",
             (xe - 800, y - 530), TEXT_S, "ANN", TA.BOTTOM_LEFT)


# ═══════════════════════════ REINFORCEMENT (LAST) ════════════════════
def column_bar_polylines(col, i):
    """Elevation bar of storey i. Starts at slab top (lap start) or foundation,
    jogs inward just below the joint soffit, passes joint+slab, and ends one
    LAP above the next slab top (or hooks into the roof beam)."""
    st = col["storeys"]
    xe = col["xe"]
    bx, r = elev_bar(col, i)
    y0 = i * PITCH
    jg = jog(r, r)
    sl = jg * JOG_SLOPE
    start = -FOOT + 20 if i == 0 else y0
    yj = y0 + CLEAR_D
    pts = [(bx, start), (bx, yj - sl), (bx + jg, yj)]
    if i == N_STOREYS - 1:
        ytop = (i + 1) * PITCH - COVER
        pts += [(bx + jg, ytop), (xe + st[i]["W"] - ROOF_HOOK_CLEAR, ytop)]
    else:
        pts += [(bx + jg, (i + 1) * PITCH + lap_len(2 * r))]
    return pts, r, sl


def bar_strip(msp, pts, r):
    """Bar in elevation at TRUE diameter: both edges + centreline, so two
    touching lapped bars read as two separate strips."""
    from ezdxf.math import offset_vertices_2d
    for off in (r, -r):
        edge = [(v.x, v.y) for v in offset_vertices_2d(pts, off, closed=False)]
        msp.add_lwpolyline(edge, dxfattribs={"layer": "REINF", "lineweight": 25})
    msp.add_lwpolyline(pts, dxfattribs={"layer": "CENTRELINE", "lineweight": 13})


def draw_links_section(msp, sx, sy, W, D, diamond, rows, tag):
    main, dia = link_geometry(W, D, diamond)
    ws = lambda p: (sx + p[0], sy + p[1])
    loops = [(main, 3)] + ([(dia, 0)] if dia else [])
    for pts, k in loops:
        wpts = [ws(p) for p in pts]
        v = rounded_loop(wpts, rc())
        e = msp.add_lwpolyline(v, format="xyseb", close=True, dxfattribs={"layer": "REINF"})
        e.dxf.const_width = LINK_D
        for (s0, s1, leg, w) in hook_tails(wpts, k):
            poly(msp, [s0, s1], "REINF", width=LINK_D)
            rows.append((tag, "hook tail", f"{hook_angle_deg(leg, w):.1f} deg",
                         f"{vlen(vsub(s1, s0)):.0f} mm", "", "", ""))
    return main, dia


def draw_reinforcement(msp, columns):
    for col in columns:
        xe, st = col["xe"], col["storeys"]
        for i, s in enumerate(st):
            W, D = s["W"], s["D"]
            tag = f'{col["name"]} S{i}'
            pts, r, sl = column_bar_polylines(col, i)
            bar_strip(msp, pts, r)
            BAR_PTS.append(pts)
            sx, sy = section_origin(col, i)
            draw_links_section(msp, sx, sy, W, D, s["diamond"], REINF_ROWS, tag)
            bars = section_bars(W, D, s["layout"], s["diamond"])
            for b in bars:
                solid_bar(msp, sx + b["x"], sy + b["y"], b["r"])
            ref = s["ref"] if isinstance(s["ref"], str) else "/".join(s["ref"])
            REINF_ROWS.append((tag, ref, "long. bars in section",
                               sorted({round(sy + b["y"], 1) for b in bars}),
                               sorted({round(sx + b["x"], 1) for b in bars}),
                               sorted({b["r"] for b in bars}), ref))
            REINF_ROWS.append((tag, "elev. bar", f"jog {jog(r, r):.0f} over {sl:.0f}",
                               f"{pts[0][1]:.0f}..{pts[-1][1]:.0f}",
                               f"{pts[0][0]:.0f}->{pts[2][0]:.0f}", f"w={2 * r:.0f}", ref))


# ═══════════════════════════ ENGINEERING CHECKS ══════════════════════
def check_all(columns):
    chk("INFO", f"link bend: former {LINK_FORMER_F}D={LINK_FORMER_F * LINK_D}, centreline radius {rc():.1f}; "
                f"hook {HOOK_ANGLE} deg, tail {hook_tail():.0f}")
    for col in columns:
        for i, s in enumerate(col["storeys"]):
            tag = f'{col["name"]} S{i}'
            W, D = s["W"], s["D"]
            bars = section_bars(W, D, s["layout"], s["diamond"])
            main, dia = link_geometry(W, D, s["diamond"])
            # cover vs bar size, cover to link vs bar
            for b in bars:
                if COVER < 2 * b["r"]:
                    chk("WARN", f"{tag} cover {COVER} < bar dia {2 * b['r']:.0f} (BS 8110 nominal cover >= bar size)")
            # bars inside the link band
            for b in bars:
                edge_in = min(b["x"], W - b["x"], b["y"], D - b["y"]) - b["r"]
                if edge_in < COVER + LINK_D - 1e-6:
                    chk("ERROR", f"{tag} bar {b['pos']} edge {edge_in:.1f} inside link band ({COVER + LINK_D})")
            # clear spacing between bars
            need = max(max(2 * b["r"] for b in bars), H_AGG + 5)
            for a in range(len(bars)):
                for c in range(a + 1, len(bars)):
                    d = math.hypot(bars[a]["x"] - bars[c]["x"], bars[a]["y"] - bars[c]["y"]) - bars[a]["r"] - bars[c]["r"]
                    if d < -1e-6:
                        chk("ERROR", f"{tag} bars {bars[a]['pos']}/{bars[c]['pos']} overlap")
                    elif d < need and min(abs(bars[a]['x'] - bars[c]['x']), abs(bars[a]['y'] - bars[c]['y'])) < 2 * need:
                        # only report neighbours on the same face
                        same_face = (abs(bars[a]['x'] - bars[c]['x']) < 1 or abs(bars[a]['y'] - bars[c]['y']) < 1)
                        if same_face:
                            chk("WARN", f"{tag} clear gap {bars[a]['pos']}-{bars[c]['pos']} = {d:.0f} < {need:.0f}")
            # hooks: angle, tail inside core, clearance to bars
            if dia:   # unsupported: hook geometry exists only for 90-degree vertices
                a = vunit(vsub(dia[1], dia[0]))
                b = vunit(vsub(dia[3], dia[0]))
                ang = math.degrees(math.acos(max(-1, min(1, a[0] * b[0] + a[1] * b[1]))))
                if abs(ang - 90) > 1:
                    chk("ERROR", f"{tag} UNSUPPORTED: diamond tie vertex angle {ang:.1f} deg (W={W}, D={D}); "
                                 f"135-deg hook geometry implemented for square diamond (W=D) only")
                # diamond edges must clear every bar they do not wrap
                for bb in bars:
                    if bb["pos"] in ("TL", "TR", "BL", "BR"):
                        dmin = min(seg_pt_dist((bb["x"], bb["y"]), dia[q], dia[(q + 1) % 4]) for q in range(4))
                        if dmin < bb["r"] + LINK_D / 2 - 0.5:
                            chk("ERROR", f"{tag} diamond tie crosses corner bar {bb['pos']} (dist {dmin:.1f})")
            for pts, k, name in [(main, 3, "main")] + ([(dia, 0, "diamond")] if dia else []):
                if name == "diamond" and abs(ang - 90) > 1:
                    continue
                for (s0, s1, leg, w) in hook_tails(pts, k):
                    ang = hook_angle_deg(leg, w)
                    if abs(ang - HOOK_ANGLE) > 0.01:
                        chk("ERROR", f"{tag} {name} hook angle {ang:.2f} != {HOOK_ANGLE}")
                    for p in (s1,):      # free end must be in the core; start sits on the link
                        if not (COVER + LINK_D < p[0] < W - COVER - LINK_D and COVER + LINK_D < p[1] < D - COVER - LINK_D):
                            chk("ERROR", f"{tag} {name} hook tail leaves the core at {p[0]:.0f},{p[1]:.0f}")
                    if name == "main" and dia:      # hook tail must not cross the diamond tie
                        for q in range(4):
                            dd = seg_seg_dist(s0, s1, dia[q], dia[(q + 1) % 4])
                            if dd < LINK_D - 0.5:
                                chk("ERROR", f"{tag} main hook tail crosses diamond tie (dist {dd:.1f})")
                                break
                    for b in bars:
                        d = seg_pt_dist((b["x"], b["y"]), s0, s1)
                        if d < b["r"] + LINK_D / 2 - 0.5:
                            chk("ERROR", f"{tag} {name} hook tail hits bar {b['pos']} (dist {d:.1f})")
        # lap / jog checks
        for i in range(N_STOREYS - 1):
            bx, r = elev_bar(col, i)
            L = lap_len(2 * r)
            if L > SEG_LOW:
                chk("ERROR", f'{col["name"]} S{i} lap {L:.0f} exceeds drawn segment {SEG_LOW} (collides with break)')
            if jog(r, r) * JOG_SLOPE > CLEAR_D:
                chk("ERROR", f'{col["name"]} S{i} jog slope length exceeds storey')
            wl, wu = col["storeys"][i]["W"], col["storeys"][i + 1]["W"]
            if wu < wl:
                chk("INFO", f'{col["name"]} floor {i + 1}: section reduces {wl}->{wu}; lap/offset bars follow the upper (smaller) face on the left only')
    ys = {}
    for t, y in ANN_LOG:
        ys.setdefault((t.split()[0], y), []).append(t)
    for k, v in ys.items():
        if len(v) > 1:
            chk("ERROR", f"annotation Y collision {k}: {v}")
    # joint hatch vs bars
    for pts in BAR_PTS:
        for (x, y) in pts:
            for (a, b, c, d) in JOINT_RECTS:
                if a < x < c and b < y < d:
                    chk("ERROR", f"bar point ({x:.0f},{y:.0f}) inside a hatched joint")
    chk("WARN", "14 Y8-200 : 14 links @200 = 13 gaps = 2600 > 2400 clear height; confirm count includes links in joints")
    return [m for l, m in CHECKS if l == "ERROR"]


def print_audit():
    print("\nGEOMETRY TABLE")
    print(f'{"Name":<22}{"X0":>8}{"X1":>8}{"Y0":>8}{"Y1":>8}{"W":>7}{"H":>7}  {"Hatch":<28}Break edges')
    for r in GEOM:
        print(f"{r[0]:<22}{r[1]:>8.0f}{r[2]:>8.0f}{r[3]:>8.0f}{r[4]:>8.0f}{r[5]:>7.0f}{r[6]:>7.0f}  {r[7]:<28}{r[8]}")
    print("\nBREAK LINE TABLE")
    for r in BREAKS:
        print(f"{r[0]:<30}{r[1]:<18}{r[2]:<12}{r[3]:<12}{r[4]}")
    print("\nREINFORCEMENT TABLE")
    for r in REINF_ROWS:
        print(f"{r[0]:<8}{str(r[1]):<14}{str(r[2]):<26}{str(r[3]):<26}{str(r[4]):<26}{str(r[5]):<10}{r[6]}")
    print("\nCHECKS")
    for l, m in CHECKS:
        print(f"[{l}] {m}")


# ═══════════════════════════ PREVIEW ═════════════════════════════════
def render_preview(doc, path, window=None, size=(22, 20), dpi=110):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from ezdxf.addons.drawing import RenderContext, Frontend
    from ezdxf.addons.drawing.config import Configuration, BackgroundPolicy, ColorPolicy
    from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
    fig = plt.figure(figsize=size)
    ax = fig.add_axes([0, 0, 1, 1])
    cfg = Configuration(background_policy=BackgroundPolicy.WHITE, color_policy=ColorPolicy.COLOR)
    Frontend(RenderContext(doc), MatplotlibBackend(ax), config=cfg).draw_layout(doc.modelspace(), finalize=True)
    if window:
        ax.set_xlim(window[0], window[2])
        ax.set_ylim(window[1], window[3])
    fig.savefig(path, dpi=dpi, facecolor="white")
    plt.close(fig)


def build(columns=None, out=OUT_DXF):
    global COLUMNS
    if columns is not None:
        COLUMNS = columns
    for lst in (GEOM, BREAKS, REINF_ROWS, ANN_LOG, JOINT_RECTS, BAR_PTS, CHECKS):
        lst.clear()
    doc = ezdxf.new("R2010", setup=True)
    make_layers(doc)
    msp = doc.modelspace()
    draw_hatches(msp, COLUMNS)
    draw_outlines(msp, COLUMNS)
    draw_break_lines(msp, COLUMNS)
    draw_dimensions(msp, COLUMNS)
    draw_annotations(msp, COLUMNS)
    draw_title(msp, COLUMNS)
    draw_reinforcement(msp, COLUMNS)           # LAST
    errs = check_all(COLUMNS)
    doc.saveas(out)
    return doc, errs


def main():
    doc, errs = build()
    print_audit()
    print("\nSELF-CHECK:", "PASS" if not errs else errs)
    print("saved", OUT_DXF)
    try:
        render_preview(doc, OUT_PNG)
        for col in COLUMNS:
            xe = col["xe"]
            render_preview(doc, f"RC_{col['name']}_zoom_section.png",
                           (xe - 1900, 1000, xe - 300, 2000), (12, 8), 110)
            render_preview(doc, f"RC_{col['name']}_zoom_lap.png",
                           (xe - 600, 1500, xe + 900, 3300), (9, 11), 110)
        print("previews saved")
    except Exception as e:
        print("preview failed:", e)
    if errs:
        sys.exit(1)


if __name__ == "__main__":
    main()
