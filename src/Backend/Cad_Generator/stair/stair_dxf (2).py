#!/usr/bin/env python3
"""
Typical RC dog-leg staircase section (scale 1:25, units mm) - ground to 4th floor.
Generated from two reference sheets. Origin: X=0 left face of floor slabs / floor
downstand; Y=0 ground-floor FFL. Up = +Y, right = +X.
Run:  python3 stair_dxf.py   -> stair_section.dxf (+ geometry audit on stdout)
"""
import math
import ezdxf
from ezdxf.enums import TextEntityAlignment
from shapely.geometry import Polygon, box
from shapely.ops import unary_union

OUT_DXF = "stair_section.dxf"

# ---------------------------------------------------------------- DIMENSIONS
H_FLOOR      = 2850.0          # floor-to-floor (ref: 2.850)
N_RISERS     = 9               # ASSUMED (counted from sheet) -> 8 treads
FLIGHT_RUN   = 2200.0          # ref: 2.200  (8 treads x 275)
LANDING_RUN  = 1200.0          # ref: 1.200  (flight end -> inner wall face)
FLOOR_W      = 1000.0          # ref: 1.000 (partly cut off on sheet 2)
SLAB_T       = 150.0           # ref: D.O.S 150
WAIST        = 150.0           # ref: WAIST - 150
DS_W         = 250.0           # ref: D.O.S 250 (ASSUMED = downstand width)
DS_BELOW     = 300.0           # ref: 0.300 below slab soffit (150+300+2400=2850)
CLEAR_BELOW  = 2400.0          # ref: 2.400
WALL_T       = 200.0           # ASSUMED wall thickness (two lines at right)
COVER        = 25.0            # ASSUMED (suspended slab, not stated)
FOOT_CH      = 150.0           # ref: 0.150 horizontal chamfer
FOOT_BASE_W  = 800.0           # ref: 0.800
FOOT_H       = 150.0           # ref: 0.150 vertical
GFLR_T       = 150.0           # ref: 0.150 ground floor strip
BREAK_H      = 400.0           # ASSUMED height of compressed band
BREAK_AMP    = 45.0
N_STOREYS    = 4               # ground->1st ... 3rd->4th
LANDING_FRAC = 0.5             # ASSUMED: mid-landing at this fraction of floor height

X_FOOT0      = 400.0           # ASSUMED footing top-left
X_GSTRIP_END = 600.0           # ASSUMED upstand left face
X_BREAK_G    = 0.0             # vertical break, ground strip

# derived values (X_*, RISE, TREAD, SIN/COS, BANDS ...) are set by _derive() in part 3
# bar sizes / symbols
DOT_R   = 12.0     # plotted dot radius (true Y10 r=5; exaggerated for 1:25)
DOT_STEP = 200.0   # ASSUMED distribution bar spacing (not labelled)
TXT_H    = 75.0
LEAD_TXT_GAP = 30.0

def ytop(k):  return k * H_FLOOR             # top of floor k (k=0..4)
def ylan(k):  return k * H_FLOOR - H_FLIGHT  # landing top, storey k (1..4)

# ------------------------------------------------------------------ LAYERS
LAYERS = {  # name: (aci colour, lineweight 1/100mm, linetype)
    "OUTLINE":       (7, 50, "CONTINUOUS"),
    "HATCH-RC":      (8, 13, "CONTINUOUS"),
    "HATCH-MASONRY": (9, 13, "CONTINUOUS"),
    "HATCH-BLIND":   (253, 13, "CONTINUOUS"),
    "HATCH-FILL":    (32, 13, "CONTINUOUS"),
    "HATCH-EARTH":   (34, 13, "CONTINUOUS"),
    "REINF":         (1, 35, "CONTINUOUS"),
    "DPM":           (4, 13, "CONTINUOUS"),
    "BREAKLINE":     (7, 35, "CONTINUOUS"),
    "WALL":          (7, 25, "CONTINUOUS"),
    "DIM":           (3, 13, "CONTINUOUS"),
    "ANN":           (2, 13, "CONTINUOUS"),
    "CENTRELINE":    (5, 13, "CENTER"),
    "TITLE":         (7, 35, "CONTINUOUS"),
}

def make_layers(doc):
    doc.header["$INSUNITS"] = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2
    for name, (col, lw, lt) in LAYERS.items():
        doc.layers.add(name, color=col, lineweight=lw, linetype=lt)

# ----------------------------------------------------------------- HELPERS
def line(msp, p, q, layer, lw=None):
    a = {"layer": layer}
    if lw: a["lineweight"] = lw
    return msp.add_line(p, q, dxfattribs=a)

def poly(msp, pts, layer, closed=False, lw=None):
    a = {"layer": layer}
    if lw: a["lineweight"] = lw
    return msp.add_lwpolyline(pts, close=closed, dxfattribs=a)

def text(msp, s, pos, h=TXT_H, rot=0.0, layer="ANN", align=TextEntityAlignment.LEFT):
    t = msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
    t.set_placement(pos, align=align)
    return t

