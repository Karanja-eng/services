"""DXF drawing layer.  Every coordinate and every dimension text is computed from `Geo`."""
from __future__ import annotations
import math
from dataclasses import dataclass, field
from typing import List, Tuple, Optional

import ezdxf
from ezdxf import units
from ezdxf.enums import TextEntityAlignment as TA
from shapely.geometry import Polygon, LineString, Point, box, MultiPolygon
from shapely.ops import unary_union

from model import Geo, StairParams, Lane, Flight, derive, Rules

Pt = Tuple[float, float]


# --------------------------------------------------------------------------
# style (all sizes are plotted-mm x scale, i.e. ISO text heights at plot scale)
# --------------------------------------------------------------------------
@dataclass
class Style:
    scale: float
    @property
    def th(self): return 3.5 * self.scale          # annotation text
    @property
    def dh(self): return 2.5 * self.scale          # dimension text
    @property
    def tick(self): return 1.5 * self.scale
    @property
    def gap(self): return 1.0 * self.scale         # extension-line gap
    @property
    def over(self): return 2.0 * self.scale        # extension-line overshoot
    @property
    def step(self): return 7.0 * self.scale        # spacing between dimension rows


LAYERS = {                      # name: (colour, linetype, lineweight 1/100 mm)
    "OUTLINE": (7, "CONTINUOUS", 50), "OUTLINE-BEYOND": (8, "CONTINUOUS", 18),
    "HATCH-RC": (9, "CONTINUOUS", 13), "HATCH-MASONRY": (8, "CONTINUOUS", 13),
    "HATCH-BLIND": (253, "CONTINUOUS", 13), "HATCH-FILL": (32, "CONTINUOUS", 13),
    "HATCH-EARTH": (34, "CONTINUOUS", 13),
    "REINF": (1, "CONTINUOUS", 35), "DPM": (4, "CONTINUOUS", 25), "BREAKLINE": (7, "CONTINUOUS", 25),
    "DIM": (3, "CONTINUOUS", 18), "ANN": (6, "CONTINUOUS", 18), "CENTRELINE": (2, "CENTER", 13),
    "TITLE": (7, "CONTINUOUS", 35), "FINISH": (140, "CONTINUOUS", 18), "RAIL": (5, "CONTINUOUS", 25),
    "PLAN-WALL": (7, "CONTINUOUS", 50), "PLAN-TREAD": (7, "CONTINUOUS", 25),
    "PLAN-ARROW": (30, "CONTINUOUS", 35), "SECTION-CUT": (7, "PHANTOM", 35), "HIDDEN": (8, "DASHED", 13),
}


@dataclass
class Layout:
    boxes: List[Tuple[str, str, Polygon]] = field(default_factory=list)    # (view, kind, text box)
    leaders: List[Tuple[str, LineString]] = field(default_factory=list)
    breaks: List[dict] = field(default_factory=list)
    reinf_rows: List[tuple] = field(default_factory=list)
    comp_rows: List[tuple] = field(default_factory=list)
    deferred: List = field(default_factory=list)      # reinforcement drawers, run last


class View:
    """local canonical coords -> sheet coords (mirror x for landing on the right)."""
    def __init__(self, ox, oy, mirror, name, k=1.0):
        self.ox, self.oy, self.m, self.name, self.k = ox, oy, mirror, name, k

    def __call__(self, x, y):
        return (self.ox + self.m * self.k * x, self.oy + self.k * y)

    def pts(self, seq):
        return [self(x, y) for x, y in seq]


def new_doc():
    doc = ezdxf.new("R2010", setup=True)
    doc.units = units.MM
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2
    for n, (c, lt, lw) in LAYERS.items():
        doc.layers.add(n, color=c, linetype=lt if lt in doc.linetypes else "CONTINUOUS", lineweight=lw)
    return doc


# --------------------------------------------------------------------------
# primitive helpers
# --------------------------------------------------------------------------
def text_box(x, y, w, h, align, rot=0.0) -> Polygon:
    """axis-aligned box of a text (rot 0 or 90) given anchor and alignment name."""
    if rot == 0:
        bw, bh = w, h
    else:
        bw, bh = h, w
    ax = {"L": 0, "C": 0.5, "R": 1}[align[0]]
    ay = {"B": 0, "M": 0.5, "T": 1}[align[1]]
    return box(x - ax * bw, y - ay * bh, x + (1 - ax) * bw, y + (1 - ay) * bh)


ALIGN = {"LB": TA.BOTTOM_LEFT, "CB": TA.BOTTOM_CENTER, "RB": TA.BOTTOM_RIGHT, "LM": TA.MIDDLE_LEFT,
         "CM": TA.MIDDLE_CENTER, "RM": TA.MIDDLE_RIGHT, "LT": TA.TOP_LEFT, "CT": TA.TOP_CENTER,
         "RT": TA.TOP_RIGHT}


def put_text(msp, lay: Layout, view: str, kind: str, s: str, x, y, h, layer, align="LB", rot=0.0):
    t = msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer, "style": "Standard"})
    t.set_placement((x, y), align=ALIGN[align])
    w = 0.62 * h * len(s)
    lay.boxes.append((view, kind, text_box(x, y, w, h, align, rot)))


def line(msp, a, b, layer, **kw):
    return msp.add_line(a, b, dxfattribs={"layer": layer, **kw})


def poly(msp, pts, layer, closed=False, width=None):
    at = {"layer": layer}
    if width:
        at["const_width"] = width
    return msp.add_lwpolyline(pts, close=closed, dxfattribs=at)


def solid_bar(msp, cx, cy, r, layer="REINF"):
    h = msp.add_hatch(color=1, dxfattribs={"layer": layer})
    h.set_solid_fill(color=1)
    e = h.paths.add_edge_path()
    e.add_arc((cx, cy), r, 0, 360)
    msp.add_circle((cx, cy), r, dxfattribs={"layer": layer})


def horizontal_break(msp, lay, x0, x1, y, amp, view="", what=""):
    mid, d = (x0 + x1) / 2, amp
    msp.add_lwpolyline([(x0, y), (mid - d, y), (mid - d / 3, y + amp), (mid + d / 3, y - amp), (mid + d, y), (x1, y)],
                       dxfattribs={"layer": "BREAKLINE"})
    lay.breaks.append(dict(view=view, element=what, edge="horizontal", orient="H", pos=y, span=(min(x0, x1), max(x0, x1))))


