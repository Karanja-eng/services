"""Shared drawing kernel for the sanitation DXF templates.

Responsibilities
  * layers / text style / DXF header settings (Phase 7)
  * deferred draw-order: HATCH -> OUTLINE -> ANNOTATION -> REINFORCEMENT (last)
  * helpers: hatches, breaks (ISO 128-24), solid bars, bent bars, dimensions,
    levels, ground line, leaders with collision-free slot allocation
  * audit registry (components / breaks / bars) and collision checks

Everything is in millimetres at 1:1 in model space.  Text heights, arrow ticks
and hatch scales derive from `scale` (plot scale denominator).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import ezdxf
from ezdxf import const
from ezdxf.enums import TextEntityAlignment

from .rules import Issues

Pt = Tuple[float, float]

# draw phases
P_HATCH, P_OUTLINE, P_ANN, P_REINF = 0, 1, 2, 3

LAYERS = {
    # name: (aci colour, lineweight 1/100 mm, linetype)
    "OUTLINE": (7, 50, "Continuous"),
    "HIDDEN": (8, 25, "DASHED"),
    "HATCH-RC": (8, 13, "Continuous"),
    "HATCH-MASONRY": (9, 13, "Continuous"),
    "HATCH-BLIND": (253, 13, "Continuous"),
    "HATCH-FILL": (34, 13, "Continuous"),
    "HATCH-EARTH": (32, 13, "Continuous"),
    "HATCH-SCREED": (9, 13, "Continuous"),
    "HATCH-WATER": (5, 13, "Continuous"),
    "REINF": (1, 35, "Continuous"),
    "DPM": (4, 18, "Continuous"),
    "BREAKLINE": (7, 25, "Continuous"),
    "DIM": (3, 18, "Continuous"),
    "ANN": (2, 18, "Continuous"),
    "CENTRELINE": (6, 13, "CENTER"),
    "TITLE": (7, 35, "Continuous"),
    "PIPE": (7, 35, "Continuous"),
    "GROUND": (7, 70, "Continuous"),
    "WATERLINE": (5, 18, "Continuous"),
}

HATCH_LAYER_BY_MATERIAL = {
    "rc": "HATCH-RC",
    "masonry": "HATCH-MASONRY",
    "blinding": "HATCH-BLIND",
    "fill": "HATCH-FILL",
    "earth": "HATCH-EARTH",
    "screed": "HATCH-SCREED",
    "sand": "HATCH-FILL",
    "water": "HATCH-WATER",
}


@dataclass
class Component:
    name: str
    x0: float
    x1: float
    y0: float
    y1: float
    material: str = ""
    hatch: str = "-"
    breaks: str = "-"
    view: str = ""

    @property
    def w(self):
        return self.x1 - self.x0

    @property
    def h(self):
        return self.y1 - self.y0


@dataclass
class BreakRec:
    element: str
    edge: str
    orientation: str
    pos: float
    span: Tuple[float, float]


@dataclass
class BarRec:
    ref: str
    kind: str
    pos: str
    xs: str
    radius: float
    label: str


@dataclass
class LeaderReq:
    tip: Pt
    lines: List[str]
    side: str  # 'right' | 'left'
    layer: str = "ANN"
    prefer_y: Optional[float] = None


class Drafter:
    """One drawing sheet (one DXF file)."""

    def __init__(self, title: str, scale: float = 20.0, text_h_paper: float = 2.5):
        self.title = title
        self.scale = float(scale)
        self.th = text_h_paper * scale          # standard text height (model mm)
        self.tick = 1.5 * scale                 # dimension tick half-length
        self.hatch_scale = scale                # pattern scale
        self.ext_gap = 1.0 * scale              # extension-line gap from object
        self.ext_over = 2.0 * scale             # extension-line overshoot
        self.doc = ezdxf.new("R2010", setup=True)
        self.doc.units = ezdxf.units.MM
        self.doc.header["$MEASUREMENT"] = 1
        self.doc.header["$LUNITS"] = 2
        self.doc.header["$LUPREC"] = 0
        self.doc.header["$LTSCALE"] = scale
        self.msp = self.doc.modelspace()
        self._make_layers()
        self._make_style()
        self.queue: Dict[int, List[Callable[[], None]]] = {
            P_HATCH: [], P_OUTLINE: [], P_ANN: [], P_REINF: []}
        self.components: List[Component] = []
        self.breaks: List[BreakRec] = []
        self.bars: List[BarRec] = []
        self.issues = Issues()
        self.occupied: List[Tuple[float, float, float, float, str]] = []
        self.poly_occupied: List[Tuple[List[Pt], str]] = []
        self.text_boxes: List[Tuple[float, float, float, float, str]] = []
        self.leaders: List[LeaderReq] = []
        self.hatched: List[Tuple[str, str]] = []   # (component, material)
        self.reinforced: List[str] = []            # components that carry bars
        self._finished = False

    # ------------------------------------------------------------------ setup
    def _make_layers(self):
        for name, (col, lw, lt) in LAYERS.items():
            if name not in self.doc.layers:
                self.doc.layers.add(name, color=col, lineweight=lw, linetype=lt)

    def _make_style(self):
        if "SAN" not in self.doc.styles:
            self.doc.styles.add("SAN", font="arial.ttf")

    # ------------------------------------------------------------ draw queue
    def defer(self, phase: int, fn: Callable[[], None]):
        self.queue[phase].append(fn)

    # ------------------------------------------------------------ registries
    def add_component(self, c: Component, occupy: bool = True):
        self.components.append(c)
        if occupy and c.view == "section" or occupy and c.view == "plan":
            self.occupied.append((c.x0, c.y0, c.x1, c.y1, c.name))

    # --------------------------------------------------------------- lines
    def line(self, p0: Pt, p1: Pt, layer="OUTLINE", linetype=None):
        def f():
            attr = {"layer": layer}
            if linetype:
                attr["linetype"] = linetype
            self.msp.add_line(p0, p1, dxfattribs=attr)
        self.defer(P_OUTLINE, f)

    def polyline(self, pts: Sequence[Pt], layer="OUTLINE", closed=False,
                 linetype=None, phase=P_OUTLINE):
        def f():
            attr = {"layer": layer}
            if linetype:
                attr["linetype"] = linetype
            self.msp.add_lwpolyline(list(pts), close=closed, dxfattribs=attr)
        self.defer(phase, f)

    def rect(self, x0, y0, x1, y1, layer="OUTLINE", linetype=None):
        self.polyline([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], layer, True, linetype)

    def circle(self, c: Pt, r: float, layer="OUTLINE", phase=P_OUTLINE, linetype=None):
        def f():
            attr = {"layer": layer}
            if linetype:
                attr["linetype"] = linetype
            self.msp.add_circle(c, r, dxfattribs=attr)
        self.defer(phase, f)

    def arc(self, c: Pt, r: float, a0: float, a1: float, layer="OUTLINE", phase=P_OUTLINE):
        self.defer(phase, lambda: self.msp.add_arc(
            c, r, a0, a1, dxfattribs={"layer": layer}))

    # --------------------------------------------------------------- text
    def text(self, s: str, p: Pt, h: Optional[float] = None, layer="ANN",
             align="left", rot=0.0, register=True):
        h = h or self.th
        al = {"left": TextEntityAlignment.MIDDLE_LEFT,
              "center": TextEntityAlignment.MIDDLE_CENTER,
              "right": TextEntityAlignment.MIDDLE_RIGHT}[align]
        w = len(s) * 0.62 * h
        x, y = p
        if align == "left":
            bx0, bx1 = x, x + w
        elif align == "right":
            bx0, bx1 = x - w, x
        else:
            bx0, bx1 = x - w / 2, x + w / 2
        if abs(rot) % 180 == 90:
            box = (x - h / 2, y - (w / 2 if align == "center" else 0) - (w if align == "right" else 0),
                   x + h / 2, y + (w / 2 if align == "center" else 0) + (w if align == "left" else 0))
        else:
            box = (bx0, y - h / 2, bx1, y + h / 2)
        if register:
            self.text_boxes.append((*box, s))
        self.defer(P_ANN, lambda: self.msp.add_text(
            s, height=h, rotation=rot,
            dxfattribs={"layer": layer, "style": "SAN"}).set_placement(p, align=al))

    # --------------------------------------------------------------- hatch
    def hatch(self, boundary: Sequence[Pt], material: str, holes: Sequence[Sequence[Pt]] = (),
              name: str = "", arcs=None, angle_only: Optional[float] = None):
        """Hatch a polygonal region (with optional holes).
        material: rc | masonry | blinding | fill | earth | screed | sand | water"""
        layer = HATCH_LAYER_BY_MATERIAL[material]
        hs = self.hatch_scale
        self.hatched.append((name, material))
        if not holes:
            xs = [p[0] for p in boundary]
            ys = [p[1] for p in boundary]
            if min(max(xs) - min(xs), max(ys) - min(ys)) >= self.th:   # thin strips are annotated across
                self.poly_occupied.append((list(boundary), f"hatch:{name}"))

        def make(pattern, scale, angle):
            def f():
                h = self.msp.add_hatch(dxfattribs={"layer": layer})
                h.set_pattern_fill(pattern, scale=scale, angle=angle)
                h.paths.add_polyline_path(list(boundary), is_closed=True,
                                          flags=const.BOUNDARY_PATH_EXTERNAL)
                for hole in holes:
                    h.paths.add_polyline_path(list(hole), is_closed=True,
                                              flags=const.BOUNDARY_PATH_OUTERMOST)
            self.defer(P_HATCH, f)

        if material == "rc":
            make("ANSI31", hs * 0.9, 0)
        elif material == "masonry":
            make("ANSI31", hs * 0.9, 0)
            make("ANSI31", hs * 0.9, 90)
        elif material == "blinding":
            make("ANSI37", hs * 0.9, 0)
        elif material == "fill":
            make("GRAVEL", hs * 0.9, 0)
        elif material == "earth":
            make("ANSI31", hs * 1.8, 0)
        elif material == "screed":
            make("ANSI33", hs * 0.9, 0)
        elif material == "sand":
            make("AR-SAND", hs * 0.9, 0)
        elif material == "water":
            make("ANSI37", hs * 1.4, 0)
        else:
            raise ValueError(material)

    # ------------------------------------------------------- break lines
    def horizontal_break(self, x0, x1, y, amp, element="", view="section"):
        """ISO 128-24 style single polyline on a horizontal boundary."""
        mid = (x0 + x1) / 2.0
        d = amp
        pts = [(x0, y), (mid - d, y), (mid - d / 2, y + amp), (mid + d / 2, y - amp),
               (mid + d, y), (x1, y)]
        self.polyline(pts, "BREAKLINE")
        self.breaks.append(BreakRec(element, "horizontal edge", "horizontal", y, (x0, x1)))

    def vertical_break(self, x, y0, y1, amp, element="", view="section"):
        mid = (y0 + y1) / 2.0
        d = amp
        pts = [(x, y0), (x, mid - d), (x + amp, mid - d / 2), (x - amp, mid + d / 2),
               (x, mid + d), (x, y1)]
        self.polyline(pts, "BREAKLINE")
        self.breaks.append(BreakRec(element, "vertical edge", "vertical", x, (y0, y1)))

    # ----------------------------------------------------------- bars
    def solid_bar(self, cx, cy, r, layer="REINF"):
        """Filled circle - bar seen in cross-section."""
        def f():
            h = self.msp.add_hatch(color=1, dxfattribs={"layer": layer})
            h.set_solid_fill()
            ep = h.paths.add_edge_path()
            ep.add_arc((cx, cy), r, 0, 360, ccw=True)
            self.msp.add_circle((cx, cy), r, dxfattribs={"layer": layer})
        self.defer(P_REINF, f)

    def bar_path(self, pts: Sequence[Pt], dia: float, radius: float, layer="REINF"):
        """In-plane bar: polyline of true bar width with tangent-arc bends of
        centreline radius `radius`.  Returns the developed centreline length."""
        verts, length = fillet_polyline(list(pts), radius)

        def f():
            pl = self.msp.add_lwpolyline(verts, format="xyb", dxfattribs={"layer": layer})
            pl.dxf.const_width = dia
        self.defer(P_REINF, f)
        return length

    def bar_ticks(self, p0: Pt, p1: Pt, spacing: float, tick: float, layer="REINF"):
        """Tick marks perpendicular to a line (distribution bars / fabric)."""
        n = max(int(math.hypot(p1[0] - p0[0], p1[1] - p0[1]) // spacing), 1)
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(dx, dy)
        ux, uy = dx / L, dy / L
        nx, ny = -uy, ux

        def f():
            for i in range(n + 1):
                t = min(i * spacing, L)
                cx, cy = p0[0] + ux * t, p0[1] + uy * t
                self.msp.add_line((cx - nx * tick, cy - ny * tick),
                                  (cx + nx * tick, cy + ny * tick), dxfattribs={"layer": layer})
        self.defer(P_REINF, f)

    # ------------------------------------------------------ dimensions
    def dim_h(self, x0, x1, y, ref_y0, ref_y1=None, text=None, tol=0.5):
        """Horizontal dimension; value derived from coordinates.  `text` may
        override but must agree with geometry (checked)."""
        val = abs(x1 - x0)
        label = f"{val:.0f}" if abs(val - round(val)) < 1e-6 or val > 100 else f"{val:.1f}"
        if text is not None and text != label:
            try:
                if abs(float(text) - val) > tol:
                    self.issues.err("DIM-MISMATCH", f"dim text {text} != geometry {val}")
            except ValueError:
                pass
            label = text
        ref_y1 = ref_y0 if ref_y1 is None else ref_y1
        sgn0 = 1 if y > ref_y0 else -1
        sgn1 = 1 if y > ref_y1 else -1
        e0 = (x0, ref_y0 + sgn0 * self.ext_gap), (x0, y + sgn0 * self.ext_over)
        e1 = (x1, ref_y1 + sgn1 * self.ext_gap), (x1, y + sgn1 * self.ext_over)

        def f():
            for a, b in (e0, e1):
                self.msp.add_line(a, b, dxfattribs={"layer": "DIM"})
            self.msp.add_line((x0, y), (x1, y), dxfattribs={"layer": "DIM"})
            for x in (x0, x1):
                self.msp.add_line((x - self.tick, y - self.tick), (x + self.tick, y + self.tick),
                                  dxfattribs={"layer": "DIM"})
        self.defer(P_ANN, f)
        narrow = (x1 - x0) < len(label) * 0.62 * self.th + 2 * self.tick
        if narrow:   # place text outside, alternating height so neighbours never collide
            k = getattr(self, "_nk", 0)
            self._nk = k + 1
            self.text(label, ((x0 + x1) / 2, y + self.th * 0.9 + (k % 2) * 1.7 * self.th),
                      layer="DIM", align="center")
        else:
            self.text(label, ((x0 + x1) / 2, y + self.th * 0.9), layer="DIM", align="center")

    def dim_v(self, y0, y1, x, ref_x0, ref_x1=None, text=None, tol=0.5):
        val = abs(y1 - y0)
        label = f"{val:.0f}" if abs(val - round(val)) < 1e-6 or val > 100 else f"{val:.1f}"
        if text is not None and text != label:
            try:
                if abs(float(text) - val) > tol:
                    self.issues.err("DIM-MISMATCH", f"dim text {text} != geometry {val}")
            except ValueError:
                pass
            label = text
        ref_x1 = ref_x0 if ref_x1 is None else ref_x1
        s0 = 1 if x > ref_x0 else -1
        s1 = 1 if x > ref_x1 else -1
        e0 = (ref_x0 + s0 * self.ext_gap, y0), (x + s0 * self.ext_over, y0)
        e1 = (ref_x1 + s1 * self.ext_gap, y1), (x + s1 * self.ext_over, y1)

        def f():
            for a, b in (e0, e1):
                self.msp.add_line(a, b, dxfattribs={"layer": "DIM"})
            self.msp.add_line((x, y0), (x, y1), dxfattribs={"layer": "DIM"})
            for y in (y0, y1):
                self.msp.add_line((x - self.tick, y - self.tick), (x + self.tick, y + self.tick),
                                  dxfattribs={"layer": "DIM"})
        self.defer(P_ANN, f)
        ymid = (y0 + y1) / 2
        if (abs(y1 - y0)) < len(label) * 0.62 * self.th + 2 * self.tick:
            self.text(label, (x - self.th * 0.9, max(y0, y1) + self.tick * 2 + len(label) * 0.62 * self.th / 2),
                      layer="DIM", align="center", rot=90)
        else:
            self.text(label, (x - self.th * 0.9, ymid), layer="DIM", align="center", rot=90)

    def dim_chain_h(self, xs: Sequence[float], y, ref_y):
        for a, b in zip(xs[:-1], xs[1:]):
            if abs(b - a) > 1e-6:
                self.dim_h(a, b, y, ref_y)

    def dim_chain_v(self, ys: Sequence[float], x, ref_x):
        for a, b in zip(ys[:-1], ys[1:]):
            if abs(b - a) > 1e-6:
                self.dim_v(a, b, x, ref_x)

    # ----------------------------------------------- levels / ground / DPM
    def level_marker(self, x, y, label, side="right", length=None):
        """Level datum: short horizontal line with triangle and label."""
        L = length or 8 * self.th
        s = 1 if side == "right" else -1
        t = self.th * 0.55

        def f():
            self.msp.add_line((x, y), (x + s * L, y), dxfattribs={"layer": "DIM"})
            self.msp.add_lwpolyline([(x + s * L * 0.12 - t, y + t * 1.6), (x + s * L * 0.12 + t, y + t * 1.6),
                                     (x + s * L * 0.12, y)], close=True,
                                    dxfattribs={"layer": "DIM"})
        self.defer(P_ANN, f)
        self.text(label, (x + s * (L + self.th * 0.4), y), align="left" if s > 0 else "right",
                  layer="DIM")

    def level_group(self, x, items, side="right", length=None):
        """Several level markers sharing a label column; label y values are
        spread so that texts never overlap (marker lines stay at true y)."""
        L = length or 4 * self.th
        s = 1 if side == "right" else -1
        gap = 1.9 * self.th
        items = sorted(items, key=lambda it: it[0])
        merged = []
        for y, lab in items:
            if merged and abs(merged[-1][0] - y) < 1.0:
                merged[-1] = (y, merged[-1][1].rsplit(" ", 1)[0] + " / " + lab) if False else (y, merged[-1][1] + " = " + lab.split(" ")[0] if False else merged[-1][1])
            else:
                merged.append((y, lab))
        items = merged
        ly = []
        for y, _ in items:
            ly.append(y if not ly else max(y, ly[-1] + gap))
        # centre the pushed-up stack back toward true positions
        over = max((l - it[0] for l, it in zip(ly, items)), default=0)
        ly = [l - over / 2 for l in ly]
        t = self.th * 0.55
        for (y, label), l in zip(items, ly):
            def f(y=y, l=l):
                self.msp.add_line((x, y), (x + s * L, y), dxfattribs={"layer": "DIM"})
                self.msp.add_lwpolyline([(x + s * L * 0.12 - t, y + t * 1.6), (x + s * L * 0.12 + t, y + t * 1.6),
                                         (x + s * L * 0.12, y)], close=True, dxfattribs={"layer": "DIM"})
                if abs(l - y) > 1e-6:
                    self.msp.add_line((x + s * L, y), (x + s * (L + 0.5 * self.th), l), dxfattribs={"layer": "DIM"})
            self.defer(P_ANN, f)
            self.text(label, (x + s * (L + 0.6 * self.th), l + 0.7 * self.th), align="left" if s > 0 else "right", layer="DIM")

    def table(self, x, y, rows, col_w, row_h=None, header=True):
        """Simple text table, top-left at (x,y); rows are lists of strings."""
        rh = row_h or 1.9 * self.th
        tw = sum(col_w)
        nrow = len(rows)

        def f():
            for i in range(nrow + 1):
                self.msp.add_line((x, y - i * rh), (x + tw, y - i * rh), dxfattribs={"layer": "TITLE"})
            xc = x
            for w in [0] + list(col_w):
                xc += w
                self.msp.add_line((xc, y), (xc, y - nrow * rh), dxfattribs={"layer": "TITLE"})
            self.msp.add_line((x, y), (x, y - nrow * rh), dxfattribs={"layer": "TITLE"})
        self.defer(P_ANN, f)
        for i, r in enumerate(rows):
            xc = x
            for w, cell in zip(col_w, r):
                self.text(str(cell), (xc + 0.4 * self.th, y - (i + 0.5) * rh), h=self.th * 0.8, layer="TITLE",
                          register=False)
                xc += w
        self.text_boxes.append((x, y - nrow * rh, x + tw, y, "<table>"))

    def ground_line(self, x0, x1, y, hatch_down=True, ticks=None):
        step = ticks or 2.0 * self.th
        self.line((x0, y), (x1, y), "GROUND")
        n = int((x1 - x0) // step)
        t = self.th * 1.1

        def f():
            for i in range(n + 1):
                x = x0 + i * step
                if x + t > x1:
                    break
                self.msp.add_line((x + t, y - t if hatch_down else y + t), (x, y),
                                  dxfattribs={"layer": "GROUND"})
        self.defer(P_OUTLINE, f)

    def dpm(self, p0: Pt, p1: Pt, gap=None):
        gap = gap or 1.0 * self.scale
        dx, dy = p1[0] - p0[0], p1[1] - p0[1]
        L = math.hypot(dx, dy)
        nx, ny = -dy / L, dx / L
        self.line(p0, p1, "DPM")
        self.line((p0[0] + nx * gap, p0[1] + ny * gap), (p1[0] + nx * gap, p1[1] + ny * gap), "DPM")

    # --------------------------------------------------------- leaders
    def leader(self, tip: Pt, lines: Sequence[str], side="right", prefer_y=None, layer="ANN"):
        self.leaders.append(LeaderReq(tip, list(lines), side, layer, prefer_y))

    def _leader_layout(self, reqs, side, extent):
        x_min, y_min, x_max, y_max = extent
        th = self.th
        gap = th * 1.6
        slots, cursor = [], None
        for r in reqs:
            want = r.prefer_y if r.prefer_y is not None else r.tip[1]
            h = len(r.lines) * gap
            y = want if cursor is None else min(want, cursor - gap * 0.4)
            slots.append(y)
            cursor = y - h
        col_x = x_max + 14 * th if side == "right" else x_min - 14 * th
        elbow_x = x_max + 6 * th if side == "right" else x_min - 6 * th
        paths = []
        for r, y in zip(reqs, slots):
            tail_end = col_x - (0.5 * th if side == "right" else -0.5 * th)
            paths.append([r.tip, (elbow_x, y), (tail_end, y)])
        return slots, col_x, paths

    @staticmethod
    def _count_cross(paths):
        flat = [(i, a, b) for i, p in enumerate(paths) for a, b in zip(p[:-1], p[1:])]
        n = 0
        for (i, a, b) in flat:
            for (j, c, d_) in flat:
                if j > i and _seg_intersect(a, b, c, d_):
                    n += 1
        return n

    def _flush_leaders(self, extent: Tuple[float, float, float, float]):
        th = self.th
        gap = th * 1.6
        for side in ("right", "left"):
            reqs = [r for r in self.leaders if r.side == side]
            if not reqs:
                continue
            reqs.sort(key=lambda r: -(r.prefer_y if r.prefer_y is not None else r.tip[1]))
            # hill-climb on adjacent swaps to remove crossings
            best = self._count_cross(self._leader_layout(reqs, side, extent)[2])
            improved = best > 0
            guard = 0
            while improved and guard < 200:
                improved = False
                guard += 1
                for k in range(len(reqs) - 1):
                    trial = list(reqs)
                    trial[k], trial[k + 1] = trial[k + 1], trial[k]
                    c = self._count_cross(self._leader_layout(trial, side, extent)[2])
                    if c < best:
                        reqs, best, improved = trial, c, True
            slots, col_x, paths = self._leader_layout(reqs, side, extent)
            for r, y, path in zip(reqs, slots, paths):
                layer = r.layer

                def f(path=path, layer=layer):
                    self.msp.add_lwpolyline(path, dxfattribs={"layer": layer})
                    self.msp.add_circle(path[0], 0.35 * th, dxfattribs={"layer": layer})
                self.defer(P_ANN, f)
                for i, s in enumerate(r.lines):
                    self.text(s, (col_x, y - i * gap), align="left" if side == "right" else "right", layer=r.layer)
            if best:
                self.issues.warn("LEADER-CROSS", f"{best} leader crossing(s) remain on the {side} side")

    # ---------------------------------------------------------- title
    def title_block(self, x, y, title, subtitle=None):
        self.text(title, (x, y), h=self.th * 1.8, layer="TITLE", align="center")
        w = len(title) * 0.62 * self.th * 1.8
        self.line((x - w / 2, y - self.th * 1.5), (x + w / 2, y - self.th * 1.5), "TITLE")
        if subtitle:
            self.text(subtitle, (x, y - self.th * 3.2), h=self.th, layer="TITLE", align="center")

    # ----------------------------------------------------- collision checks
    def check_text_collisions(self):
        n = 0
        tb = self.text_boxes
        for i in range(len(tb)):
            for j in range(i + 1, len(tb)):
                if _box_overlap(tb[i][:4], tb[j][:4]):
                    self.issues.warn("TEXT-OVERLAP", f"'{tb[i][4]}' overlaps '{tb[j][4]}'")
                    n += 1
        for (x0, y0, x1, y1, s) in tb:
            for (a0, b0, a1, b1, nm) in self.occupied:
                # text may legitimately sit inside a void; only components
                # flagged opaque are in occupied.
                if _box_overlap((x0, y0, x1, y1), (a0, b0, a1, b1)):
                    self.issues.warn("TEXT-ON-SOLID", f"'{s}' overlaps component {nm}")
                    n += 1
        for (x0, y0, x1, y1, s) in tb:
            for pts, nm in self.poly_occupied:
                if _poly_rect_overlap(pts, (x0, y0, x1, y1)):
                    self.issues.warn("TEXT-ON-SOLID", f"'{s}' overlaps component {nm}")
                    n += 1
        return n

    # ------------------------------------------------------------ finish
    def finish(self, extent: Optional[Tuple[float, float, float, float]] = None):
        if self._finished:
            return
        if extent is None:
            xs0 = [c.x0 for c in self.components]
            xs1 = [c.x1 for c in self.components]
            ys0 = [c.y0 for c in self.components]
            ys1 = [c.y1 for c in self.components]
            extent = (min(xs0), min(ys0), max(xs1), max(ys1))
        self._flush_leaders(extent)
        # reinforcement-vs-hatch rule (Phase 2)
        hatched_names = {n for n, m in self.hatched}
        for n in self.reinforced:
            if n in hatched_names:
                self.issues.err("HATCH-OVER-REINF", f"{n} carries bars but is hatched")
        self.check_text_collisions()
        for ph in (P_HATCH, P_OUTLINE, P_ANN, P_REINF):
            for fn in self.queue[ph]:
                fn()
        self._finished = True

    def save(self, path: str):
        self.doc.saveas(path)

    # ------------------------------------------------------------- audit
    def audit_text(self) -> str:
        out = []
        out.append("GEOMETRY TABLE")
        out.append(f"{'Name':34s}{'View':8s}{'X0':>9s}{'X1':>9s}{'Y0':>9s}{'Y1':>9s}{'W':>8s}{'H':>8s}  {'Hatch':10s}{'Break edges'}")
        for c in self.components:
            out.append(f"{c.name:34s}{c.view:8s}{c.x0:9.0f}{c.x1:9.0f}{c.y0:9.0f}{c.y1:9.0f}{c.w:8.0f}{c.h:8.0f}  {c.hatch:10s}{c.breaks}")
        out.append("")
        out.append("BREAK LINE TABLE")
        out.append(f"{'Element':30s}{'Edge':18s}{'Orientation':13s}{'X or Y':>10s}  Span")
        for b in self.breaks:
            out.append(f"{b.element:30s}{b.edge:18s}{b.orientation:13s}{b.pos:10.0f}  {b.span[0]:.0f}..{b.span[1]:.0f}")
        if not self.breaks:
            out.append("(none)")
        out.append("")
        out.append("REINFORCEMENT TABLE")
        out.append(f"{'Bar ref':18s}{'Type':26s}{'Position':20s}{'Radius':>8s}  Label / X positions")
        for b in self.bars:
            out.append(f"{b.ref:18s}{b.kind:26s}{b.pos:20s}{b.radius:8.1f}  {b.label}  {b.xs}")
        if not self.bars:
            out.append("(no reinforcement drawn)")
        out.append("")
        out.append("ISSUES")
        if not self.issues:
            out.append("(none)")
        for i in self.issues:
            out.append(str(i))
        return "\n".join(out)


# --------------------------------------------------------------------------
# geometry utilities
# --------------------------------------------------------------------------
def arc_pts(cx, cy, r, a0, a1, n=48):
    """Points along an arc from angle a0 to a1 (degrees, either direction)."""
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def sph_radius(half_chord, rise):
    """Radius of a spherical segment from half chord and rise."""
    return (half_chord ** 2 + rise ** 2) / (2.0 * rise)


def _box_overlap(a, b, eps=1e-6):
    return not (a[2] <= b[0] + eps or b[2] <= a[0] + eps or a[3] <= b[1] + eps or b[3] <= a[1] + eps)


def revolved_volume(poly):
    """Volume (mm^3) of the solid made by revolving a closed polygon (all x >= 0) about the y axis
    (Pappus: V = 2 pi * centroid_x * area)."""
    n = len(poly)
    a2 = cx6 = 0.0
    for i in range(n):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % n]
        cr = x0 * y1 - x1 * y0
        a2 += cr
        cx6 += (x0 + x1) * cr
    if abs(a2) < 1e-12:
        return 0.0
    area = a2 / 2.0
    cx = cx6 / (6.0 * area)
    return abs(2.0 * math.pi * cx * area)


def _pt_in_poly(pt, poly):
    x, y = pt
    inside = False
    n = len(poly)
    for i in range(n):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % n]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1 + 1e-12) + x1:
            inside = not inside
    return inside


def _poly_rect_overlap(poly, r):
    x0, y0, x1, y1 = r
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    if any(_pt_in_poly(c, poly) for c in corners):
        return True
    if any(x0 < px < x1 and y0 < py < y1 for px, py in poly):
        return True
    n = len(poly)
    rect_edges = list(zip(corners, corners[1:] + corners[:1]))
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        for c, d in rect_edges:
            if _seg_intersect(a, b, c, d):
                return True
    return False


def _ccw(a, b, c):
    return (c[1] - a[1]) * (b[0] - a[0]) - (b[1] - a[1]) * (c[0] - a[0])


def _seg_intersect(a, b, c, d):
    if a == c or a == d or b == c or b == d:
        return False
    d1, d2 = _ccw(a, b, c), _ccw(a, b, d)
    d3, d4 = _ccw(c, d, a), _ccw(c, d, b)
    return (d1 * d2 < 0) and (d3 * d4 < 0)


def fillet_polyline(pts: List[Pt], r: float):
    """Convert a polyline with sharp corners to (x,y,bulge) vertices with
    tangent arcs of radius r.  Returns (verts, developed centreline length).
    Raises ValueError if a leg is too short to accommodate the bend."""
    n = len(pts)
    if n < 3 or r <= 0:
        L = sum(math.dist(pts[i], pts[i + 1]) for i in range(n - 1))
        return [(p[0], p[1], 0.0) for p in pts], L
    verts: List[Tuple[float, float, float]] = [(pts[0][0], pts[0][1], 0.0)]
    length = 0.0
    prev_end = pts[0]
    for i in range(1, n - 1):
        p0, p1, p2 = pts[i - 1], pts[i], pts[i + 1]
        u1 = _unit(p1[0] - p0[0], p1[1] - p0[1])
        u2 = _unit(p2[0] - p1[0], p2[1] - p1[1])
        cross = u1[0] * u2[1] - u1[1] * u2[0]
        dot = max(-1.0, min(1.0, u1[0] * u2[0] + u1[1] * u2[1]))
        delta = math.acos(dot)  # turn angle
        if delta < 1e-6:
            continue
        t = r * math.tan(delta / 2)
        l1 = math.dist(p0, p1)
        l2 = math.dist(p1, p2)
        if t > l1 + 1e-6 or t > l2 + 1e-6:
            raise ValueError(f"bend radius {r:.0f} needs tangent length {t:.0f} > leg {min(l1, l2):.0f}")
        a = (p1[0] - u1[0] * t, p1[1] - u1[1] * t)
        b = (p1[0] + u2[0] * t, p1[1] + u2[1] * t)
        bulge = math.tan(delta / 4) * (1 if cross > 0 else -1)
        verts[-1] = (verts[-1][0], verts[-1][1], 0.0)
        verts.append((a[0], a[1], bulge))
        verts.append((b[0], b[1], 0.0))
        length += math.dist(prev_end, a) + r * delta
        prev_end = b
    verts.append((pts[-1][0], pts[-1][1], 0.0))
    length += math.dist(prev_end, pts[-1])
    return verts, length


def _unit(x, y):
    L = math.hypot(x, y)
    return (x / L, y / L)


def sort_unique(vals, tol=1e-6):
    out = []
    for v in sorted(vals):
        if not out or abs(v - out[-1]) > tol:
            out.append(v)
    return out