def solid_bar(msp, cx, cy, radius, layer="REINF"):
    h = msp.add_hatch(color=1, dxfattribs={"layer": layer})
    h.set_solid_fill()
    h.paths.add_edge_path().add_arc((cx, cy), radius, 0, 360)
    return h

def horizontal_break(msp, x0, x1, y, amp, layer="BREAKLINE"):
    """single Z polyline at constant y, replaces a horizontal edge"""
    mid, d = (x0 + x1) / 2.0, amp * 0.6
    pts = [(x0, y), (mid - d, y), (mid - d * 0.3, y + amp),
           (mid + d * 0.3, y - amp), (mid + d, y), (x1, y)]
    return poly(msp, pts, layer)

def vertical_break(msp, x, y0, y1, amp, layer="BREAKLINE"):
    mid, d = (y0 + y1) / 2.0, amp * 0.6
    pts = [(x, y0), (x, mid - d), (x + amp, mid - d * 0.3),
           (x - amp, mid + d * 0.3), (x, mid + d), (x, y1)]
    return poly(msp, pts, layer)

def leader(msp, tip, elbow, tail_y, lines, side="right", h=TXT_H):
    """arrow tip on element -> elbow -> horizontal tail (underline) -> text"""
    tail_len = max(len(s) for s in lines) * h * 0.78 + 2 * LEAD_TXT_GAP
    sgn = 1 if side == "right" else -1
    ex = elbow[0]
    tail_end = (ex + sgn * tail_len, tail_y)
    poly(msp, [tip, (ex, tail_y), tail_end], "ANN")
    # arrowhead (closed small triangle) at tip
    ang = math.atan2(elbow[1] - tip[1], elbow[0] - tip[0]) if elbow != tip else 0
    a = 60.0
    l = [(tip[0] + a * math.cos(ang + 0.28), tip[1] + a * math.sin(ang + 0.28)),
         (tip[0] + a * math.cos(ang - 0.28), tip[1] + a * math.sin(ang - 0.28))]
    poly(msp, [tip, l[0], l[1]], "ANN", closed=True)
    tx0 = (ex + LEAD_TXT_GAP) if side == 'right' else (tail_end[0] + LEAD_TXT_GAP)
    LABEL_RECTS.append((lines[0], tx0, tail_y, tx0 + max(len(t) for t in lines) * h * 0.78,
                        tail_y + LEAD_TXT_GAP + len(lines) * h * 1.3))
    for i, s in enumerate(lines):
        y = tail_y + LEAD_TXT_GAP + (len(lines) - 1 - i) * h * 1.3
        if side == "right":
            text(msp, s, (ex + LEAD_TXT_GAP, y), h)
        else:
            text(msp, s, (tail_end[0] + LEAD_TXT_GAP, y), h)

def clip_seg_bands(p, q, bands):
    """clip segment p-q removing parts with y inside any (ylo,yhi) band"""
    segs = [(p, q)]
    for lo, hi in bands:
        out = []
        for a, b in segs:
            ya, yb = a[1], b[1]
            if max(ya, yb) <= lo or min(ya, yb) >= hi:
                out.append((a, b)); continue
            if abs(yb - ya) < 1e-9:      # horizontal inside band -> dropped
                continue
            def at(y):
                t = (y - ya) / (yb - ya)
                return (a[0] + t * (b[0] - a[0]), y)
            cuts = sorted([0.0, 1.0] + [t for t in
                          [(lo - ya) / (yb - ya), (hi - ya) / (yb - ya)] if 0 < t < 1])
            for t0, t1 in zip(cuts[:-1], cuts[1:]):
                tm = (t0 + t1) / 2
                ym = ya + tm * (yb - ya)
                if not (lo < ym < hi):
                    out.append(((a[0] + t0 * (b[0] - a[0]), ya + t0 * (yb - ya)),
                                (a[0] + t1 * (b[0] - a[0]), ya + t1 * (yb - ya))))
        segs = out
    return segs

def in_bands(y, bands, pad=0.0):
    return any(lo - pad < y < hi + pad for lo, hi in bands)

# ----------------------------------------------------------- FLIGHT GEOMETRY
# WAIST is the perpendicular thickness between the SOFFIT and the ROOT LINE
# (line through the inner/concave corners of the steps), NOT the nosing line.
def _derive():
    g = globals()
    g["H_FLIGHT"] = H_FLOOR * LANDING_FRAC
    g["N_TREADS"] = N_RISERS - 1
    g["RISE"] = H_FLIGHT / N_RISERS
    g["TREAD"] = FLIGHT_RUN / N_TREADS
    g["X_SLAB0"], g["X_SLAB1"] = 0.0, FLOOR_W
    g["X_F0"] = FLOOR_W
    g["X_F1"] = FLOOR_W + FLIGHT_RUN
    g["X_WALL_IN"] = X_F1 + LANDING_RUN
    g["X_WALL_OUT"] = X_WALL_IN + WALL_T
    g["X_LAND_END"] = X_WALL_OUT
    L = math.hypot(RISE, TREAD)
    g["SIN"], g["COS"], g["SLOPE"] = RISE / L, TREAD / L, RISE / TREAD
    g["BAR_OFF"] = COVER + 6.0
    g["BANDS"] = [band_for(k) for k in range(2, N_STOREYS + 1)]
    g["Y_WALL0"] = -GFLR_T - FOOT_H
    g["Y_WALL1"] = ytop(N_STOREYS) + 300.0

