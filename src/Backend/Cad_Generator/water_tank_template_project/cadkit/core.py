"""Shared drawing core for the structural detailing templates.

Everything here is member-agnostic: layers, hatches, break-line profiles,
leaders, dimensions, and deterministic geometric checks.  Member templates
(tank.py, ...) build on these helpers so fixes propagate to every drawing.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Iterable, Sequence

import ezdxf
from ezdxf import const
from shapely.geometry import LineString, Polygon, box
from shapely.ops import unary_union

Point = tuple[float, float]

# --------------------------------------------------------------------------
# Drawing standards (model units = mm, drawn 1:1, plotted at PLOT_SCALE)
# --------------------------------------------------------------------------
PLOT_SCALE = 50
TXT_H = 2.5 * PLOT_SCALE          # 2.5 mm plotted annotation text
TXT_H_SMALL = 2.0 * PLOT_SCALE
TXT_H_TITLE = 5.0 * PLOT_SCALE
ARROW = 2.5 * PLOT_SCALE          # arrowhead length
LW_OUTLINE, LW_THIN, LW_REINF, LW_GROUND = 50, 18, 35, 70   # 1/100 mm

LAYERS = {
    # name: (colour, lineweight, linetype)
    "OUTLINE": (7, LW_OUTLINE, "CONTINUOUS"),
    "HATCH-RC": (8, LW_THIN, "CONTINUOUS"),
    "HATCH-MASONRY": (9, LW_THIN, "CONTINUOUS"),
    "HATCH-BLIND": (253, LW_THIN, "CONTINUOUS"),
    "HATCH-FILL": (32, LW_THIN, "CONTINUOUS"),
    "HATCH-EARTH": (34, LW_THIN, "CONTINUOUS"),
    "HATCH-METAL": (8, LW_THIN, "CONTINUOUS"),
    "REINF": (1, LW_REINF, "CONTINUOUS"),
    "STEPIRON": (3, LW_REINF, "CONTINUOUS"),
    "DPM": (4, LW_THIN, "CONTINUOUS"),
    "MASTIC": (5, LW_OUTLINE, "CONTINUOUS"),
    "BREAKLINE": (7, LW_THIN, "CONTINUOUS"),
    "DIM": (2, LW_THIN, "CONTINUOUS"),
    "ANN": (7, LW_THIN, "CONTINUOUS"),
    "CENTRELINE": (1, LW_THIN, "CENTER"),
    "HIDDEN": (7, LW_THIN, "DASHED"),
    "GROUND": (7, LW_GROUND, "CONTINUOUS"),
    "TITLE": (7, LW_OUTLINE, "CONTINUOUS"),
}


def new_doc():
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"] = 4
    doc.header["$MEASUREMENT"] = 1
    doc.header["$LUNITS"] = 2
    doc.header["$LTSCALE"] = PLOT_SCALE
    for name, (col, lw, lt) in LAYERS.items():
        if name not in doc.layers:
            doc.layers.add(name, color=col, linetype=lt)
        else:
            doc.layers.get(name).color = col
        doc.layers.get(name).dxf.lineweight = lw
    doc.styles.add("ANN", font="arial.ttf") if "ANN" not in doc.styles else None
    return doc, doc.modelspace()


# --------------------------------------------------------------------------
# Break-line profile.  x_at(y) lets every adjoining polygon edge, hatch
# boundary and inner layer line end exactly ON the break symbol.
# --------------------------------------------------------------------------
@dataclass
class VBreak:
    """Vertical break line at x with a lightning notch at mid-span (ISO 128-24)."""
    x: float
    y0: float
    y1: float
    amp: float

    def points(self) -> list[Point]:
        mid = (self.y0 + self.y1) / 2
        d = 1.5 * self.amp
        return [(self.x, self.y0), (self.x, mid - d),
                (self.x + self.amp, mid - 0.3 * d),
                (self.x - self.amp, mid + 0.3 * d),
                (self.x, mid + d), (self.x, self.y1)]

    def x_at(self, y: float) -> float:
        pts = self.points()
        for (xa, ya), (xb, yb) in zip(pts, pts[1:]):
            if ya <= y <= yb and yb > ya:
                return xa + (xb - xa) * (y - ya) / (yb - ya)
        raise ValueError(f"y={y} outside break span [{self.y0},{self.y1}]")

    def slice(self, ya: float, yb: float) -> list[Point]:
        """Break-line vertices between ya<=yb, ends interpolated exactly."""
        pts = [(self.x_at(ya), ya)]
        pts += [p for p in self.points() if ya < p[1] < yb]
        pts.append((self.x_at(yb), yb))
        return pts


def draw_break(msp, br: VBreak):
    msp.add_lwpolyline(br.points(), dxfattribs={"layer": "BREAKLINE"})


def vertical_break(msp, x, y0, y1, amp) -> VBreak:
    br = VBreak(x, y0, y1, amp)
    draw_break(msp, br)
    return br


def horizontal_break(msp, x0, x1, y, amp):
    mid, d = (x0 + x1) / 2, 1.5 * amp
    pts = [(x0, y), (mid - d, y), (mid - 0.3 * d, y + amp),
           (mid + 0.3 * d, y - amp), (mid + d, y), (x1, y)]
    msp.add_lwpolyline(pts, dxfattribs={"layer": "BREAKLINE"})
    return pts


# --------------------------------------------------------------------------
# Primitives
# --------------------------------------------------------------------------
def poly(msp, pts: Sequence[Point], layer="OUTLINE", close=True):
    return msp.add_lwpolyline(list(pts), close=close, dxfattribs={"layer": layer})


def hatch(msp, pts: Sequence[Point], pattern, scale, angle, layer, holes=()):
    h = msp.add_hatch(color=256, dxfattribs={"layer": layer})
    h.set_pattern_fill(pattern, scale=scale, angle=angle)
    h.paths.add_polyline_path(list(pts), is_closed=True)
    for hole in holes:
        h.paths.add_polyline_path(list(hole), is_closed=True,
                                  flags=const.BOUNDARY_PATH_OUTERMOST)
    return h


# NOTE: ANSI31's native direction is already 45 deg, and ezdxf's `angle` rotates
# the pattern ON TOP of that: angle 0 -> 45 deg lines, angle 90 -> 135 deg lines.
def hatch_rc(msp, pts, holes=()):
    return hatch(msp, pts, "ANSI31", 20, 0, "HATCH-RC", holes)


def hatch_masonry(msp, pts):
    hatch(msp, pts, "ANSI31", 20, 0, "HATCH-MASONRY")
    hatch(msp, pts, "ANSI31", 20, 90, "HATCH-MASONRY")


def hatch_blinding(msp, pts):
    # ANSI37 is a dense diamond grid that is indistinguishable from the brick
    # cross-hatch, so the stipple is AR-SAND (true dots) - a deliberate deviation
    # from the brief's ANSI37 (see journal).
    return hatch(msp, pts, "AR-SAND", 2.0, 0, "HATCH-BLIND")


def hatch_earth(msp, pts):
    return hatch(msp, pts, "EARTH", 10, 0, "HATCH-EARTH")


def hatch_rock(msp, pts):
    return hatch(msp, pts, "GRAVEL", 8, 0, "HATCH-FILL")


def text(msp, s, at, h=TXT_H, rot=0, layer="ANN", align="LEFT"):
    t = msp.add_text(s, height=h, rotation=rot,
                     dxfattribs={"layer": layer, "style": "ANN"})
    from ezdxf.enums import TextEntityAlignment
    t.set_placement(at, align=getattr(TextEntityAlignment, align))
    return t


def solid_bar(msp, cx, cy, radius, layer="REINF"):
    h = msp.add_hatch(color=256, dxfattribs={"layer": layer})
    h.set_solid_fill()
    p = h.paths.add_edge_path()
    p.add_arc((cx, cy), radius, 0, 360)
    msp.add_circle((cx, cy), radius, dxfattribs={"layer": layer})


def arrow_head(msp, tip: Point, direction: Point, layer="ANN", size=ARROW):
    """Filled arrowhead whose tip is at `tip`, pointing along `direction`."""
    dx, dy = direction
    n = math.hypot(dx, dy)
    dx, dy = dx / n, dy / n
    bx, by = tip[0] - dx * size, tip[1] - dy * size
    w = size / 6
    h = msp.add_hatch(color=256, dxfattribs={"layer": layer})
    h.set_solid_fill()
    h.paths.add_polyline_path([tip, (bx - dy * w, by + dx * w),
                               (bx + dy * w, by - dx * w)], is_closed=True)


# --------------------------------------------------------------------------
# Leaders: tip -> horizontal run at tip's own y -> elbow column ->
# diagonal to the label row -> horizontal tail -> text.  Distinct tip y's and
# monotone label ordering guarantee no leader crosses another.
# --------------------------------------------------------------------------
@dataclass
class Note:
    key: str
    tip: Point
    lines: list[str]
    side: str = "R"           # "R" or "L"
    label_y: float | None = None
    path: list[Point] = field(default_factory=list)
    text_box: Polygon | None = None


def _text_w(s: str, h=TXT_H) -> float:
    return 0.62 * h * len(s)


def layout_notes(notes: list[Note], x_elbow: float, x_text: float,
                 y_top: float, min_gap: float, side="R", dx=300.0):
    """Label rows start level with their tips (short leaders) and are then
    spread apart by relaxation until no two text boxes can touch.  Row order
    always equals tip order, so leaders cannot cross.  y_top is a ceiling."""
    group = sorted([n for n in notes if n.side == side], key=lambda n: -n.tip[1])
    if not group:
        return
    sgn = 1 if side == "R" else -1
    need = [max(min_gap, TXT_H * 1.4 * len(n.lines) + TXT_H * 0.6) for n in group]
    ys = [n.tip[1] for n in group]
    for _ in range(2000):
        moved = False
        for i in range(len(group) - 1):
            gap = ys[i] - ys[i + 1]
            want = (need[i] + need[i + 1]) / 2
            if gap < want - 1e-6:
                d = (want - gap) / 2
                ys[i] += d
                ys[i + 1] -= d
                moved = True
        if ys[0] > y_top:                       # keep under the ceiling
            sh = ys[0] - y_top
            ys = [y - sh for y in ys]
            moved = True
        if not moved:
            break
    for n, y in zip(group, ys):
        n.label_y = y
        n.path = [n.tip, (x_elbow, n.tip[1]), (x_elbow + sgn * dx, y),
                  (x_text, y)]
        w = max(_text_w(s) for s in n.lines)
        hgt = TXT_H * 1.4 * len(n.lines)
        x0 = x_text + sgn * TXT_H * 0.4
        xa, xb = (x0, x0 + w) if sgn > 0 else (x0 - w, x0)
        n.text_box = box(xa, y - hgt / 2, xb, y + hgt / 2)


def draw_notes(msp, notes: Iterable[Note]):
    for n in notes:
        msp.add_lwpolyline(n.path, dxfattribs={"layer": "ANN"})
        d = (n.tip[0] - n.path[1][0], 0.0)
        arrow_head(msp, n.tip, d if d[0] else (1, 0))
        sgn = 1 if n.side == "R" else -1
        x0 = n.path[-1][0] + sgn * TXT_H * 0.4
        al = "MIDDLE_LEFT" if sgn > 0 else "MIDDLE_RIGHT"
        nl = len(n.lines)
        for i, s in enumerate(n.lines):
            yy = n.label_y + (nl - 1) / 2 * TXT_H * 1.4 - i * TXT_H * 1.4
            text(msp, s, (x0, yy), TXT_H, 0, "ANN", al)


# --------------------------------------------------------------------------
# Dimensions (drawn from primitives: extension lines, line, ticks, text)
# --------------------------------------------------------------------------
def dim_linear(msp, p1: Point, p2: Point, offset: float, label: str,
               vertical=False, text_side=1, at: float | None = None):
    """Aligned linear dimension.  offset is the signed distance from p1 to the
    dimension line, or `at` gives the line's absolute coordinate (x for vertical,
    y for horizontal).  Text sits parallel to the line, centred, beside it."""
    ext_gap, ext_over = TXT_H * 0.4, TXT_H * 0.6
    if at is not None:
        offset = at - (p1[0] if vertical else p1[1])
    if vertical:
        xd = p1[0] + offset
        s = 1 if offset > 0 else -1
        for p in (p1, p2):
            msp.add_line((p[0] + s * ext_gap, p[1]), (xd + s * ext_over, p[1]),
                         dxfattribs={"layer": "DIM"})
        msp.add_line((xd, p1[1]), (xd, p2[1]), dxfattribs={"layer": "DIM"})
        for p in (p1, p2):
            _tick(msp, (xd, p[1]))
        ym = (p1[1] + p2[1]) / 2
        text(msp, label, (xd - text_side * TXT_H * 0.5, ym), TXT_H, 90, "DIM",
             "BOTTOM_CENTER")
    else:
        yd = p1[1] + offset
        s = 1 if offset > 0 else -1
        for p in (p1, p2):
            msp.add_line((p[0], p[1] + s * ext_gap), (p[0], yd + s * ext_over),
                         dxfattribs={"layer": "DIM"})
        xa, xb = sorted((p1[0], p2[0]))
        tw = _text_w(label)
        if xb - xa >= tw + 2 * ARROW:
            msp.add_line((xa, yd), (xb, yd), dxfattribs={"layer": "DIM"})
            xm = (xa + xb) / 2
        else:                       # too short for the text: put it outboard, left
            xl = xa - tw - 2 * ARROW
            msp.add_line((xl, yd), (xb, yd), dxfattribs={"layer": "DIM"})
            xm = xl + tw / 2 + ARROW * 0.5
        for p in (p1, p2):
            _tick(msp, (p[0], yd))
        text(msp, label, (xm, yd + text_side * TXT_H * 0.5), TXT_H, 0, "DIM",
             "BOTTOM_CENTER")


def _tick(msp, p: Point, size=ARROW * 0.5):
    msp.add_line((p[0] - size, p[1] - size), (p[0] + size, p[1] + size),
                 dxfattribs={"layer": "DIM", "lineweight": LW_OUTLINE})


# --------------------------------------------------------------------------
# Deterministic checks -- return a list of human-readable defect strings.
# --------------------------------------------------------------------------
def check_no_overlap(named: dict[str, Polygon], tol=1.0) -> list[str]:
    """Distinct solid components must not interpenetrate (area overlap)."""
    out, names = [], list(named)
    for i, a in enumerate(names):
        for b in names[i + 1:]:
            ov = named[a].intersection(named[b]).area
            if ov > tol:
                out.append(f"OVERLAP {a} x {b}: {ov:.0f} mm2")
    return out


def check_leaders(notes: list[Note], solids: Polygon | None = None) -> list[str]:
    out = []
    ys = [round(n.tip[1], 3) for n in notes]
    if len(set(ys)) != len(ys):
        out.append("duplicate leader tip Y")
    lines = {n.key: LineString(n.path) for n in notes}
    ks = list(lines)
    for i, a in enumerate(ks):
        for b in ks[i + 1:]:
            if lines[a].crosses(lines[b]):
                out.append(f"LEADER CROSS {a} x {b}")
    boxes = {n.key: n.text_box for n in notes if n.text_box is not None}
    bk = list(boxes)
    for i, a in enumerate(bk):
        for b in bk[i + 1:]:
            if boxes[a].intersects(boxes[b]):
                out.append(f"TEXT OVERLAP {a} x {b}")
    for k, ln in lines.items():
        for kb, bx in boxes.items():
            if k != kb and ln.intersects(bx):
                out.append(f"LEADER {k} hits TEXT {kb}")
    if solids is not None:
        for k, bx in boxes.items():
            if bx.intersects(solids):
                out.append(f"TEXT {k} overlaps drawing geometry")
    return out
