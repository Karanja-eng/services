#!/usr/bin/env python3
"""
Parametric RC column-base (pad footing + column) DXF template  (ezdxf, mm).

Everything drawn (geometry, dimension text, bar labels, leaders, plan/section/
elevation) derives from ONE `Params` object.  `Template.check()` returns
deterministic engineering/geometry issues; `Template.draw()` refuses to draw
when an ERROR exists unless force=True.

RULE STATUS
  Checks tagged [GEOM]  are pure geometry (certain).
  Checks tagged [UNVERIFIED] use a code-style rule of thumb that is NOT
  established in project knowledge: they are WARN only and every number is an
  input, never a hidden constant.  Confirm against BS 8110 / BS 8666 / the
  project specification before relying on them.
"""
import math
from dataclasses import dataclass, field
from typing import Optional
import ezdxf
from ezdxf.enums import TextEntityAlignment as TA

SQ2 = math.sqrt(2.0)


# ----------------------------------------------------------------------
# INPUTS
# ----------------------------------------------------------------------
@dataclass
class BarSet:
    dia: float
    n: int
    spacing: float

    def label(self):
        return f"{self.n} D{self.dia:g}-{self.spacing:g}"


@dataclass
class Params:
    scale: float = 25.0
    # footing / blinding
    foot_L: float = 2000.0           # along X (elevation direction)
    foot_B: float = 2000.0           # along Y
    foot_T: float = 500.0
    blind_T: float = 50.0
    cover: float = 40.0              # footing cover to all bars (ASSUMED if not on drawing)
    min_cover: Optional[float] = None  # project-specified minimum cover, if known
    agg: float = 20.0                # max aggregate size (ASSUMED) used for clear spacing
    # column
    col_b: float = 400.0             # along X
    col_h: float = 400.0             # along Y
    ecc_x: float = 0.0
    ecc_y: float = 0.0
    col_cover: float = 40.0
    corner_dia: float = 20.0
    mid_dia: float = 16.0
    mid_on_xfaces: bool = True       # mid bar on top/bottom faces of section
    mid_on_yfaces: bool = True       # mid bar on left/right faces
    link_dia: float = 8.0
    link_spacing: float = 150.0
    diamond_link: bool = True
    hook_len: float = 80.0           # 135deg link hook straight length (input, UNVERIFIED default 10d)
    # footing mats
    mat_x: BarSet = field(default_factory=lambda: BarSet(16, 12, 150))  # run along X, spread along Y  (B2)
    mat_y: BarSet = field(default_factory=lambda: BarSet(16, 12, 150))  # run along Y, spread along X  (B1)
    bottom_layer: str = "x"          # which mat is lowest: 'x' or 'y'
    rep_x_idx: int = 2               # representative bar index shown in plan for mat_y (B1)
    rep_y_idx: int = 2               # ... for mat_x (B2)
    plan_hook_symbol: Optional[float] = None   # symbolic length of upturn in plan (default 10% of footing)
    # bend formers as multiples of bar dia (UNVERIFIED defaults; inputs)
    former_main: float = 4.0
    former_link: float = 2.0
    # starter bars
    starter_foot_len: float = 300.0
    starter_foot_dir: int = -1       # -1 foot points away from column centre on left bar (as reference)
    req_anchorage: Optional[float] = None   # required anchorage length if known; checked if given
    # slab / levels (None slab -> no slab drawn)
    slab_soffit_h: Optional[float] = 1410.0   # above footing top (scaled from reference; not dimensioned)
    slab_t: float = 200.0
    slab_over: float = 600.0
    level_offset: float = 75.0
    lap_above: float = 800.0
    col_top_h: float = 2400.0        # used only when no slab
    col_top_extra: float = 100.0
    break_lo_h: float = 1190.0
    break_gap: float = 110.0
    link_y_rel: float = -75.0        # link shown in footing, relative to footing top
    mm_upper_dims: bool = True       # 75 / 800 printed in mm as on the reference


@dataclass
class Issue:
    level: str   # ERROR / WARN / INFO
    code: str
    msg: str

    def __str__(self):
        return f"[{self.level}] {self.code}: {self.msg}"


class ConfigError(Exception):
    pass


# ----------------------------------------------------------------------
# GEOMETRY HELPERS
# ----------------------------------------------------------------------
def fillet_path(pts, radii):
    """pts: centreline vertices. radii: float or list per interior vertex.
    Returns [(x,y,bulge)] for an open lwpolyline in 'xyb' format."""
    n = len(pts)
    if not isinstance(radii, (list, tuple)):
        radii = [radii] * n
    out = [[pts[0][0], pts[0][1], 0.0]]
    for i in range(1, n - 1):
        p0, v, p1 = pts[i - 1], pts[i], pts[i + 1]
        u1 = (p0[0] - v[0], p0[1] - v[1]); l1 = math.hypot(*u1)
        u2 = (p1[0] - v[0], p1[1] - v[1]); l2 = math.hypot(*u2)
        u1 = (u1[0] / l1, u1[1] / l1); u2 = (u2[0] / l2, u2[1] / l2)
        dot = max(-1.0, min(1.0, u1[0] * u2[0] + u1[1] * u2[1]))
        th = math.acos(dot)               # interior angle
        r = radii[i]
        if r <= 0 or th > math.pi - 1e-6 or th < 1e-6:
            out.append([v[0], v[1], 0.0]); continue
        t = r / math.tan(th / 2)
        t = min(t, l1 / 2.0, l2 / 2.0)    # never eat more than half a leg
        r_eff = t * math.tan(th / 2)
        a = (v[0] + u1[0] * t, v[1] + u1[1] * t)
        b = (v[0] + u2[0] * t, v[1] + u2[1] * t)
        d1 = (-u1[0], -u1[1])
        cross = d1[0] * u2[1] - d1[1] * u2[0]
        bulge = math.tan((math.pi - th) / 4.0) * (1 if cross > 0 else -1)
        out.append([a[0], a[1], bulge]); out.append([b[0], b[1], 0.0])
    out.append([pts[-1][0], pts[-1][1], 0.0])
    return [tuple(p) for p in out]