def configure(**kw):
    """override any input constant, then recompute everything derived"""
    for k, v in kw.items():
        if k not in globals():
            raise KeyError(f"unknown parameter {k}")
        globals()[k] = v
    _derive()
    REINF_ROWS.clear(); BAR_SEGS.clear(); BAR_GEOMS.clear(); LABEL_RECTS.clear()

def u_root0(k):  return (X_F0, ytop(k) - RISE)           # root of riser 1
def d_root0(k):  return (X_F1, ylan(k) - RISE)           # root of riser 1

def u_soffit_y(x, k):
    xr, yr = u_root0(k)
    return (yr - WAIST * COS) - SLOPE * (x - (xr - WAIST * SIN))

def d_soffit_y(x, k):
    xr, yr = d_root0(k)
    return (yr - WAIST * COS) + SLOPE * (x - (xr + WAIST * SIN))

def u_soffit_x_at(y, k):
    xr, yr = u_root0(k)
    return (xr - WAIST * SIN) + ((yr - WAIST * COS) - y) / SLOPE

def d_soffit_x_at(y, k):
    xr, yr = d_root0(k)
    return (xr + WAIST * SIN) + (y - (yr - WAIST * COS)) / SLOPE

def flight_u(k):
    """flight descending to the right from floor k to landing k"""
    yt, yl = ytop(k), ylan(k)
    xk = u_soffit_x_at(yt - SLAB_T, k)      # knuckle with floor-slab soffit
    xr = u_soffit_x_at(yl - SLAB_T, k)      # knuckle with landing soffit
    pts = [(xk, yt), (X_F0, yt)]
    for i in range(1, N_RISERS + 1):
        x = X_F0 + (i - 1) * TREAD
        pts += [(x, yt - (i - 1) * RISE), (x, yt - i * RISE)]
        if i < N_RISERS:
            pts.append((x + TREAD, yt - i * RISE))
    pts += [(X_F1 + 60, yl), (X_F1 + 60, yl - SLAB_T), (xr, yl - SLAB_T), (xk, yt - SLAB_T)]
    return Polygon(pts)

def flight_d(k):
    """flight descending to the left from landing k to floor k-1"""
    yl, yb = ylan(k), ytop(k - 1)
    xk = d_soffit_x_at(yb - SLAB_T, k)
    xr = d_soffit_x_at(yl - SLAB_T, k)
    pts = [(max(xr, X_F1) + 60, yl), (X_F1, yl)]
    for i in range(1, N_RISERS + 1):
        x = X_F1 - (i - 1) * TREAD
        pts += [(x, yl - (i - 1) * RISE), (x, yl - i * RISE)]
        if i < N_RISERS:
            pts.append((x - TREAD, yl - i * RISE))
    pts += [(X_F0 - 100, yb), (X_F0 - 100, yb - SLAB_T), (xk, yb - SLAB_T),
            (xr, yl - SLAB_T), (max(xr, X_F1) + 60, yl - SLAB_T)]
    return Polygon(pts)

def floor_slab(k):
    yt = ytop(k)
    return unary_union([box(X_SLAB0, yt - SLAB_T, X_SLAB1, yt),
                        box(X_SLAB0, yt - SLAB_T - DS_BELOW, DS_W, yt - SLAB_T)])

def landing(k):
    yl = ylan(k)
    return box(X_F1, yl - SLAB_T, X_LAND_END, yl)

def foot_block():
    return box(X_GSTRIP_END, -GFLR_T, X_F0, 0.0)

def ground_strip():
    return box(X_BREAK_G, -GFLR_T, X_GSTRIP_END, 0.0)

def footing_poly():
    return [(X_FOOT0, -GFLR_T), (X_FOOT0 + FOOT_CH, -GFLR_T - FOOT_H),
            (X_FOOT0 + FOOT_CH + FOOT_BASE_W, -GFLR_T - FOOT_H),
            (X_FOOT0 + 2 * FOOT_CH + FOOT_BASE_W, -GFLR_T)]

def band_for(k):
    """compressed band on the lower flight of storey k (k>=2)"""
    yc = ytop(k - 1) + (ylan(k) - ytop(k - 1)) / 2.0
    return (yc - BREAK_H / 2, yc + BREAK_H / 2)


def stair_body():
    parts = [foot_block()]
    for k in range(1, N_STOREYS + 1):
        parts += [floor_slab(k), flight_u(k), flight_d(k), landing(k)]
    u = unary_union([p.buffer(0.01, join_style=2) for p in parts]).buffer(-0.01, join_style=2)
    return u.simplify(9.0, preserve_topology=True)   # drops <9 mm knuckle slivers (R-T mismatch)