def vertical_break(msp, lay, x, y0, y1, amp, view="", what=""):
    mid, d = (y0 + y1) / 2, amp
    msp.add_lwpolyline([(x, y0), (x, mid - d), (x + amp, mid - d / 3), (x - amp, mid + d / 3), (x, mid + d), (x, y1)],
                       dxfattribs={"layer": "BREAKLINE"})
    lay.breaks.append(dict(view=view, element=what, edge="vertical", orient="V", pos=x, span=(min(y0, y1), max(y0, y1))))


def draw_polygon(msp, v: View, lay: Layout, shp, layer, open_edges=(), seen=None, view_name="", what=""):
    """Draw polygon boundary segments in sheet coords, skipping segments on declared open
    edges (which are replaced by a break symbol).  open_edges: ('v', x, y0, y1) / ('h', y, x0, x1)."""
    seen = seen if seen is not None else set()
    geoms = list(shp.geoms) if hasattr(shp, "geoms") else [shp]
    for g in geoms:
        rings = [g.exterior] + list(g.interiors)
        for r in rings:
            c = list(r.coords)
            for a, b in zip(c[:-1], c[1:]):
                skip = False
                for oe in open_edges:
                    if oe[0] == "v" and abs(a[0] - oe[1]) < 1e-6 and abs(b[0] - oe[1]) < 1e-6:
                        skip = True
                    if oe[0] == "h" and abs(a[1] - oe[1]) < 1e-6 and abs(b[1] - oe[1]) < 1e-6:
                        skip = True
                if skip:
                    continue
                key = tuple(sorted([(round(a[0], 3), round(a[1], 3)), (round(b[0], 3), round(b[1], 3))]))
                if key in seen:
                    continue
                seen.add(key)
                line(msp, v(*a), v(*b), layer)


def hatch_shape(msp, v: View, shp, pattern, scale, angle, layer, color):
    geoms = list(shp.geoms) if hasattr(shp, "geoms") else [shp]
    for g in geoms:
        if g.is_empty or g.area < 1:
            continue
        h = msp.add_hatch(color=color, dxfattribs={"layer": layer})
        h.set_pattern_fill(pattern, scale=scale, angle=angle)
        h.paths.add_polyline_path(v.pts(list(g.exterior.coords)[:-1]), is_closed=True)
        for i in g.interiors:
            h.paths.add_polyline_path(v.pts(list(i.coords)[:-1]), is_closed=True)


# --------------------------------------------------------------------------
# dimensions (text always measured from the points)
# --------------------------------------------------------------------------
def dim_text(val: float) -> str:
    return f"{val:.0f}" if abs(val - round(val)) < 0.05 else f"{val:.1f}"


def _tick(msp, p, S: Style, layer="DIM"):
    k = S.tick
    line(msp, (p[0] - k, p[1] - k), (p[0] + k, p[1] + k), layer)


def dim_h(msp, lay, S: Style, vname, xs_sheet: List[float], y_ref: float, y_line: float, unit: float = 1.0):
    """horizontal chain: points x on reference y_ref (extension lines start there), dim line at y_line."""
    sgn = 1 if y_line >= y_ref else -1
    for x in xs_sheet:
        line(msp, (x, y_ref + sgn * S.gap), (x, y_line + sgn * S.over), "DIM")
    line(msp, (min(xs_sheet) - S.over, y_line), (max(xs_sheet) + S.over, y_line), "DIM")
    for x in xs_sheet:
        _tick(msp, (x, y_line), S)
    for a, b in zip(xs_sheet[:-1], xs_sheet[1:]):
        s = dim_text(abs(b - a) * unit)
        w = 0.62 * S.dh * len(s)
        cx = (a + b) / 2
        if w + 2 * S.gap < abs(b - a):
            put_text(msp, lay, vname, "dim", s, cx, y_line + S.gap, S.dh, "DIM", "CB")
        else:       # text does not fit between ticks -> stack above, staggered by index
            put_text(msp, lay, vname, "dim", s, cx, y_line + S.gap + S.dh * 1.6, S.dh, "DIM", "CB")
            line(msp, (cx, y_line + S.gap + S.dh * 1.5), (cx, y_line), "DIM")


def dim_v(msp, lay, S: Style, vname, ys: List[float], x_ref: float, x_line: float, unit: float = 1.0):
    sgn = 1 if x_line >= x_ref else -1
    for y in ys:
        line(msp, (x_ref + sgn * S.gap, y), (x_line + sgn * S.over, y), "DIM")
    line(msp, (x_line, min(ys) - S.over), (x_line, max(ys) + S.over), "DIM")
    for y in ys:
        _tick(msp, (x_line, y), S)
    for a, b in zip(ys[:-1], ys[1:]):
        s = dim_text(abs(b - a) * unit)
        w = 0.62 * S.dh * len(s)
        cy = (a + b) / 2
        # vertical text reads bottom-to-top, placed on the side away from the element
        tx = x_line - sgn * (S.gap)
        al = "CB" if sgn < 0 else "CT"
        if sgn > 0:
            put_text(msp, lay, vname, "dim", s, x_line + S.gap, cy, S.dh, "DIM", "CB", rot=90)
        else:
            put_text(msp, lay, vname, "dim", s, x_line - S.gap, cy, S.dh, "DIM", "CT", rot=90)


# --------------------------------------------------------------------------
# leaders with deterministic, crossing-free ordering
# --------------------------------------------------------------------------
def _min_length_assignment(tips, slots_):
    """Assign each tip to a distinct slot minimising total leader length.  A minimum-length perfect
    matching between points and collinear slots cannot contain two crossing leaders (swapping a crossing
    pair always shortens the total), so the result is crossing-free by construction.
    Returns order[k] = index of the tip placed in slot k."""
    n = len(tips)
    cost = [[math.dist(t, sl) for sl in slots_] for t in tips]
    try:
        from scipy.optimize import linear_sum_assignment
        rows, cols = linear_sum_assignment(cost)
        order = [0] * n
        for r, c in zip(rows, cols):
            order[c] = r
        return order
    except ImportError:
        import itertools
        if n <= 9:
            best = min(itertools.permutations(range(n)), key=lambda perm: sum(cost[perm[k]][k] for k in range(n)))
            return list(best)
        order = sorted(range(n), key=lambda i: -tips[i][1])       # fallback: vertical order
        return order