def seg_dist(p, a, b):
    ax, ay = a; bx, by = b; px, py = p
    dx, dy = bx - ax, by - ay
    L2 = dx * dx + dy * dy
    t = 0 if L2 == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / L2))
    return math.hypot(px - (ax + t * dx), py - (ay + t * dy))


def fmt_m(v):
    return f"{v / 1000.0:.3f}"


# ----------------------------------------------------------------------
class Template:
    LAYERS = {
        "OUTLINE": (7, 50, "Continuous"), "HATCH-RC": (8, 13, "Continuous"),
        "HATCH-MASONRY": (9, 13, "Continuous"), "HATCH-BLIND": (253, 13, "Continuous"),
        "HATCH-FILL": (32, 13, "Continuous"), "HATCH-EARTH": (34, 13, "Continuous"),
        "HATCH-COLUMN": (250, 13, "Continuous"), "REINF": (1, 35, "Continuous"),
        "DPM": (4, 25, "Continuous"), "BREAKLINE": (7, 25, "Continuous"),
        "DIM": (3, 18, "Continuous"), "ANN": (2, 18, "Continuous"),
        "CENTRELINE": (6, 18, "CENTER"), "TITLE": (7, 35, "Continuous"),
    }

    def __init__(self, p: Params):
        self.p = p
        self.issues = []
        self.H = 2.5 * p.scale            # ISO 3098 2.5 mm text at plot scale
        self.TH = 3.5 * p.scale
        self.tick = 0.5 * p.scale * 1.2
        self.arrow_l, self.arrow_w = 3.0 * p.scale, 1.0 * p.scale
        self.gap, self.over = 1.2 * p.scale, 1.6 * p.scale
        self.tgap = 0.6 * p.scale
        self.dim_off = 10 * p.scale
        self.texts = []      # (label, bbox)
        self.keepouts = []   # (label, bbox)
        self.breaks, self.reinf, self.geom, self.anns = [], [], [], []
        self._derive()

    # ------------------------------------------------------------------
    def _derive(self):
        p = self.p
        # ---- footing mats
        self.mx_first = (p.foot_B - (p.mat_x.n - 1) * p.mat_x.spacing) / 2.0   # Y positions of mat_x
        self.my_first = (p.foot_L - (p.mat_y.n - 1) * p.mat_y.spacing) / 2.0   # X positions of mat_y
        # ---- layout (all derived)
        L, B = p.foot_L, p.foot_B
        self.PL = (0.0, 0.0)
        gap = 24 * p.scale
        self.CS_CX = L + 14 * p.scale + gap + p.col_b / 2 + 10 * p.scale
        self.CS_CY = B / 2.0
        self.EX0 = self.CS_CX + p.col_b / 2 + 14 * p.scale + gap + 16 * p.scale
        self.EY0 = p.foot_T + p.blind_T          # blinding underside at y=0
        # ---- elevation coordinates
        self.F_X0, self.F_X1 = self.EX0, self.EX0 + L
        self.F_YT, self.F_YB = self.EY0, self.EY0 - p.foot_T
        self.B_YB = self.F_YB - p.blind_T
        self.C_X0 = self.F_X0 + (L - p.col_b) / 2.0 + p.ecc_x
        self.C_X1 = self.C_X0 + p.col_b
        # bar layers
        dx, dy = p.mat_x.dia, p.mat_y.dia
        if p.bottom_layer == "x":
            self.y_x = self.F_YB + p.cover + dx / 2
            self.y_y = self.y_x + dx / 2 + dy / 2
        else:
            self.y_y = self.F_YB + p.cover + dy / 2
            self.y_x = self.y_y + dy / 2 + dx / 2
        self.mat_top = max(self.y_x + dx / 2, self.y_y + dy / 2)
        self.foot_y = self.mat_top + p.corner_dia / 2
        self.col_off_c = p.col_cover + p.link_dia + p.corner_dia / 2     # corner bar centre from face
        self.col_off_m = p.col_cover + p.link_dia + p.mid_dia / 2
        self.bar_x = self.C_X0 + self.col_off_c
        # levels
        self.has_slab = p.slab_soffit_h is not None
        self.brk_lo = self.EY0 + p.break_lo_h
        self.brk_hi = self.brk_lo + p.break_gap
        if self.has_slab:
            self.slab_soff = self.EY0 + p.slab_soffit_h
            self.slab_top = self.slab_soff + p.slab_t
            self.level75 = self.slab_top + p.level_offset
            self.bar_top = self.level75 + p.lap_above
            self.sl_x0, self.sl_x1 = self.C_X0 - p.slab_over, self.C_X1 + p.slab_over
        else:
            self.bar_top = self.EY0 + p.col_top_h
        self.col_top = self.bar_top + p.col_top_extra
        self.link_y = self.F_YT + p.link_y_rel
        self.n_mid = 2 * int(p.mid_on_xfaces) + 2 * int(p.mid_on_yfaces)

    # ------------------------------------------------------------------
    # CHECKS
    # ------------------------------------------------------------------
    def check(self):
        p = self.p; I = self.issues = []
        add = lambda lv, c, m: I.append(Issue(lv, c, m))
        clear_min = lambda d: max(d, p.agg + 5.0)
        # --- footing mats
        for name, bs, span, first in (("mat_x (B2)", p.mat_x, p.foot_B, self.mx_first),
                                      ("mat_y (B1)", p.mat_y, p.foot_L, self.my_first)):
            need = (bs.n - 1) * bs.spacing + bs.dia + 2 * p.cover
            if need > span + 1e-6:
                add("ERROR", "GEOM-MAT-FIT",
                    f"{name} {bs.label()}: needs {need:.0f} mm (bars + cover) but footing is {span:.0f} mm")
            elif first - bs.dia / 2 < p.cover - 1e-6:
                add("ERROR", "GEOM-MAT-COVER", f"{name}: end-bar cover {first - bs.dia / 2:.0f} < cover {p.cover:.0f}")
            if bs.spacing - bs.dia < clear_min(bs.dia) - 1e-6:
                add("WARN", "UNVERIFIED-SPACING",
                    f"{name}: clear spacing {bs.spacing - bs.dia:.0f} < max(bar dia, agg+5)={clear_min(bs.dia):.0f} "
                    f"(rule of thumb, confirm)")
        # --- cover
        for lbl, cv, d in (("footing", p.cover, max(p.mat_x.dia, p.mat_y.dia)),
                           ("column", p.col_cover, p.link_dia)):
            if cv < d:
                add("WARN", "UNVERIFIED-COVER", f"{lbl} cover {cv:.0f} < bar dia {d:.0f} (rule of thumb, confirm)")
            if p.min_cover is not None and cv < p.min_cover:
                add("ERROR", "COVER-MIN", f"{lbl} cover {cv:.0f} < project minimum {p.min_cover:.0f}")
        if p.min_cover is None:
            add("INFO", "COVER-INPUT", "no project minimum cover supplied: cover vs exposure NOT verified")
        # --- depth stack
        top_foot = self.foot_y + p.corner_dia / 2
        if top_foot > self.F_YT - p.cover + 1e-6:
            add("ERROR", "GEOM-STACK", f"mats + starter foot reach {top_foot - self.F_YB:.0f} mm above underside; "
                f"leaves < cover below footing top ({p.foot_T - p.cover:.0f} available)")
        leg_h = (self.F_YT - p.cover) - self.y_x
        fm = p.former_main * p.mat_x.dia
        if leg_h < fm / 2 + p.mat_x.dia:
            add("ERROR", "GEOM-UPTURN", f"upturn leg height {leg_h:.0f} too small for bend (former {fm:.0f})")
        # --- anchorage
        avail = (self.F_YT - self.foot_y) + p.starter_foot_len
        if p.req_anchorage is None:
            add("INFO", "ANCHORAGE-INPUT",
                f"anchorage NOT verified: {avail:.0f} mm available (vertical + foot); supply req_anchorage to check")
        elif avail < p.req_anchorage:
            add("ERROR", "ANCHORAGE", f"available {avail:.0f} < required {p.req_anchorage:.0f}")
        # --- column in footing / break order
        if self.C_X0 < self.F_X0 or self.C_X1 > self.F_X1 or abs(p.ecc_y) + p.col_h / 2 > p.foot_B / 2:
            add("ERROR", "GEOM-COL-OUT", "column footprint outside footing")
        if not (self.F_YT < self.brk_lo < self.brk_hi < self.bar_top):
            add("ERROR", "GEOM-BREAK", "column break not between footing top and bar top")
        if self.has_slab and not (self.brk_hi < self.slab_soff):
            add("WARN", "GEOM-BREAK-SLAB", "column break is above slab soffit")
        # --- column section
        self._section_checks(add, clear_min)
        if p.link_spacing > 12 * min(p.corner_dia, p.mid_dia):
            add("WARN", "UNVERIFIED-LINK-SPACING",
                f"link spacing {p.link_spacing:.0f} > 12 x smallest bar ({12 * min(p.corner_dia, p.mid_dia):.0f}) "
                f"(rule of thumb, confirm)")
        if p.diamond_link and self.n_mid < 4:
            add("ERROR", "GEOM-DIAMOND", "diamond link needs mid bars on all four faces")
        add("INFO", "BEND-FORMERS",
            f"bend formers {p.former_main:g}d main / {p.former_link:g}d links are inputs, NOT verified against BS 8666")
        add("INFO", "LINK-HOOKS",
            "link hook tails are symbolic (wrap the corner bar); only main legs are clash-checked")
        add("INFO", "DIAMOND-LINK",
            "diamond link restraint mechanics not established in project knowledge: drawn bearing on inner face of mid bars")
        return I

    def _section_bars(self):
        p = self.p
        hx, hy = p.col_b / 2, p.col_h / 2
        cx_, cy_ = self.CS_CX, self.CS_CY
        ocx, ocy = hx - self.col_off_c, hy - self.col_off_c
        bars = [(cx_ + sx * ocx, cy_ + sy * ocy, p.corner_dia / 2, "C") for sx in (-1, 1) for sy in (-1, 1)]
        if p.mid_on_xfaces:
            m = hy - self.col_off_m
            bars += [(cx_, cy_ + m, p.mid_dia / 2, "M"), (cx_, cy_ - m, p.mid_dia / 2, "M")]
        if p.mid_on_yfaces:
            m = hx - self.col_off_m
            bars += [(cx_ + m, cy_, p.mid_dia / 2, "M"), (cx_ - m, cy_, p.mid_dia / 2, "M")]
        return bars

    def _link_paths(self):
        """centreline paths (sharp) of outer + diamond link, used for drawing & clash checks."""
        p = self.p
        hx = p.col_b / 2 - p.col_cover - p.link_dia / 2
        hy = p.col_h / 2 - p.col_cover - p.link_dia / 2
        cx, cy = self.CS_CX, self.CS_CY
        xl, xr, yb, yt = cx - hx, cx + hx, cy - hy, cy + hy
        h = p.hook_len / SQ2
        outer = [(xl + h, yt - h), (xl, yt), (xr, yt), (xr, yb), (xl, yb),
                 (xl, yt - h - 3 * p.link_dia), (xl + h, yt - 2 * h - 3 * p.link_dia)]
        paths = [("outer", outer)]
        if p.diamond_link and self.n_mid == 4:
            my = p.col_h / 2 - self.col_off_m - (p.mid_dia / 2 + p.link_dia / 2)
            mx = p.col_b / 2 - self.col_off_m - (p.mid_dia / 2 + p.link_dia / 2)
            top, right, bot, left = (cx, cy + my), (cx + mx, cy), (cx, cy - my), (cx - mx, cy)
            end = (right[0] + (top[0] - right[0]) * 0.8, right[1] + (top[1] - right[1]) * 0.8)
            paths.append(("diamond", [top, left, bot, right, end]))
        return paths

    def _section_checks(self, add, clear_min):
        p = self.p
        bars = self._section_bars()
        for i in range(len(bars)):
            for j in range(i + 1, len(bars)):
                a, b = bars[i], bars[j]
                cl = math.hypot(a[0] - b[0], a[1] - b[1]) - a[2] - b[2]
                if cl < -1e-6:
                    add("ERROR", "GEOM-BAR-OVERLAP", f"column bars overlap ({cl:.1f} mm)")
                elif cl < clear_min(2 * max(a[2], b[2])) - 1e-6:
                    add("WARN", "UNVERIFIED-COL-SPACING",
                        f"column bar clear spacing {cl:.0f} < {clear_min(2 * max(a[2], b[2])):.0f} (rule of thumb, confirm)")
        for nm, path in self._link_paths():
            if nm == "outer":
                path = path[1:5] + [path[5]] if False else path[1:6]   # main legs only; hook tails wrap the corner bar (symbolic)
            for bx, by, br, _ in bars:
                d = min(seg_dist((bx, by), path[k], path[k + 1]) for k in range(len(path) - 1))
                if d < br + p.link_dia / 2 - 0.01:
                    add("ERROR", "GEOM-LINK-CLASH", f"{nm} link overlaps a bar by {br + p.link_dia / 2 - d:.1f} mm")
        if 2 * p.col_cover + 2 * p.link_dia + 2 * p.corner_dia >= min(p.col_b, p.col_h):
            add("ERROR", "GEOM-COL-TOO-SMALL", "cover + link + bars exceed column size")

    # ------------------------------------------------------------------
    # DRAW PRIMITIVES
    # ------------------------------------------------------------------
    def _bbox(self, s, pos, h, align, rot):
        w = len(s) * 0.62 * h
        x0, x1 = {TA.BOTTOM_LEFT: (0, w), TA.BOTTOM_CENTER: (-w / 2, w / 2), TA.BOTTOM_RIGHT: (-w, 0)}[align]
        c, sn = math.cos(math.radians(rot)), math.sin(math.radians(rot))
        pts = [(x * c - y * sn + pos[0], x * sn + y * c + pos[1]) for x in (x0, x1) for y in (0, h)]
        return (min(q[0] for q in pts), min(q[1] for q in pts), max(q[0] for q in pts), max(q[1] for q in pts))

    def text(self, s, pos, layer="ANN", h=None, align=TA.BOTTOM_LEFT, rot=0.0):
        h = h or self.H
        t = self.msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
        t.set_placement(pos, align=align)
        self.texts.append((s, self._bbox(s, pos, h, align, rot)))

    def poly(self, pts, layer, closed=False, width=0.0):
        attr = {"layer": layer}
        if width:
            attr["const_width"] = width
        return self.msp.add_lwpolyline(pts, close=closed, dxfattribs=attr)

    def bar_poly(self, pts, radii, dia, layer="REINF"):
        self.msp.add_lwpolyline(fillet_path(pts, radii), format="xyb",
                                dxfattribs={"layer": layer, "const_width": dia})

    def line(self, a, b, layer):
        self.msp.add_line(a, b, dxfattribs={"layer": layer})

    def rect(self, x0, y0, x1, y1, layer, keep=None):
        self.poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], layer, closed=True)
        if keep:
            self.keepouts.append((keep, (x0, y0, x1, y1)))

    def hatch(self, pts, layer, pattern, scale, angle=0.0):
        h = self.msp.add_hatch(dxfattribs={"layer": layer})
        h.set_pattern_fill(pattern, scale=scale, angle=angle)
        h.paths.add_polyline_path(pts, is_closed=True)

    def solid_bar(self, cx, cy, r, layer="REINF"):
        h = self.msp.add_hatch(dxfattribs={"layer": layer})
        h.set_solid_fill()
        h.paths.add_edge_path().add_arc((cx, cy), r, 0, 360)
        self.msp.add_circle((cx, cy), r, dxfattribs={"layer": layer})

    def hbreak(self, x0, x1, y, amp, el, edge):
        mid, d = (x0 + x1) / 2, (x1 - x0) / 6
        self.poly([(x0, y), (mid - d, y), (mid - d / 3, y + amp), (mid + d / 3, y - amp), (mid + d, y), (x1, y)], "BREAKLINE")
        self.breaks.append((el, edge, "horizontal", f"Y={y:.0f}", f"X {x0:.0f}..{x1:.0f}"))

    def vbreak(self, x, y0, y1, amp, el, edge):
        mid, d = (y0 + y1) / 2, (y1 - y0) / 6
        self.poly([(x, y0), (x, mid - d), (x + amp, mid - d / 3), (x - amp, mid + d / 3), (x, mid + d), (x, y1)], "BREAKLINE")
        self.breaks.append((el, edge, "vertical", f"X={x:.0f}", f"Y {y0:.0f}..{y1:.0f}"))

    def _tick(self, x, y):
        t = self.tick
        self.line((x - t, y - t), (x + t, y + t), "DIM")

    def arrow(self, tip, d, layer, solid):
        n = math.hypot(*d); ux, uy = d[0] / n, d[1] / n
        k = 1.0 if solid else 0.8
        bx, by = tip[0] - ux * self.arrow_l * k, tip[1] - uy * self.arrow_l * k
        px, py = -uy * self.arrow_w / 2, ux * self.arrow_w / 2
        if solid:
            self.msp.add_solid([tip, (bx + px, by + py), (bx - px, by - py), (bx - px, by - py)], dxfattribs={"layer": layer})
        else:
            self.poly([tip, (bx + px, by + py), (bx - px, by - py)], layer, closed=True)

    def dim_h(self, x0, x1, yd, yref, txt):
        s = 1 if yd >= yref else -1
        for x in (x0, x1):
            self.line((x, yref + s * self.gap), (x, yd + s * self.over), "DIM"); self._tick(x, yd)
        self.line((x0, yd), (x1, yd), "DIM")
        w = len(txt) * 0.62 * self.H
        if w + 2 * self.tgap > abs(x1 - x0):   # text does not fit: put outside, right of segment
            self.text(txt, (x1 + self.tgap * 2, yd + self.tgap), "DIM", align=TA.BOTTOM_LEFT)
        else:
            self.text(txt, ((x0 + x1) / 2, yd + self.tgap), "DIM", align=TA.BOTTOM_CENTER)

    def dim_v(self, y0, y1, xd, xref, txt, side="left"):
        s = 1 if xd >= xref else -1
        for y in (y0, y1):
            self.line((xref + s * self.gap, y), (xd + s * self.over, y), "DIM"); self._tick(xd, y)
        self.line((xd, y0), (xd, y1), "DIM")
        w = len(txt) * 0.62 * self.H
        tx = xd - self.tgap if side == "left" else xd + self.tgap + self.H
        if w + 2 * self.tgap > abs(y1 - y0):   # outside, below the segment
            self.text(txt, (tx, min(y0, y1) - w - self.tgap * 2), "DIM", align=TA.BOTTOM_LEFT, rot=90)
        else:
            self.text(txt, (tx, (y0 + y1) / 2 - w / 2), "DIM", align=TA.BOTTOM_LEFT, rot=90)

    def leader(self, tip, elbow, tail_x, above=(), below=(), hollow=True, text_x=None):
        """tip -> elbow -> horizontal tail to tail_x; text sits on the free end of the tail."""
        pts = [tip, elbow, (tail_x, elbow[1])] if elbow != tip else [tip, (tail_x, tip[1])]
        self.poly(pts, "ANN")
        d = (tip[0] - elbow[0], tip[1] - elbow[1])
        if d == (0, 0):
            d = (tip[0] - tail_x, 0)
        self.arrow(tip, d, "ANN", not hollow)
        y = elbow[1]
        x = min(elbow[0], tail_x) + self.tgap if tail_x < elbow[0] else elbow[0] + self.tgap
        if text_x is not None:
            x = text_x
        for i, s in enumerate(above):
            self.text(s, (x, y + self.tgap + i * (self.H + self.tgap)), "ANN")
        for i, s in enumerate(below):
            self.text(s, (x, y - self.tgap - self.H - i * (self.H + self.tgap)), "ANN")
        self.anns.append(((round(x), round(y)), " / ".join(list(above) + list(below))))

    # ------------------------------------------------------------------
    # COMPONENTS
    # ------------------------------------------------------------------
    def draw_plan(self):
        p = self.p; L, B = p.foot_L, p.foot_B
        self.rect(0, 0, L, B, "OUTLINE")
        self.geom.append(("PLAN footing (reinforced)", 0, L, 0, B, "none"))
        cx0 = (L - p.col_b) / 2 + p.ecc_x; cy0 = (B - p.col_h) / 2 + p.ecc_y
        h = self.msp.add_hatch(dxfattribs={"layer": "HATCH-COLUMN"}); h.set_solid_fill()
        h.paths.add_polyline_path([(cx0, cy0), (cx0 + p.col_b, cy0), (cx0 + p.col_b, cy0 + p.col_h), (cx0, cy0 + p.col_h)], is_closed=True)
        self.rect(cx0, cy0, cx0 + p.col_b, cy0 + p.col_h, "OUTLINE", keep="plan column")
        self.geom.append(("PLAN column (solid)", cx0, cx0 + p.col_b, cy0, cy0 + p.col_h, "SOLID"))
        e = 2 * self.gap
        ccx, ccy = cx0 + p.col_b / 2, cy0 + p.col_h / 2
        self.line((ccx, -e), (ccx, B + e), "CENTRELINE"); self.line((-e, ccy), (L + e, ccy), "CENTRELINE")

    def draw_section_outline(self):
        p = self.p
        x0, x1 = self.CS_CX - p.col_b / 2, self.CS_CX + p.col_b / 2
        y0, y1 = self.CS_CY - p.col_h / 2, self.CS_CY + p.col_h / 2
        self.rect(x0, y0, x1, y1, "OUTLINE", keep="column section")
        self.geom.append(("COLUMN section (reinforced)", x0, x1, y0, y1, "none"))

    def draw_footing(self):
        p = self.p
        self.rect(self.F_X0, self.F_YB, self.F_X1, self.F_YT, "OUTLINE", keep="footing")
        self.geom.append(("FOOTING elev (reinforced)", self.F_X0, self.F_X1, self.F_YB, self.F_YT, "none"))
        pts = [(self.F_X0, self.B_YB), (self.F_X1, self.B_YB), (self.F_X1, self.F_YB), (self.F_X0, self.F_YB)]
        self.hatch(pts, "HATCH-BLIND", "ANSI37", 0.25 * p.scale)
        self.poly(pts, "OUTLINE", closed=True)
        self.keepouts.append(("blinding", (self.F_X0, self.B_YB, self.F_X1, self.F_YB)))
        self.geom.append(("BLINDING (lean mix)", self.F_X0, self.F_X1, self.B_YB, self.F_YB, "ANSI37"))

    def draw_slab(self):
        if not self.has_slab:
            return
        for nm, xa, xb in (("SLAB left", self.sl_x0, self.C_X0), ("SLAB right", self.C_X1, self.sl_x1)):
            pts = [(xa, self.slab_soff), (xb, self.slab_soff), (xb, self.slab_top), (xa, self.slab_top)]
            self.hatch(pts, "HATCH-RC", "ANSI31", 0.6 * self.p.scale, 45)
            self.line((xa, self.slab_soff), (xb, self.slab_soff), "OUTLINE")
            self.line((xa, self.slab_top), (xb, self.slab_top), "OUTLINE")
            self.keepouts.append((nm, (xa, self.slab_soff, xb, self.slab_top)))
            self.geom.append((nm + " (no bars shown)", xa, xb, self.slab_soff, self.slab_top, "ANSI31"))

    def draw_column_elev(self):
        for x in (self.C_X0, self.C_X1):
            self.line((x, self.F_YT), (x, self.brk_lo), "OUTLINE")
            self.line((x, self.brk_hi), (x, self.col_top), "OUTLINE")
        self.keepouts.append(("column lower", (self.C_X0, self.F_YT, self.C_X1, self.brk_lo)))
        self.keepouts.append(("column upper", (self.C_X0, self.brk_hi, self.C_X1, self.col_top)))
        self.geom.append(("COLUMN lower (reinforced)", self.C_X0, self.C_X1, self.F_YT, self.brk_lo, "none"))
        self.geom.append(("COLUMN upper (reinforced)", self.C_X0, self.C_X1, self.brk_hi, self.col_top, "none"))

    def draw_breaks(self):
        a = 0.2 * self.p.col_b
        self.hbreak(self.C_X0, self.C_X1, self.brk_lo, a, "COLUMN lower", "top")
        self.hbreak(self.C_X0, self.C_X1, self.brk_hi, a, "COLUMN upper", "bottom")
        self.hbreak(self.C_X0, self.C_X1, self.col_top, a, "COLUMN upper", "top")
        if self.has_slab:
            for nm, x in (("SLAB left", self.sl_x0), ("SLAB right", self.sl_x1)):
                self.vbreak(x, self.slab_soff, self.slab_top, 0.2 * self.p.slab_t, nm, "outer")

    def draw_dimensions(self):
        p = self.p; L, B = p.foot_L, p.foot_B; D = self.dim_off
        self.dim_h(0, L, -D, 0, fmt_m(L))
        self.dim_v(0, B, L + D, L, fmt_m(B), side="right")
        x0, x1 = self.CS_CX - p.col_b / 2, self.CS_CX + p.col_b / 2
        y0, y1 = self.CS_CY - p.col_h / 2, self.CS_CY + p.col_h / 2
        self.dim_h(x0, x1, y0 - 13 * p.scale, y0, fmt_m(p.col_b))
        self.dim_v(y0, y1, x1 + 13 * p.scale, x1, fmt_m(p.col_h), side="right")
        yd = self.B_YB - 8 * p.scale
        self.dim_h(self.F_X0, self.C_X0, yd, self.B_YB, fmt_m(self.C_X0 - self.F_X0))
        self.dim_h(self.C_X0, self.C_X1, yd, self.B_YB, fmt_m(p.col_b))
        self.dim_h(self.C_X1, self.F_X1, yd, self.B_YB, fmt_m(self.F_X1 - self.C_X1))
        self.dim_h(self.F_X0, self.F_X1, self.B_YB - 16 * p.scale, self.B_YB, fmt_m(L))
        xv = self.F_X0 - 8 * p.scale
        self.dim_v(self.F_YB, self.F_YT, xv, self.F_X0, fmt_m(p.foot_T))
        self.dim_v(self.B_YB, self.F_YB, xv, self.F_X0, fmt_m(p.blind_T))
        if self.has_slab:
            self.line((xv, self.F_YT), (xv, self.slab_soff), "DIM")
            self._tick(xv, self.F_YT); self._tick(xv, self.slab_soff)
            s = "D.O.S"; w = len(s) * 0.62 * self.H
            self.text(s, (xv - self.tgap, (self.F_YT + self.slab_soff) / 2 - w / 2), "DIM", align=TA.BOTTOM_LEFT, rot=90)
            xc = self.sl_x0 - 4 * p.scale
            f = (lambda v: f"{v:g}") if p.mm_upper_dims else fmt_m
            self.dim_v(self.slab_top, self.level75, xc, self.sl_x0, f(p.level_offset))
            self.dim_v(self.level75, self.bar_top, xc, self.C_X0, f(p.lap_above))

    def draw_annotations(self):
        p = self.p; H = self.H
        # starter bar label: derived mid-height of lower column, tail to the left
        t_y = self.F_YT + 0.5 * (self.brk_lo - self.F_YT)
        above = [f"4D {p.corner_dia:g}"]
        below = [f"{self.n_mid}D {p.mid_dia:g}"] if self.n_mid else []
        tail = self.bar_x - p.corner_dia / 2 - 12 * p.scale
        self.leader((self.bar_x - p.corner_dia / 2, t_y), (self.bar_x - p.corner_dia / 2, t_y), tail, above, below)
        # D8 link
        row2 = self.F_YT + 7.5 * H
        tipx = self.C_X1 - p.col_cover - 2 * p.link_dia
        self.leader((tipx, self.link_y), (tipx, row2), self.F_X1 - 2 * H, [f"D{p.link_dia:g}-{p.link_spacing:g}"],
                    text_x=self.C_X1 + self.tgap)
        # footing mats labels (left & right), spread over different bars
        ny = p.mat_y.n
        il = max(0, min(ny - 1, round(ny * 0.2)))
        ir = max(0, min(ny - 1, ny - 1 - round(ny * 0.3)))
        xl = self.F_X0 + self.my_first + il * p.mat_y.spacing
        xr = self.F_X0 + self.my_first + ir * p.mat_y.spacing
        top = self.y_y + p.mat_y.dia / 2
        self.leader((xl, top), (xl, self.F_YT + 3.5 * H), self.F_X0 + 2 * H, [p.mat_y.label()])
        self.leader((xr, top), (xr, self.F_YT + 2.0 * H), self.F_X1 - 2 * H, [p.mat_y.label()])
        # plan bar labels / spacing arrows
        L, B = p.foot_L, p.foot_B
        bx = self.my_first + p.rep_x_idx * p.mat_y.spacing
        by = self.mx_first + p.rep_y_idx * p.mat_x.spacing
        ydot = 0.62 * B; xdot = 0.87 * L
        xa, xb = self.my_first, self.my_first + (p.mat_y.n - 1) * p.mat_y.spacing
        self.line((xa, ydot), (xb, ydot), "ANN")
        self.arrow((xa, ydot), (-1, 0), "ANN", True); self.arrow((xb, ydot), (1, 0), "ANN", True)
        self.text(p.mat_y.label() + " B1", (bx + 2 * H, ydot + self.tgap), "ANN")
        self.anns.append(((round(bx), round(ydot)), p.mat_y.label() + " B1"))
        ya, yb = self.mx_first, self.mx_first + (p.mat_x.n - 1) * p.mat_x.spacing
        self.line((xdot, ya), (xdot, yb), "ANN")
        self.arrow((xdot, ya), (0, -1), "ANN", True); self.arrow((xdot, yb), (0, 1), "ANN", True)
        self.text(p.mat_x.label() + " B2", (xdot - self.tgap, by + 3 * H), "ANN", rot=90)
        self.anns.append(((round(xdot), round(by)), p.mat_x.label() + " B2"))
        self._pl = (bx, by, ydot, xdot)
        # section bar labels
        cx, cy = self.CS_CX, self.CS_CY
        lh = 0.8 * H
        for (bx_, by_, r, kind) in self._section_bars():
            d = 2 * r
            lab = f"D{d:g}"
            dxn, dyn = bx_ - cx, by_ - cy
            if abs(dyn) >= abs(dxn) and (kind == "C" or dxn == 0):
                sg = 1 if dyn > 0 else -1
                lift = 0.0
                if kind == "M":      # stagger mid label above corner labels when they would touch
                    ocx = p.col_b / 2 - self.col_off_c
                    if ocx < len(lab) * 0.62 * lh + 2 * self.tgap:
                        lift = lh + self.tgap
                q = (bx_, cy + sg * (p.col_h / 2 + 2 * self.gap + lift))
                self.line((bx_, by_), q, "ANN")
                self.text(lab, (bx_, q[1] + (self.tgap if sg > 0 else -self.tgap - lh)), "ANN", h=lh, align=TA.BOTTOM_CENTER)
                self.anns.append(((round(bx_), round(q[1] + sg)), lab + (" top" if sg > 0 else " bottom")))
            elif kind == "M":
                sg = 1 if dxn > 0 else -1
                q = (cx + sg * (p.col_b / 2 + 2 * self.gap), by_)
                self.line((bx_, by_), q, "ANN")
                self.text(lab, (q[0] + sg * self.tgap, by_ - lh / 2), "ANN", h=lh,
                          align=TA.BOTTOM_LEFT if sg > 0 else TA.BOTTOM_RIGHT)
                self.anns.append(((round(q[0] + sg), round(by_)), lab + (" right" if sg > 0 else " left")))

    def draw_titles(self):
        p = self.p; TH = self.TH
        def title(x, y, l1, l2):
            self.text(l1, (x, y), "TITLE", h=TH)
            self.text(l2, (x, y - TH - 0.8 * TH), "TITLE", h=TH)
            self.line((x, y - 0.2 * TH), (x + len(l1) * 0.62 * TH, y - 0.2 * TH), "TITLE")
            self.line((x, y - 2 * TH), (x + len(l2) * 0.62 * TH, y - 2 * TH), "TITLE")
        s = f"Scale 1:{p.scale:g}"
        title(p.foot_L * 0.075, -self.dim_off - 5 * TH, "COLUMN BASE B1a", s)
        title(self.F_X0 + p.foot_L * 0.225, self.B_YB - 16 * p.scale - 5 * TH, "COLUMN BASE B1a", s)

    # ---- reinforcement (LAST) -----------------------------------------
    def draw_reinforcement(self):
        p = self.p; R = "REINF"
        rm = lambda d, f: f * d / 2 + d / 2        # centreline bend radius from former
        # ---------------- plan
        bx, by, ydot, xdot = self._pl
        hs = p.plan_hook_symbol if p.plan_hook_symbol is not None else 0.1 * min(p.foot_L, p.foot_B)
        e = p.cover + p.mat_y.dia / 2
        self.poly([(bx - hs, p.foot_B - e), (bx, p.foot_B - e), (bx, e), (bx - hs, e)], R, width=p.mat_y.dia)
        self.solid_bar(bx, ydot, 0.5 * self.H, R)
        self.reinf.append(("B1 plan", p.mat_y.label(), f"X={bx:.0f}", f"Y {e:.0f}..{p.foot_B - e:.0f}", p.mat_y.dia / 2))
        e = p.cover + p.mat_x.dia / 2
        self.poly([(e, by + hs), (e, by), (p.foot_L - e, by), (p.foot_L - e, by + hs)], R, width=p.mat_x.dia)
        self.solid_bar(xdot, by, 0.5 * self.H, R)
        self.reinf.append(("B2 plan", p.mat_x.label(), f"Y={by:.0f}", f"X {e:.0f}..{p.foot_L - e:.0f}", p.mat_x.dia / 2))
        # ---------------- column section
        for nm, path in self._link_paths():
            if nm == "outer":
                rin = max(p.former_link * p.link_dia / 2, p.corner_dia / 2)   # bend must clear the corner bar
                self.bar_poly(path, rin + p.link_dia / 2, p.link_dia)
            else:
                self.bar_poly(path, p.former_link * p.link_dia / 2 + p.link_dia / 2, p.link_dia)
            self.reinf.append((f"link {nm}", f"D{p.link_dia:g}", "-", "section", p.link_dia / 2))
        for (x, y, r, k) in self._section_bars():
            self.solid_bar(x, y, r, R)
            self.reinf.append((f"D{2 * r:g}", "column long. (section)", f"Y={y:.0f}", f"X={x:.0f}", r))
        # ---------------- elevation
        dx, dy = p.mat_x.dia, p.mat_y.dia
        xl, xr = self.F_X0 + p.cover + dx / 2, self.F_X1 - p.cover - dx / 2
        top = self.F_YT - p.cover
        self.bar_poly([(xl, top), (xl, self.y_x), (xr, self.y_x), (xr, top)], rm(dx, p.former_main), dx)
        self.reinf.append(("mat_x long bar", p.mat_x.label(), f"Y={self.y_x:.0f}", f"X {xl:.0f}..{xr:.0f}", dx / 2))
        xs = []
        for i in range(p.mat_y.n):
            xi = self.F_X0 + self.my_first + i * p.mat_y.spacing
            self.solid_bar(xi, self.y_y, dy / 2, R); xs.append(round(xi))
        self.reinf.append(("mat_y cross bars", p.mat_y.label(), f"Y={self.y_y:.0f}", f"{xs[0]}..{xs[-1]}", dy / 2))
        self.bar_poly([(self.C_X0 + p.col_cover + p.link_dia / 2, self.link_y),
                       (self.C_X1 - p.col_cover - p.link_dia / 2, self.link_y)], 0, p.link_dia)
        self.reinf.append(("link cut", f"D{p.link_dia:g}-{p.link_spacing:g}", f"Y={self.link_y:.0f}", "col width", p.link_dia / 2))
        foot_end = self.bar_x + p.starter_foot_dir * p.starter_foot_len
        self.bar_poly([(foot_end, self.foot_y), (self.bar_x, self.foot_y), (self.bar_x, self.brk_lo)],
                      rm(p.corner_dia, p.former_main), p.corner_dia)
        self.bar_poly([(self.bar_x, self.brk_hi), (self.bar_x, self.bar_top)], 0, p.corner_dia)
        self.reinf.append(("starter/col bar", f"4D{p.corner_dia:g}", f"Y {self.foot_y:.0f}..{self.bar_top:.0f}",
                           f"X={self.bar_x:.0f}", p.corner_dia / 2))

    # ------------------------------------------------------------------
    def check_annotations(self):
        out = []
        T = self.texts
        for i in range(len(T)):
            for j in range(i + 1, len(T)):
                a, b = T[i][1], T[j][1]
                if a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]:
                    out.append(Issue("ERROR", "ANN-TEXT-OVERLAP", f"'{T[i][0]}' overlaps '{T[j][0]}'"))
        for s, a in T:
            for nm, b in self.keepouts:
                if a[0] < b[2] and b[0] < a[2] and a[1] < b[3] and b[1] < a[3]:
                    out.append(Issue("ERROR", "ANN-KEEPOUT", f"text '{s}' overlaps {nm}"))
        pos = [a[0] for a in self.anns]
        if len(set(pos)) != len(pos):
            out.append(Issue("ERROR", "ANN-DUP-POS", "two annotations share a position"))
        return out

    def draw(self, path=None, force=False):
        self.check()
        errs = [i for i in self.issues if i.level == "ERROR"]
        if errs and not force:
            raise ConfigError("\n".join(str(i) for i in errs))
        doc = ezdxf.new("R2010", setup=True)
        doc.header["$INSUNITS"] = 4; doc.header["$MEASUREMENT"] = 1; doc.header["$LUNITS"] = 2
        doc.header["$LTSCALE"] = self.p.scale
        for n, (c, lw, lt) in self.LAYERS.items():
            doc.layers.add(n, color=c, linetype=lt, lineweight=lw)
        self.msp = doc.modelspace()
        self.draw_footing(); self.draw_slab(); self.draw_plan(); self.draw_section_outline(); self.draw_column_elev()
        self.draw_breaks(); self.draw_dimensions()
        self._pre_ann = len(self.texts)
        self.draw_annotations(); self.draw_titles()
        self.draw_reinforcement()            # ALWAYS LAST
        self.issues += self.check_annotations()
        self.doc = doc
        if path:
            doc.saveas(path)
        return doc

    def report(self):
        for i in self.issues:
            print(i)
        print("\nGEOMETRY")
        for g in self.geom:
            print(f"  {g[0]:34s} X {g[1]:7.0f}..{g[2]:7.0f}  Y {g[3]:7.0f}..{g[4]:7.0f}  hatch={g[5]}")
        print("BREAKS")
        for b in self.breaks:
            print("  ", " | ".join(b))
        print("REINFORCEMENT")
        for r in self.reinf:
            print(f"  {r[0]:20s}| {r[1]:22s}| {r[2]:18s}| {r[3]:24s}| r={r[4]:.1f}")


def render_png(doc, path, size=(20, 11)):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from ezdxf.addons.drawing import RenderContext, Frontend
    from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
    fig = plt.figure(figsize=size, dpi=150, facecolor="black")
    ax = fig.add_axes([0, 0, 1, 1])
    Frontend(RenderContext(doc), MatplotlibBackend(ax)).draw_layout(doc.modelspace(), finalize=True)
    ax.set_facecolor("black")
    fig.savefig(path, facecolor="black")
    plt.close(fig)


if __name__ == "__main__":
    t = Template(Params())
    doc = t.draw("column_base_B1a.dxf")
    t.report()
    render_png(doc, "column_base_B1a_preview.png")