# ----------------------------------------------------------------- DRAWING
def polys_of(g):
    return list(g.geoms) if g.geom_type == "MultiPolygon" else [g]

def draw_outlines(msp, body):
    for pg in polys_of(body):
        pts = list(pg.exterior.coords)
        for p, q in zip(pts[:-1], pts[1:]):
            if math.hypot(q[0] - p[0], q[1] - p[1]) < 0.5: continue
            for a, b in clip_seg_bands(p, q, BANDS):
                line(msp, a, b, "OUTLINE")
    # ground strip (reinforcement-free) : top/bottom only, left = break
    line(msp, (X_BREAK_G, 0), (X_GSTRIP_END, 0), "OUTLINE")
    line(msp, (X_BREAK_G, -GFLR_T), (X_GSTRIP_END, -GFLR_T), "OUTLINE")
    # footing
    poly(msp, footing_poly(), "OUTLINE", closed=False)
    # walls (right) : two vertical lines, cut at bands, with break at ends
    for xw in (X_WALL_IN, X_WALL_OUT):
        for a, b in clip_seg_bands((xw, Y_WALL0), (xw, Y_WALL1), BANDS):
            line(msp, a, b, "WALL")

def draw_hatches(msp):
    """only unreinforced concrete is hatched; every stair element holds bars -> none"""
    h = msp.add_hatch(color=8, dxfattribs={"layer": "HATCH-RC"})
    h.set_pattern_fill("ANSI31", scale=40.0, angle=0)
    h.paths.add_polyline_path([(X_BREAK_G, -GFLR_T), (X_GSTRIP_END, -GFLR_T),
                               (X_GSTRIP_END, 0), (X_BREAK_G, 0)], is_closed=True)
    h = msp.add_hatch(color=253, dxfattribs={"layer": "HATCH-BLIND"})
    h.set_pattern_fill("ANSI37", scale=40.0, angle=0)
    h.paths.add_polyline_path(footing_poly(), is_closed=True)

def draw_break_lines(msp, body):
    from shapely.geometry import LineString
    # vertical break on ground strip left edge (element continues left)
    vertical_break(msp, X_BREAK_G, -GFLR_T, 0.0, BREAK_AMP * 0.7)
    for lo, hi in BANDS:
        for y in (lo, hi):
            inter = body.intersection(LineString([(-200, y), (X_WALL_OUT + 400, y)]))
            segs = list(inter.geoms) if hasattr(inter, "geoms") else [inter]
            for s in segs:
                if s.length < 1: continue
                (x0, _), (x1, _) = s.coords[0], s.coords[-1]
                horizontal_break(msp, min(x0, x1), max(x0, x1), y, BREAK_AMP * 0.9)
            horizontal_break(msp, X_WALL_IN - 100, X_WALL_OUT + 100, y, BREAK_AMP)
    # wall tops / bottoms continue beyond the sheet
    for y in (Y_WALL0, Y_WALL1):
        horizontal_break(msp, X_WALL_IN - 100, X_WALL_OUT + 100, y, BREAK_AMP)


_derive()

# ------------------------------------------------------------ REINFORCEMENT
REINF_ROWS = []     # audit: (ref, type, y position, x positions, radius, label)
BAR_SEGS = {}       # label tips for annotation: key -> point
BAR_GEOMS = []      # (label, main pts, hook segs) for deterministic checks
LABEL_RECTS = []    # (text, minx, miny, maxx, maxy) for collision checks

def lx(p, m, y):
    """x on line through p with slope dy/dx = m at height y"""
    return p[0] + (y - p[1]) / m

# bar lines are offset from the ROOT line (top bars) and the SOFFIT (bottom bars)
def top_u0(k):
    xr, yr = u_root0(k); return (xr - SIN * BAR_OFF, yr - COS * BAR_OFF)
def bot_u0(k):
    xr, yr = u_root0(k); return (xr - WAIST * SIN + SIN * BAR_OFF, yr - WAIST * COS + COS * BAR_OFF)
def top_d0(k):
    xr, yr = d_root0(k); return (xr + SIN * BAR_OFF, yr - COS * BAR_OFF)
def bot_d0(k):
    xr, yr = d_root0(k); return (xr + WAIST * SIN - SIN * BAR_OFF, yr - WAIST * COS + COS * BAR_OFF)

def pt_u(p0, s):  return (p0[0] + s * FLIGHT_RUN, p0[1] - s * FLIGHT_RUN * SLOPE)
def pt_d(p0, s):  return (p0[0] - s * FLIGHT_RUN, p0[1] - s * FLIGHT_RUN * SLOPE)

HOOK_BASE = 150.0   # ASSUMED desired hook leg; trimmed to what the section can physically hold