def place_notes(msp, lay: Layout, S: Style, vname, notes, x_edge, side, y_top):
    """Leader notes in one column.  x_edge: sheet x where the leaders end (elbow); side = +1 when the
    column lies to the sheet-RIGHT of the drawing (text left-aligned), -1 when to the LEFT (right-aligned).
    Slot order is permuted until no two leaders cross."""
    n = len(notes)
    if n == 0:
        return {}
    hmax = max(len(l) for _, l in notes) * S.th * 1.25
    base_pitch = hmax + S.th * 0.9
    obstacles = [b for (vn, k, b) in lay.boxes if vn == vname and k in ("dim", "title")]
    best = None
    for pm in (1.0, 1.15, 1.3, 1.5, 1.8):
        for dy in [d * S.th * 0.5 for d in range(-16, 17)]:
            slot_y = [y_top + dy - hmax / 2 - k * base_pitch * pm for k in range(n)]
            order_ = _min_length_assignment([t for t, _ in notes], [(x_edge, y) for y in slot_y])
            hits, length = 0, 0.0
            for k, i in enumerate(order_):
                seg = LineString([notes[i][0], (x_edge, slot_y[k]), (x_edge + side * S.th * 1.0, slot_y[k])])
                length += seg.length
                hits += sum(1 for b in obstacles if seg.intersects(b))
                # the text itself must not sit on an obstacle either
                tb = box(min(x_edge + side * S.th * 1.4, x_edge + side * (S.th * 1.4 + 0.62 * S.th * 60)),
                         slot_y[k] - hmax / 2, max(x_edge + side * S.th * 1.4, x_edge + side * (S.th * 1.4 + 0.62 * S.th * 60)),
                         slot_y[k] + hmax / 2)
                hits += sum(1 for b in obstacles if tb.intersects(b))
            score = hits * 1e9 + length + abs(dy) * 0.01
            if best is None or score < best[0]:
                best = (score, slot_y, order_, hits)
    _, slot_y, order, hits = best
    ys = {i: slot_y[k] for k, i in enumerate(order)}
    for i in order:
        tip, lines = notes[i]
        yc = ys[i]
        elbow = (x_edge, yc)
        tail_end = (x_edge + side * S.th * 1.0, yc)
        poly(msp, [tip, elbow, tail_end], "ANN")
        lay.leaders.append((vname, LineString([tip, elbow, tail_end])))
        dx, dy = elbow[0] - tip[0], elbow[1] - tip[1]
        L = math.hypot(dx, dy) or 1
        ux, uy = dx / L, dy / L
        a = S.tick * 1.6
        h = msp.add_hatch(color=6, dxfattribs={"layer": "ANN"})
        h.set_solid_fill(color=6)
        h.paths.add_polyline_path([tip, (tip[0] + ux * a * 2 - uy * a * 0.5, tip[1] + uy * a * 2 + ux * a * 0.5),
                                   (tip[0] + ux * a * 2 + uy * a * 0.5, tip[1] + uy * a * 2 - ux * a * 0.5)], is_closed=True)
        top = yc + (len(lines) - 1) * S.th * 1.25 / 2
        for k, t in enumerate(lines):
            put_text(msp, lay, vname, "ann", t, x_edge + side * S.th * 1.4, top - k * S.th * 1.25, S.th, "ANN",
                     "LM" if side > 0 else "RM")
    return ys


def place_notes_two_sided(msp, lay, S, vname, notes, x_left_edge, x_right_edge, x_split, y_top):
    """tips left of x_split go to the left column, others to the right column (shorter leaders)."""
    L = [n for n in notes if n[0][0] < x_split]
    Rr = [n for n in notes if n[0][0] >= x_split]
    place_notes(msp, lay, S, vname, L, x_left_edge, -1, y_top)
    place_notes(msp, lay, S, vname, Rr, x_right_edge, +1, y_top)


# --------------------------------------------------------------------------
# element drawing shared by sections
# --------------------------------------------------------------------------
def _open_edges_for(g: Geo):
    p = g.p
    if p.far_end != "break":
        return []
    return [("v", g.x_far)]