def hk_up(x, y, y_face_top, d=HOOK_BASE):
    """hook rising from bar at (x,y); stops BAR_OFF short of the top face"""
    return [(x, y), (x, y + max(0.0, min(d, y_face_top - BAR_OFF - y)))]

def hk_dn(x, y, y_face_bot, d=HOOK_BASE):
    return [(x, y), (x, y - max(0.0, min(d, y - (y_face_bot + BAR_OFF))))]

def draw_bar(msp, main, hooks, ref, kind, y_note, label, dots=True, r=DOT_R):
    """main = list of pts (dots placed along it); hooks = list of 2-pt lists"""
    BAR_GEOMS.append((label, list(main), [list(h) for h in hooks], r))
    for a, b in zip(main[:-1], main[1:]):
        for s0, s1 in clip_seg_bands(a, b, BANDS):
            line(msp, s0, s1, "REINF", 35)
    for h in hooks:
        for s0, s1 in clip_seg_bands(h[0], h[1], BANDS):
            line(msp, s0, s1, "REINF", 35)
    xs = []
    if dots:
        carry = DOT_STEP / 2
        for a, b in zip(main[:-1], main[1:]):
            L = math.hypot(b[0] - a[0], b[1] - a[1])
            if L < 1e-6: continue
            d = carry
            while d <= L:
                t = d / L
                x, y = a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])
                if not in_bands(y, BANDS, pad=r):
                    solid_bar(msp, x, y, r); xs.append(round(x))
                d += DOT_STEP
            carry = d - L
    REINF_ROWS.append((ref, kind, y_note, f"{len(xs)} dots {xs[:3]}.." if xs else "-", r, label))

def bars_storey(msp, k):
    yt, yl, yb = ytop(k), ylan(k), ytop(k - 1)
    xend = X_LAND_END - COVER
    ysb_t = yt - SLAB_T + BAR_OFF            # floor-k slab bottom bar level
    ylb = yl - SLAB_T + BAR_OFF              # landing bottom bar level
    ytl = yl - BAR_OFF                       # landing top bar level
    ft_u, bt_u = top_u0(k), bot_u0(k)
    ft_d, bt_d = top_d0(k), bot_d0(k)
    n8 = "7" if k == 1 else "8"
    # ---------------- upper flight (floor k -> landing k)
    yst = yt - BAR_OFF
    main = [(COVER, yst), (lx(ft_u, -SLOPE, yst), yst), pt_u(ft_u, 0.30)]
    draw_bar(msp, main, [hk_dn(COVER, yst, yt - SLAB_T - DS_BELOW, 250)], "Y10-09-150 T2", "top U-bar", yst, f"S{k} U-flight T2")
    BAR_SEGS[(k, "U", "T2")] = pt_u(ft_u, 0.16)
    main = [(COVER, ysb_t), (lx(bt_u, -SLOPE, ysb_t), ysb_t), (lx(bt_u, -SLOPE, ylb), ylb), (xend, ylb)]
    draw_bar(msp, main, [hk_up(COVER, ysb_t, yt), hk_up(xend, ylb, yl)],
             "8 Y10-06-150 B1", "bottom main", ysb_t, f"S{k} U-flight B1")
    BAR_SEGS[(k, "U", "B1")] = pt_u(bt_u, 0.50)
    yt1 = yl - BAR_OFF - 16
    main = [pt_u(ft_u, 0.55), (lx(ft_u, -SLOPE, yt1), yt1), (xend - 30, yt1)]
    draw_bar(msp, main, [hk_dn(xend - 30, yt1, yl - SLAB_T)], "8 Y12-07-150 T1", "top support",
             yt1, f"S{k} U-flight T1", r=DOT_R + 1)
    BAR_SEGS[(k, "U", "T1")] = pt_u(ft_u, 0.85)
    BAR_SEGS[(k, "U", "W")] = pt_u(ft_u, 0.62)
    # ---------------- lower flight (landing k -> floor k-1)
    xl0 = X_GSTRIP_END + COVER if k == 1 else COVER
    yfb = yb - SLAB_T + BAR_OFF
    yft = yb - BAR_OFF - 16
    xlu = lx(bt_u, -SLOPE, ylb)
    main = [(xlu, ylb), (lx(bt_d, SLOPE, ylb), ylb), (lx(bt_d, SLOPE, yfb), yfb), (xl0, yfb)]
    draw_bar(msp, main, [hk_up(xl0, yfb, yb)], f"{n8} Y10-06-150 B1", "bottom main", yfb, f"S{k} D-flight B1")
    BAR_SEGS[(k, "D", "B1")] = pt_d(bt_d, 0.22)
    main = [pt_d(ft_d, 0.30), (lx(ft_d, SLOPE, ytl), ytl), (xend - 30 - 30, ytl)]
    draw_bar(msp, main, [hk_dn(xend - 60, ytl, yl - SLAB_T)], "Y10-09-150 T2", "top U-bar", ytl, f"S{k} D-flight T2")
    BAR_SEGS[(k, "D", "T2")] = pt_d(ft_d, 0.12)
    main = [pt_d(ft_d, 0.45), (lx(ft_d, SLOPE, yft), yft), (xl0 + 30, yft)]
    draw_bar(msp, main, [hk_dn(xl0 + 30, yft, yb - SLAB_T)], f"{n8} Y12-07-150 T1", "top support",
             yft, f"S{k} D-flight T1", r=DOT_R + 1)
    BAR_SEGS[(k, "D", "T1")] = pt_d(ft_d, 0.90)
    if k == 1:      # B2 : extra short bottom bars (extent read approximately)
        for tag, p0, fn in (("U", bt_u, pt_u), ("D", bt_d, pt_d)):
            q0 = (p0[0] + (SIN if tag == "U" else -SIN) * 14, p0[1] + COS * 14)
            a, b = fn(q0, 0.35), fn(q0, 0.75)
            draw_bar(msp, [a, b], [], "Y10-08-150 B2", "bottom extra", a[1], f"S1 {tag}-flight B2")
            BAR_SEGS[(1, tag, "B2")] = fn(q0, 0.55)

def draw_reinforcement(msp):
    for k in range(1, N_STOREYS + 1):
        bars_storey(msp, k)

# ------------------------------------------------- ENGINEERING / GEOMETRY CHECKS
from shapely.geometry import LineString, Point

def check_config():
    """deterministic checks on the INPUTS and derived geometry (no invented code limits)"""
    iss = []
    if WAIST <= 2 * BAR_OFF + 2 * 10:
        iss.append(f"waist {WAIST:.0f} too thin for two bar layers: needs > 2*(cover+bar)+gap = {2*BAR_OFF+20:.0f}")
    for k in range(1, N_STOREYS + 1):
        xk = u_soffit_x_at(ytop(k) - SLAB_T, k)
        if xk < DS_W + 50:
            iss.append(f"S{k}: upper-flight soffit knuckle x={xk:.0f} collides with floor downstand (x<{DS_W+50:.0f}); lengthen floor slab")
        xr = u_soffit_x_at(ylan(k) - SLAB_T, k)
        if xr > X_F1 + 1e-6:
            iss.append(f"S{k}: upper-flight soffit meets landing soffit beyond landing start")
        xd = d_soffit_x_at(ytop(k - 1) - SLAB_T, k)
        if xd > X_F1 - 100:
            iss.append(f"S{k}: lower-flight soffit knuckle at x={xd:.0f} is past the flight end")
    if RISE * N_RISERS - H_FLIGHT > 1e-6:
        iss.append("riser count does not sum to flight height")
    if LANDING_RUN < 1.0 or FLOOR_W < 1.0:
        iss.append("non-positive plan dimension")
    return iss

def check_bars(body):
    """every bar, hook and dot must lie inside the concrete with at least COVER (tol 1 mm)"""
    inner = body.buffer(-(COVER - 1.0), join_style=1)   # true clearance (round joins)
    bad = []
    for label, main, hooks, r in BAR_GEOMS:
        segs = [main] + hooks
        for pts in segs:
            for a, b in zip(pts[:-1], pts[1:]):
                for s0, s1 in clip_seg_bands(a, b, BANDS):
                    ls = LineString([s0, s1])
                    if ls.length < 1: continue
                    out = ls.difference(inner.buffer(0.5))
                    if out.length > 1.0:
                        bad.append((label, round(out.length), tuple(round(v) for v in s0)))
    return bad

def check_labels(body):
    """label boxes must not overlap each other or the concrete outline"""
    bad = []
    rects = [(t, box(x0, y0, x1, y1)) for t, x0, y0, x1, y1 in LABEL_RECTS]
    for i, (t, r) in enumerate(rects):
        if r.intersects(body): bad.append((t, "overlaps concrete", round(r.bounds[0]), round(r.bounds[1])))
        for t2, r2 in rects[i + 1:]:
            if r.intersects(r2): bad.append((t, "overlaps " + t2, round(r.bounds[0]), round(r.bounds[1])))
    return bad

def run_checks(body, verbose=True):
    res = {"config": check_config(), "bars": check_bars(body), "labels": check_labels(body)}
    if verbose:
        print("\nENGINEERING CHECKS")
        print(f"  waist (root->soffit) = {WAIST:.0f}; bar layers each {BAR_OFF:.0f} from face; clear between layers = {WAIST-2*BAR_OFF:.0f} (perpendicular)")
        for kk, v in res.items():
            print(f"  {kk:7s}: {'PASS' if not v else str(len(v)) + ' ISSUE(S)'}")
            for it in v[:12]: print("     -", it)
    return res

# --------------------------------------------------------------- DIMENSIONS
TICK = 90.0
def _tick(msp, x, y):
    line(msp, (x - TICK / 2, y - TICK / 2), (x + TICK / 2, y + TICK / 2), "DIM", 35)