def draw_balustrade(msp, v: View, g: Geo, f: Flight, S: Style):
    b = g.p.bal
    R, G = g.p.riser, g.p.going
    ang_dir = f.d
    # pitch line through nosings; standards at first and last nosing
    n0 = f.finished_top[1]            # first nosing
    n1 = f.finished_top[-1]           # last riser top
    tprof = f.finished_top
    nos = [(f.xf[j], tprof[0][1] + (j + 1) * R if False else None) for j in range(0)]
    base_y0 = g.laneA.flight.finished_top[0][1] if f is g.laneA.flight else g.laneB.flight.finished_top[0][1]
    noses = []
    for j in range(f.n):
        y = base_y0 + (j + 1) * R
        noses.append((f.xf[j], y))
    top_off = b.standard_h
    hr_h, rail_h = b.handrail_h, b.rail_h
    bottom_rail_y = b.standard_h - b.handrail_h - b.baluster_len       # height of rail underside above pitch line (derived)
    p_first, p_last = noses[0], noses[-1]
    for (x, y) in (p_first, p_last):
        poly(msp, v.pts([(x - b.standard_s / 2, y), (x + b.standard_s / 2, y), (x + b.standard_s / 2, y + top_off),
                         (x - b.standard_s / 2, y + top_off)]), "RAIL", closed=True)
    # handrail (thick line, depth handrail_h under the top of standards) parallel to pitch line
    def off(pt, dy): return (pt[0], pt[1] + dy)
    hr_top = [off(p_first, top_off), off(p_last, top_off)]
    hr_bot = [off(p_first, top_off - hr_h), off(p_last, top_off - hr_h)]
    poly(msp, v.pts(hr_top + hr_bot[::-1]), "RAIL", closed=True)
    # bottom rail
    rr = [off(p_first, bottom_rail_y), off(p_last, bottom_rail_y)]
    poly(msp, v.pts([rr[0], rr[1], off(rr[1], rail_h), off(rr[0], rail_h)]), "RAIL", closed=True)
    # balusters: balusters_per_tread per step between rail top and handrail underside
    for j in range(f.n - 1):
        for i in range(b.balusters_per_tread):
            fx = (i + 0.5) / b.balusters_per_tread
            x = f.xf[j] + f.sx * g.p.going * fx
            ylin = p_first[1] + (x - p_first[0]) * f.sx * (R / G)
            y0 = ylin + bottom_rail_y + rail_h
            y1 = ylin + top_off - hr_h
            poly(msp, v.pts([(x - b.baluster_s / 2, y0), (x + b.baluster_s / 2, y0),
                             (x + b.baluster_s / 2, y1), (x - b.baluster_s / 2, y1)]), "RAIL", closed=True)
    mid = ((p_first[0] + p_last[0]) / 2, (p_first[1] + p_last[1]) / 2)
    return {"handrail": off(mid, top_off - hr_h / 2), "rail": off(mid, bottom_rail_y + rail_h / 2),
            "baluster": (f.xf[f.n // 2] + f.sx * g.p.going * 0.5,
                         p_first[1] + (f.xf[f.n // 2] + f.sx * g.p.going * 0.5 - p_first[0]) * f.sx * (R / G)
                         + bottom_rail_y + rail_h + b.baluster_len / 2),
            "standard": off(p_last, top_off * 0.5)}


def draw_section(doc, msp, g: Geo, lay: Layout, ox, oy, lane_name: str, sec_name: str, S: Style):
    p = g.p
    m = -1 if p.landing_side == "right" else 1
    v = View(ox, oy, m, sec_name)
    lane = g.laneA if lane_name == "A" else g.laneB
    other = g.laneB if lane_name == "A" else g.laneA
    f, fo = lane.flight, other.flight
    tf = p.tread_finish_t
    seen = set()
    open_v = _open_edges_for(g)
    amp = 0.2 * p.ground_t

    # ---------------- masonry walls (hatch first)
    holes = unary_union([lane.pieces["landing"], g.floor_slab, g.ground] + [lane.pieces[k] for k in lane.pieces])
    walls = [(g.wall_near, "near")] + ([(g.wall_far, "far")] if g.wall_far is not None else [])
    wall_geoms = []
    for w, tag in walls:
        wg = w.difference(holes)
        wall_geoms.append((w, wg, tag))
        hatch_shape(msp, v, wg, "ANSI31", 0.5 * S.scale, 0, "HATCH-MASONRY", 8)
        hatch_shape(msp, v, wg, "ANSI31", 0.5 * S.scale, 90, "HATCH-MASONRY", 8)
    # ---------------- outlines
    member = unary_union([g.ground, lane.pieces["landing"], f.poly, g.floor_slab]).buffer(0)
    # beyond flight (thin) first so thick lines win in the dedupe
    thin_seen = set()
    draw_polygon(msp, v, lay, fo.poly.difference(member), "OUTLINE-BEYOND", seen=thin_seen, view_name=sec_name)
    oe = []
    if g.p.far_end == "break":
        oe = [("v", g.x_far)]
    draw_polygon(msp, v, lay, member, "OUTLINE", open_edges=oe, seen=seen, view_name=sec_name)
    for w, wg, tag in wall_geoms:
        y0, y1 = w.bounds[1], w.bounds[3]
        draw_polygon(msp, v, lay, wg, "OUTLINE", open_edges=[("h", y0), ("h", y1)], seen=seen)
        x0, x1 = w.bounds[0], w.bounds[2]
        for yy in (y0, y1):
            ps = v(x0, yy), v(x1, yy)
            horizontal_break(msp, lay, ps[0][0], ps[1][0], yy + v.oy, amp, sec_name, f"{tag} wall")
    if g.p.far_end == "break":
        for what, shp in (("ground slab", g.ground), ("floor slab", g.floor_slab)):
            b = shp.bounds
            px = v(g.x_far, 0)[0]
            vertical_break(msp, lay, px, b[1] + v.oy, b[3] + v.oy, 0.2 * (b[3] - b[1]), sec_name, what)
    # ---------------- finishes (thin lines on the finished surfaces)
    fin = f.finished_top
    poly(msp, v.pts([(0.0, fin[0][1] if lane_name == "B" else g.YL)] +
                    [pt for pt in fin]) if False else v.pts(fin), "FINISH")
    # landing / floor / ground finished top lines
    YL, YF = g.YL, g.YF
    xf0 = lane.flight.xf
    if lane_name == "A":
        line(msp, v(0, YL), v(xf0[-1], YL), "FINISH")
        line(msp, v(xf0[0], 0), v(g.x_far, 0), "FINISH")
    else:
        line(msp, v(0, YL), v(xf0[0], YL), "FINISH")
        line(msp, v(xf0[-1], YF), v(g.x_far + (g.p.wall_t if g.p.far_end == "wall" else 0), YF), "FINISH")
    # plaster under the flight soffit
    a, b_ = f.A, f.B
    pl = p.plaster_t
    poly(msp, v.pts([(a[0] + f.nn[0] * pl, a[1] + f.nn[1] * pl), (b_[0] + f.nn[0] * pl, b_[1] + f.nn[1] * pl)]), "FINISH")
    # ---------------- balustrade
    rail_pts = draw_balustrade(msp, v, g, f, S)
    # ---------------- reinforcement LAST
    def _reinf(lane=lane, v=v):
        for bar in lane.bars:
            if bar.pts:
                poly(msp, v.pts(bar.pts), "REINF", width=bar.dia)
            for c in bar.centres:
                solid_bar(msp, *v(*c), bar.dia / 2)
    lay.deferred.append(_reinf)

    # ---------------- cut line symbol is in the plan; title here
    # ---------------- dimensions
    x_near_out = -g.p.wall_t
    # col0: landing slab thickness; col1: level chain, on the landing side
    lt = g.YL - tf - p.landing_t, g.YL - tf
    pxo = v(x_near_out, 0)[0]
    sd = -m                                    # sheet direction of the landing side
    xl0 = pxo + sd * S.step * 0.9
    xl1 = pxo + sd * S.step * 2.2
    dim_v(msp, lay, S, sec_name, [lt[0] + oy, lt[1] + oy], pxo, xl0)
    dim_v(msp, lay, S, sec_name, [0 + oy, g.YL + oy, g.YF + oy], pxo, xl1)
    dim_v(msp, lay, S, sec_name, [0 + oy, g.YF + oy], pxo, xl1 + sd * S.step * 1.4)
    # horizontal chain on top of the drawing
    ytop = g.YF + p.wall_above + oy
    xs_h = [v(x, 0)[0] for x in (-p.wall_t, 0.0, g.xs, g.xe, g.x_far)]
    xs_h = sorted(xs_h)
    dim_h(msp, lay, S, sec_name, xs_h, ytop, ytop + S.step * 0.8)
    # slab thickness on the far side
    xfar_edge = v(g.x_far + (p.wall_t if p.far_end == "wall" else 0), 0)[0]
    fb = g.YF - tf - p.floor_t
    dim_v(msp, lay, S, sec_name, [fb + oy, g.YF - tf + oy], xfar_edge, xfar_edge - sd * S.step * 0.9)
    gb = -tf - p.ground_t
    dim_v(msp, lay, S, sec_name, [gb + oy, -tf + oy], xfar_edge, xfar_edge - sd * S.step * 0.9)

    # ---------------- annotations (right-hand column on the FAR side)
    notes = []
    def tipv(pt): return v(*pt)
    mainbar = [b for b in lane.bars if b.kind == "main"][0]
    mid_main = mainbar.pts[len(mainbar.pts) // 2 - 1 + 1] if len(mainbar.pts) > 2 else mainbar.pts[0]
    pa, pb = mainbar.pts[1], mainbar.pts[2]
    notes.append((tipv(((pa[0] + pb[0]) / 2, (pa[1] + pb[1]) / 2)),
                  [f"{p.main_dia:g} mm dia bars @ {p.main_spacing:g} c/c", f"VRC ({p.concrete_mix})"]))
    dist = [b for b in lane.bars if b.kind == "dist"][0]
    if dist.centres:
        c = dist.centres[len(dist.centres) // 2]
        notes.append((tipv(c), [dist.label]))
    lb = [b for b in lane.bars if b.kind in ("landing",) and b.pts]
    if lb:
        q = lb[0].pts
        notes.append((tipv(((q[0][0] + q[1][0]) / 2, q[0][1])), [f"{p.landing_dia:g} mm dia bars", f"VRC ({p.concrete_mix})"]))
    sb = [b for b in lane.bars if b.kind == "slab" and b.pts]
    if sb:
        q = sb[0].pts
        notes.append((tipv(((q[0][0] + 2 * q[1][0]) / 3, q[0][1])),
                      [f"{p.floor_dia:g} mm dia bars in both directions" +
                       (f" @ {p.floor_spacing:g} c/c" if p.floor_spacing else "")]))
    gb_ = [b for b in lane.bars if b.kind == "ground" and b.pts]
    if gb_:
        q = gb_[0].pts
        notes.append((tipv(((q[0][0] + q[1][0]) / 2, q[0][1])), [f"{p.ground_dia:g} mm dia bars (ground floor)"]))
    # finishes
    j = f.n // 2
    notes.append((tipv(((f.xf[j] + f.xf[j + 1]) / 2 if j + 1 < f.n else f.xf[j], f.finished_top[1 + 2 * j + 1][1] if 1 + 2 * j + 1 < len(f.finished_top) else f.finished_top[-1][1])),
                  [f"{p.tread_finish_t:g} mm terrazzo paving"]))
    notes.append((tipv((f.A[0] + f.nn[0] * pl + (f.B[0] - f.A[0]) * 0.3, f.A[1] + f.nn[1] * pl + (f.B[1] - f.A[1]) * 0.3)),
                  [f"{p.plaster_t:g} mm thick plaster"]))
    b = p.bal
    notes.append((tipv(rail_pts["handrail"]), [b.handrail_label]))
    notes.append((tipv(rail_pts["rail"]), [b.rail_label]))
    notes.append((tipv(rail_pts["baluster"]), [b.baluster_label]))
    notes.append((tipv(rail_pts["standard"]), [b.standard_label]))
    # label columns: beyond the dimension rows on the landing side / beyond the far edge
    xl_sheet = [v(-p.wall_t, 0)[0], v(g.x_far + (p.wall_t if p.far_end == "wall" else 0), 0)[0]]
    left_edge = min(xl_sheet) - S.step * 5.6
    right_edge = max(xl_sheet) + S.step * 3.2
    x_split = (v(g.xs, 0)[0] + v(g.xe, 0)[0]) / 2
    y_top = g.YF + p.wall_above + oy - S.step
    place_notes_two_sided(msp, lay, S, sec_name, notes, left_edge, right_edge, x_split, y_top)

    # ---------------- title
    xmid = (v(-p.wall_t, 0)[0] + v(g.x_far, 0)[0]) / 2
    ybase = -tf - p.ground_t - p.wall_below - S.step * 1.6 + oy
    put_text(msp, lay, sec_name, "title", f"SECTION {sec_name}", xmid, ybase, S.th * 1.4, "TITLE", "CM")
    put_text(msp, lay, sec_name, "title",
             f"SCALE 1:{S.scale:g}  -  CUT THROUGH FLIGHT {'1' if lane_name == 'A' else '2'} (LANE {lane_name}); "
             f"OTHER FLIGHT SEEN BEYOND", xmid, ybase - S.th * 1.8, S.th * 0.8, "TITLE", "CM")
    line(msp, (xmid - S.th * 9, ybase - S.th * 0.95), (xmid + S.th * 9, ybase - S.th * 0.95), "TITLE")
    # component audit rows
    for nm, shp in lane.pieces.items():
        bx = shp.bounds
        lay.comp_rows.append((sec_name, nm, bx[0], bx[2], bx[1], bx[3], bx[2] - bx[0], bx[3] - bx[1], "none (reinforced)",
                              "far end (break)" if (p.far_end == "break" and nm in ("ground", "floor")) else "-"))
    for w, wg, tag in wall_geoms:
        bx = w.bounds
        lay.comp_rows.append((sec_name, f"{tag} wall", bx[0], bx[2], bx[1], bx[3], bx[2] - bx[0], bx[3] - bx[1],
                              "ANSI31 45+135", "top, bottom (breaks)"))
    for bar in lane.bars:
        pos = (f"y={bar.pts[0][1]:.0f}" if bar.pts and abs(bar.pts[0][1] - bar.pts[-1][1]) < 1 else "inclined") \
            if bar.pts else f"{len(bar.centres)} dots"
        lay.reinf_rows.append((sec_name, bar.kind, bar.dia, pos,
                               ",".join(f"{c[0]:.0f}" for c in bar.centres[:4]) + ("..." if len(bar.centres) > 4 else "")
                               if bar.centres else f"{bar.pts[0][0]:.0f}->{bar.pts[-1][0]:.0f}", bar.dia / 2, bar.label or bar.note))
    return v


# --------------------------------------------------------------------------
# plan
# --------------------------------------------------------------------------
def draw_plan(doc, msp, g: Geo, lay: Layout, ox, oy, level: str, S: Style):
    p = g.p
    m = -1 if p.landing_side == "right" else 1
    name = "GROUND FLOOR PLAN" if level == "ground" else "FIRST FLOOR PLAN"
    v = View(ox, oy, m, name)
    Wt, wt = g.Wt, p.wall_t
    xr = g.x_far + (wt if p.far_end == "wall" else 0)
    seen = set()
    # walls (hatch masonry), outlines
    walls = [box(-wt, -wt, xr if p.far_end == "wall" else g.x_far, 0), box(-wt, Wt, xr if p.far_end == "wall" else g.x_far, Wt + wt),
             box(-wt, 0, 0, Wt)]
    if p.far_end == "wall":
        walls.append(box(g.x_far, 0, g.x_far + wt, Wt))
    wall_u = unary_union(walls)
    hatch_shape(msp, v, wall_u, "ANSI31", 0.5 * S.scale, 0, "HATCH-MASONRY", 8)
    hatch_shape(msp, v, wall_u, "ANSI31", 0.5 * S.scale, 90, "HATCH-MASONRY", 8)
    oe = [("v", g.x_far)] if p.far_end == "break" else []
    draw_polygon(msp, v, lay, wall_u, "PLAN-WALL", open_edges=oe, seen=seen)
    if p.far_end == "break":
        px = v(g.x_far, 0)[0]
        vertical_break(msp, lay, px, oy - wt, oy + Wt + wt, 0.04 * Wt, name, "plan end")
    # flights
    lane_y = g.lane_y
    for ln, (y0, y1) in lane_y.items():
        for xf in g.laneA.flight.xf:                    # riser lines (both flights share x positions)
            line(msp, v(xf, y0), v(xf, y1), "PLAN-TREAD")
        line(msp, v(g.xs, y0), v(g.xe_f if hasattr(g, "xe_f") else g.xe, y0), "PLAN-TREAD") if False else None
    # lane side edges
    for ln, (y0, y1) in lane_y.items():
        for yy in (y0, y1):
            line(msp, v(g.xs, yy), v(g.xe, yy), "PLAN-TREAD")
    # landing edge and slab edge across full width
    line(msp, v(g.xs, 0), v(g.xs, Wt), "PLAN-TREAD")
    line(msp, v(g.xe, 0), v(g.xe, Wt), "PLAN-TREAD")
    # balustrade along the well edges
    for yy in (lane_y["A"][1], lane_y["B"][0]):
        line(msp, v(g.xs, yy), v(g.xe, yy), "RAIL")
    # direction of travel line
    yA = (lane_y["A"][0] + lane_y["A"][1]) / 2
    yB = (lane_y["B"][0] + lane_y["B"][1]) / 2
    xc = g.xs / 2
    if level == "ground":
        start, end = (g.xe - p.going / 2, yA), (g.xe - p.going / 2, yB)
        path = [(g.xe - p.going / 2, yA), (xc, yA), (xc, yB), (g.xe - p.going / 2, yB)]
        label = "UP"
    else:
        path = [(g.xe - p.going / 2, yB), (xc, yB), (xc, yA), (g.xe - p.going / 2, yA)]
        label = "DOWN"
    poly(msp, v.pts(path), "PLAN-ARROW")
    sx = path[-1]
    d = -m if False else 1
    last, prev = path[-1], path[-2]
    sgn = 1 if last[0] > prev[0] else -1
    ah = 0.04 * g.xe
    h = msp.add_hatch(color=30, dxfattribs={"layer": "PLAN-ARROW"})
    h.set_solid_fill(color=30)
    h.paths.add_polyline_path(v.pts([last, (last[0] - sgn * ah * 2, last[1] + ah * 0.6), (last[0] - sgn * ah * 2, last[1] - ah * 0.6)]),
                              is_closed=True)
    solid_bar(msp, *v(*path[0]), ah * 0.5, "PLAN-ARROW")
    put_text(msp, lay, name, "ann", label, *v(g.xs + (g.xe - g.xs) * 0.25, yA - p.flight_width * 0.3), S.th, "ANN", "CM")
    # section cut lines: offset from the lane centre so they never run through the lane-width dimension text,
    # and starting beyond the dimension columns on the landing side
    W = p.flight_width
    cuts = (("A", lane_y["A"][0] + 0.3 * W, "A"), ("B", lane_y["B"][1] - 0.3 * W, "B"))
    for lane_n, yy, tag in cuts:
        xa = -wt - S.step * 3.4
        xb = (xr + S.step * 0.6) if p.far_end == "wall" else (g.x_far + S.step * 0.6)
        poly(msp, [v(xa, yy), v(xb, yy)], "SECTION-CUT")
        for xe_ in (xa, xb):
            pa = v(xe_, yy)
            poly(msp, [pa, (pa[0], pa[1] + S.step * 0.8)], "SECTION-CUT", width=S.scale * 0.5)
            put_text(msp, lay, name, "ann", tag, pa[0], pa[1] + S.step * 1.2, S.th * 1.4, "ANN", "CB")
    # dimensions: horizontal chain below, vertical chain on landing side
    ybot = -wt + oy
    xs_h = sorted(v(x, 0)[0] for x in (-wt, 0.0, g.xs, g.xe, g.x_far + (wt if p.far_end == "wall" else 0)))
    dim_h(msp, lay, S, name, xs_h, ybot, ybot - S.step * 1.0)
    xs_all = sorted(v(x, 0)[0] for x in (-wt, g.xe, g.x_far + (wt if p.far_end == "wall" else 0)))
    xs_all = sorted(set([v(-wt, 0)[0], v(g.x_far + (wt if p.far_end == "wall" else 0), 0)[0]]))
    dim_h(msp, lay, S, name, xs_all, ybot, ybot - S.step * 2.2)
    # (3350-style) inner face -> last riser
    xl = v(-wt, 0)[0]
    sd = -m
    ys = [oy - wt, oy, oy + lane_y["A"][1], oy + lane_y["B"][0], oy + Wt, oy + Wt + wt]
    dim_v(msp, lay, S, name, ys, xl, xl + sd * S.step * 1.0)
    dim_v(msp, lay, S, name, [oy - wt, oy + Wt + wt], xl, xl + sd * S.step * 2.2)
    # title
    xmid = (v(-wt, 0)[0] + v(g.x_far, 0)[0]) / 2
    yt = oy - wt - S.step * 4.2
    put_text(msp, lay, name, "title", name, xmid, yt, S.th * 1.4, "TITLE", "CM")
    put_text(msp, lay, name, "title", f"SCALE 1:{S.scale:g}", xmid, yt - S.th * 1.8, S.th * 0.8, "TITLE", "CM")
    line(msp, (xmid - S.th * 8, yt - S.th * 0.95), (xmid + S.th * 8, yt - S.th * 0.95), "TITLE")
    return v


# --------------------------------------------------------------------------
# Detail K : three typical steps with finishes, reinforcement, dimensions
# --------------------------------------------------------------------------
def draw_detail(doc, msp, g: Geo, lay: Layout, ox, oy, S: Style, k: float):
    """Detail K: typical steps of flight 2, enlarged x k on the sheet (S = sheet text style).
    Dimension texts are divided by k so they report the true member lengths."""
    p = g.p
    f = g.laneB.flight
    R, G = p.riser, p.going
    name = "DETAIL K"
    v = View(ox, oy, 1, name, k)
    j0 = max(1, f.n // 2 - 1)

    def sdist(pt):
        return (pt[0] - f.root0[0]) * f.d[0] + (pt[1] - f.root0[1]) * f.d[1]
    s_a = sdist((f.xc[j0], f.yc[j0])) - 0.35 * f.L
    s_b = sdist((f.xc[j0 + 2], f.yc[j0 + 2])) + 1.3 * f.L
    big = 3000

    def at(s_, n_):
        return (f.root0[0] + s_ * f.d[0] + n_ * f.nn[0], f.root0[1] + s_ * f.d[1] + n_ * f.nn[1])
    window = Polygon([at(s_a, -big), at(s_b, -big), at(s_b, big), at(s_a, big)])
    part = f.poly.intersection(window)
    if part.geom_type != "Polygon":
        part = max(part.geoms, key=lambda q: q.area)
    cut_lines = [LineString([at(s_, -big), at(s_, big)]) for s_ in (s_a, s_b)]
    cut_edges = [cl.intersection(f.poly) for cl in cut_lines]      # span of the member on each cut line
    c = list(part.exterior.coords)
    for a, b in zip(c[:-1], c[1:]):
        if any(cl.distance(Point(a)) < 0.5 and cl.distance(Point(b)) < 0.5 for cl in cut_lines):
            continue
        line(msp, v(*a), v(*b), "OUTLINE")
    amp = 0.18 * p.waist_t
    for ce in cut_edges:
        allc = [c_ for gm in (ce.geoms if hasattr(ce, "geoms") else [ce]) for c_ in gm.coords]
        allc.sort(key=lambda c_: (c_[0] - f.root0[0]) * f.nn[0] + (c_[1] - f.root0[1]) * f.nn[1])
        a, b = allc[0], allc[-1]
        L = math.hypot(b[0] - a[0], b[1] - a[1])
        ux, uy = (b[0] - a[0]) / L, (b[1] - a[1]) / L
        nx, ny = -uy, ux
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        dd = L * 0.14
        pts = [a, (mid[0] - ux * dd, mid[1] - uy * dd), (mid[0] - ux * dd / 3 + nx * amp, mid[1] - uy * dd / 3 + ny * amp),
               (mid[0] + ux * dd / 3 - nx * amp, mid[1] + uy * dd / 3 - ny * amp), (mid[0] + ux * dd, mid[1] + uy * dd), b]
        poly(msp, v.pts(pts), "BREAKLINE")
        lay.breaks.append(dict(view=name, element="flight waist", edge="perpendicular cut", orient="slope-normal",
                               pos=(round(a[0], 1), round(a[1], 1)), span=round(L, 1)))
    # finished profile, plaster, carborundum inserts
    finp = LineString(f.finished_top).intersection(window)
    for gm in (finp.geoms if hasattr(finp, "geoms") else [finp]):
        if not gm.is_empty and gm.geom_type == "LineString":
            poly(msp, v.pts(list(gm.coords)), "FINISH")
    pl = p.plaster_t
    sa, sb = at(s_a, p.waist_t), at(s_b, p.waist_t)
    poly(msp, v.pts([(sa[0] + f.nn[0] * pl, sa[1] + f.nn[1] * pl), (sb[0] + f.nn[0] * pl, sb[1] + f.nn[1] * pl)]), "FINISH")
    for j in range(j0, j0 + 3):
        if j + 1 >= f.n:
            continue
        nx_, ny_ = f.xf[j], f.finished_top[2 * j + 1][1]
        poly(msp, v.pts([(nx_, ny_), (nx_ + f.sx * p.nosing_w, ny_), (nx_ + f.sx * p.nosing_w, ny_ - p.nosing_h),
                         (nx_, ny_ - p.nosing_h)]), "FINISH", closed=True)
    # reinforcement LAST (true bar diameter at the detail scale)
    cb = p.cover + p.main_dia / 2
    off = p.waist_t - cb
    dist = _detail_dist(g, f, s_a, s_b)

    def _reinf_k():
        poly(msp, v.pts([at(s_a, off), at(s_b, off)]), "REINF", width=p.main_dia * k)
        for c_ in dist:
            solid_bar(msp, *v(*c_), p.dist_dia / 2 * k)
    lay.deferred.append(_reinf_k)
    # dimensions: going and riser of one step (text = true length)
    jj = j0 + 1
    xa, xb = f.xf[jj], f.xf[jj + 1]
    y_nose = f.finished_top[2 * jj + 1][1]
    xs_h = sorted([v(xa, 0)[0], v(xb, 0)[0]])
    y_ref = v(0, y_nose)[1]
    dim_h(msp, lay, S, name, xs_h, y_ref, y_ref + S.step * 1.1, unit=1 / k)
    xr_ = f.xf[jj + 1]
    yr0, yr1 = f.finished_top[2 * jj + 1][1], f.finished_top[2 * jj + 3][1]
    xref = v(xr_, 0)[0]
    dim_v(msp, lay, S, name, [v(0, yr0)[1], v(0, yr1)[1]], xref, xref - S.step * 0.9, unit=1 / k)
    # notes
    notes = []
    mid_s = (s_a + s_b) / 2
    notes.append((v(*at(mid_s, off)), [f"{p.main_dia:g} mm dia bars", f"@ {p.main_spacing:g} c/c"]))
    if dist:
        notes.append((v(*dist[len(dist) // 2]), [f"{p.dist_dia:g} mm dia distribution bar" +
                                                (" at each step" if p.dist_per_step == 1 else f", {p.dist_per_step} No at every step")]))
    notes.append((v(*at(mid_s, p.waist_t + pl)), [f"{p.plaster_t:g} mm thick plaster"]))
    jt = jj
    notes.append((v((f.xf[jt] + f.xf[jt + 1]) / 2, f.finished_top[2 * jt + 1][1]), [f"{p.tread_finish_t:g} mm terrazzo paving (tread)"]))
    notes.append((v(f.xf[jt + 1], f.finished_top[2 * jt + 2][1] + R / 2), [f"{p.riser_finish_t:g} mm terrazzo paving (riser)"]))
    notes.append((v(f.xf[jt] + f.sx * p.nosing_w / 2, f.finished_top[2 * jt + 1][1] - p.nosing_h / 2),
                  [f"{p.nosing_w:g} x {p.nosing_h:g} mm carborundum"]))
    bx = part.bounds
    xr_edge = v(bx[2], 0)[0]
    top_y = v(0, bx[3])[1]
    place_notes(msp, lay, S, name, notes, xr_edge + S.step * 1.5, +1, top_y)
    xm = (v(bx[0], 0)[0] + v(bx[2], 0)[0]) / 2
    yb = v(0, bx[1])[1] - S.step * 2.0
    put_text(msp, lay, name, "title", "DETAIL K", xm, yb, S.th * 1.4, "TITLE", "CM")
    put_text(msp, lay, name, "title", f"SCALE 1:{S.scale / k:g} - TYPICAL STEP", xm, yb - S.th * 1.8, S.th * 0.8, "TITLE", "CM")
    line(msp, (xm - S.th * 6, yb - S.th * 0.95), (xm + S.th * 6, yb - S.th * 0.95), "TITLE")
    return v, bx


def _detail_dist(g, f, s_a, s_b):
    p = g.p
    off = p.waist_t - (p.cover + p.main_dia + p.dist_dia / 2)
    b0 = (f.root0[0] + off * f.nn[0], f.root0[1] + off * f.nn[1])
    out = []
    for j in range(f.n):
        nose = (f.xc[j], f.yc[j] + p.riser)
        s_nose = (nose[0] - b0[0]) * f.d[0] + (nose[1] - b0[1]) * f.d[1]
        for i in range(p.dist_per_step):
            s = s_nose - (i + 0.5) * f.L / p.dist_per_step
            sr = s + (b0[0] - f.root0[0]) * f.d[0] + (b0[1] - f.root0[1]) * f.d[1]
            if s_a + p.main_dia <= sr <= s_b - p.main_dia:
                out.append((b0[0] + s * f.d[0], b0[1] + s * f.d[1]))
    return out


# --------------------------------------------------------------------------
# sheet
# --------------------------------------------------------------------------
def build_sheet(p: StairParams, rules: Rules = Rules()):
    g = derive(p, rules)
    S = Style(p.plot_scale)
    SD = Style(p.detail_scale)
    doc = new_doc()
    msp = doc.modelspace()
    lay = Layout()
    plan_w = g.x_far + 2 * p.wall_t
    plan_h = g.Wt + 2 * p.wall_t
    col1 = 0.0
    col2 = col1 + plan_w + 26 * S.step
    # plans
    yp1 = 0.0
    draw_plan(doc, msp, g, lay, col1 + (plan_w if p.landing_side == "right" else 0), yp1, "first", S)
    yp0 = yp1 - plan_h - 16 * S.step
    draw_plan(doc, msp, g, lay, col1 + (plan_w if p.landing_side == "right" else 0), yp0, "ground", S)
    # sections
    sec_h = g.YF + p.wall_above + p.wall_below + p.ground_t + 12 * S.step
    ox = col2 + (plan_w if p.landing_side == "right" else 0)
    ys1 = yp1 + plan_h
    draw_section(doc, msp, g, lay, ox, ys1 - sec_h * 0 + 0, "A", "A-A", S)
    draw_section(doc, msp, g, lay, ox, ys1 - sec_h - 4 * S.th, "B", "B-B", S)
    # detail K
    vK, bK = draw_detail(doc, msp, g, lay, col2 + 2000, ys1 - 2 * sec_h - 24 * S.th - 2000, S, S.scale / SD.scale)
    # notes block + title
    yN = yp0 - 14 * S.step
    notes = [f"{p.drg_no} - STAIRCASE (two-flight U-stair, RC waist slab) - GENERATED FROM PARAMETERS",
             f"NOTES: 1. Treads {p.going:g} mm   2. Risers {p.riser:g} mm   3. Ignore painting to balustrades",
             f"4. {p.bal.plate_label}" if p.bal.plate_label else "4. (no balustrade plate noted)",
             "5. All dimensions in mm.  Reinforcement shown in red, drawn last.  Assumptions: see audit report."]
    for i, s in enumerate(notes):
        put_text(msp, lay, "SHEET", "title", s, col1, yN - i * S.th * 1.6, S.th * (1.2 if i == 0 else 0.9), "TITLE", "LB")
    for fn in lay.deferred:          # reinforcement = final draw calls, above all hatches/outlines/text
        fn()
    return doc, g, lay