def dim_h(msp, x0, x1, y, txt, ya=None, yb=None):
    line(msp, (x0, y), (x1, y), "DIM")
    for x, y0 in ((x0, ya), (x1, yb)):
        _tick(msp, x, y)
        if y0 is not None:
            line(msp, (x, y0 + (60 if y > y0 else -60)), (x, y + (60 if y > y0 else -60)), "DIM")
    text(msp, txt, ((x0 + x1) / 2, y + 30), 70, layer="DIM", align=TextEntityAlignment.BOTTOM_CENTER)

def dim_v(msp, x, y0, y1, txt, xa=None, xb=None, toff=0.0):
    line(msp, (x, y0), (x, y1), "DIM")
    for y, x0 in ((y0, xa), (y1, xb)):
        _tick(msp, x, y)
        if x0 is not None:
            line(msp, (x0 + (60 if x > x0 else -60), y), (x + (60 if x > x0 else -60), y), "DIM")
    text(msp, txt, (x - 30, (y0 + y1) / 2 + toff), 70, rot=90, layer="DIM", align=TextEntityAlignment.BOTTOM_CENTER)

def draw_dimensions(msp):
    yd = ytop(N_STOREYS) + 650
    ya = ytop(N_STOREYS)
    dim_h(msp, X_SLAB0, X_F0, yd, "1000", ya, ya)
    dim_h(msp, X_F0, X_F1, yd, "2200", ya, ylan(N_STOREYS) + RISE)
    dim_h(msp, X_F1, X_WALL_IN, yd, "1200", ylan(N_STOREYS), ytop(N_STOREYS) + 300)
    # left chain, top storey : 150 slab / 300 downstand / 2400 clear
    xc = -1550
    yt = ytop(N_STOREYS)
    dim_v(msp, xc, yt - SLAB_T, yt, "150", toff=130)
    dim_v(msp, xc, yt - SLAB_T - DS_BELOW, yt - SLAB_T, "300", toff=-60)
    dim_v(msp, xc, yt - H_FLOOR, yt - SLAB_T - DS_BELOW, "2400")
    # right : floor-to-floor between landings
    xr = X_WALL_OUT + 450
    for k in range(1, N_STOREYS):
        dim_v(msp, xr, ylan(k), ylan(k + 1), "2850", X_WALL_OUT, X_WALL_OUT)
    # D.O.S : landing thickness 150 and downstand width 250
    k = N_STOREYS
    dim_v(msp, xr, ylan(k) - SLAB_T, ylan(k), "150", X_WALL_OUT, X_WALL_OUT, toff=130)
    text(msp, "D.O.S", (xr + 170, ylan(k) - SLAB_T - 250), 70, rot=90, layer="DIM")
    dim_h(msp, 0, DS_W, ytop(k) - SLAB_T - DS_BELOW - 120, "250 D.O.S", ytop(k) - SLAB_T - DS_BELOW,
          ytop(k) - SLAB_T - DS_BELOW)
    # ground : footing chain 150 | 800 | 150, vertical 150 / 150
    yg = -GFLR_T - FOOT_H - 250
    x0 = X_FOOT0
    for w, nm in ((FOOT_CH, "150"), (FOOT_BASE_W, "800"), (FOOT_CH, "150")):
        dim_h(msp, x0, x0 + w, yg, nm, -GFLR_T - FOOT_H, -GFLR_T - FOOT_H)
        x0 += w
    xv = X_FOOT0 - 350
    dim_v(msp, xv, -GFLR_T, 0, "150", toff=130)
    dim_v(msp, xv, -GFLR_T - FOOT_H, -GFLR_T, "150", toff=-130)

def _ordinal(k):
    if k == 0: return "GROUND FLR"
    suf = "TH" if 10 <= k % 100 <= 20 else {1: "ST", 2: "ND", 3: "RD"}.get(k % 10, "TH")
    return f"{k}{suf} FLR"

def draw_levels(msp):
    for k in range(N_STOREYS + 1):
        y = ytop(k)
        line(msp, (-1900, y), (-60, y), "DIM")
        text(msp, f"{_ordinal(k)}  FFL {y:.0f}", (-1150, y + 30), 70, layer="DIM")

def draw_annotations(msp):
    h = TXT_H
    for k in range(1, N_STOREYS + 1):
        n8 = "7" if k == 1 else "8"
        def L(kind, key, lines, dx, dy, side):
            tip = BAR_SEGS[(k, kind, key)]
            elbow = (tip[0] + dx, tip[1] + dy)
            leader(msp, tip, elbow, elbow[1], lines, side)
        L("U", "T2", ["Y10-09-150 T2"], -300, -480, "left")
        L("U", "B1", ["8 Y10-06-150 B1"], -330, -330, "left")
        L("U", "W", ["WAIST - 150"], 220, 330, "right")
        L("U", "T1", ["8 Y12-07-150 T1"], 330, 330, "right")
        L("D", "T2", ["Y10-09-150 T2"], -220, 270, "left")
        L("D", "B1", [f"{n8} Y10-06-150 B1"], 300, -300, "right")
        L("D", "T1", [f"{n8} Y12-07-150 T1"], -300, 300, "left")
        if k == 1:
            L("U", "B2", ["Y10-08-150 B2"], -300, -520, "left")
            L("D", "B2", ["Y10-08-150 B2"], 300, -560, "right")

def draw_title(msp):
    x, y = X_F0 + 400, -1300
    text(msp, "TYPICAL STAIR CASE DETAILS", (x, y), 190, layer="TITLE")
    line(msp, (x, y - 40), (x + 3500, y - 40), "TITLE", 50)
    text(msp, "Scale 1:25", (x + 80, y - 330), 150, layer="TITLE")
    line(msp, (x + 80, y - 370), (x + 800, y - 370), "TITLE", 35)

# -------------------------------------------------------------------- AUDIT
def audit(body):
    print("\nGEOMETRY TABLE (mm)")
    print(f"{'Component':28s}{'X0':>8s}{'X1':>8s}{'Y0':>9s}{'Y1':>9s}{'W':>8s}{'H':>8s}  Hatch / Break edges")
    items = [("Stair body (all storeys)", body.bounds, "NONE (reinforced)", "wall+lower flights k=2..4 (horiz)")]
    items.append(("Ground strip", ground_strip().bounds, "ANSI31", "left edge (vertical)"))
    items.append(("Footing trapezoid", Polygon(footing_poly()).bounds, "ANSI37", "-"))
    items.append(("Foot upstand block", foot_block().bounds, "NONE (reinforced)", "-"))
    for k in range(1, N_STOREYS + 1):
        items += [(f"Floor slab {k} + downstand", floor_slab(k).bounds, "NONE (reinforced)", "-"),
                  (f"U flight S{k}", flight_u(k).bounds, "NONE (reinforced)", "-"),
                  (f"D flight S{k}", flight_d(k).bounds, "NONE (reinforced)", "band" if k > 1 else "-"),
                  (f"Landing S{k}", landing(k).bounds, "NONE (reinforced)", "-")]
    items += [("Wall inner line", (X_WALL_IN, Y_WALL0, X_WALL_IN, Y_WALL1), "none (line only)", "top/bottom/bands"),
              ("Wall outer line", (X_WALL_OUT, Y_WALL0, X_WALL_OUT, Y_WALL1), "none (line only)", "top/bottom/bands")]
    for n, b, hch, br in items:
        print(f"{n:28s}{b[0]:8.0f}{b[2]:8.0f}{b[1]:9.0f}{b[3]:9.0f}{b[2]-b[0]:8.0f}{b[3]-b[1]:8.0f}  {hch} / {br}")
    print("\nBREAK LINE TABLE")
    print(f"{'Element':26s}{'Edge':12s}{'Orientation':13s}{'Position':>14s}  Span")
    print(f"{'Ground strip':26s}{'left':12s}{'vertical':13s}{'X=0':>14s}  Y {-GFLR_T:.0f}..0")
    for i, (lo, hi) in enumerate(BANDS):
        for y in (lo, hi):
            print(f"{'D flight S'+str(i+2):26s}{'cut':12s}{'horizontal':13s}{'Y='+format(y,'.0f'):>14s}  flight chord at Y")
            print(f"{'Wall (both lines)':26s}{'cut':12s}{'horizontal':13s}{'Y='+format(y,'.0f'):>14s}  X {X_WALL_IN-100:.0f}..{X_WALL_OUT+100:.0f}")
    for y in (Y_WALL0, Y_WALL1):
        print(f"{'Wall (both lines)':26s}{'open end':12s}{'horizontal':13s}{'Y='+format(y,'.0f'):>14s}  X {X_WALL_IN-100:.0f}..{X_WALL_OUT+100:.0f}")
    print("  break band height represents ~%.0f mm of lower flight/wall (ASSUMED)" % BREAK_H)
    print("\nREINFORCEMENT TABLE")
    print(f"{'Bar ref':18s}{'Type':14s}{'Y (start)':>10s}  {'X positions':34s}{'r':>5s}  Label")
    for ref, kind, y, xs, r, lab in REINF_ROWS:
        print(f"{ref:18s}{kind:14s}{y:10.0f}  {xs:34s}{r:5.0f}  {lab}")

def main():
    iss = check_config()
    if iss:
        print('CONFIG ISSUES:'); [print('  -', i) for i in iss]
    doc = ezdxf.new("R2010", setup=True)
    make_layers(doc)
    msp = doc.modelspace()
    body = stair_body()
    draw_hatches(msp)                  # 1. hatches (background)
    draw_outlines(msp, body)           # 2. outlines
    draw_break_lines(msp, body)
    draw_levels(msp)
    draw_dimensions(msp)
    draw_title(msp)
    draw_reinforcement(msp)            # 3. reinforcement - drawn last of the geometry
    draw_annotations(msp)
    doc.saveas(OUT_DXF)
    print("saved", OUT_DXF)
    audit(body)
    return run_checks(body)

if __name__ == "__main__":
    main()
