#!/usr/bin/env python3
"""
Strip footing + masonry wall section template  (ezdxf, R2010, mm, drawn 1:1)  -- v2

Everything (geometry, reinforcement, dimensions, annotations, audit tables) derives from ONE
parameter set (`Params`) via ONE geometry/reinforcement model (`Geo`, `reinf_model`).
Configurations that cannot be drawn correctly are rejected with ConfigError; things the
template cannot verify are reported as WARN/INFO issues instead of being silently drawn.

Origin: top of oversite slab / DPM level (Y=0) at the LEFT edge of the footing (X=0), local to
each section.  Below DPM = negative Y.  Interior (slab/hardcore) side is the RIGHT side.
"""
import math
from dataclasses import dataclass, replace
import ezdxf
from ezdxf.enums import TextEntityAlignment as TA


class ConfigError(Exception):
    """Configuration cannot be drawn correctly / is unsupported."""


# ───────────────────────── DRAWING STANDARDS (shared by all sections) ────────
@dataclass(frozen=True)
class Std:
    ann_h: float = 35        # annotation text height
    dim_h: float = 30        # dimension text height
    title_h: float = 50
    note_h: float = 28
    char_w: float = 0.62     # text width estimate = char_w * h * n  (for collision checks)
    margin: float = 100      # footing edge -> leader elbow
    tail: float = 40         # elbow -> text
    dim_off: float = 120     # dimension line offset left of footing
    dos_off: float = 300
    break_ratio: float = 0.15
    dpm_t: float = 5
    brc_tick_pitch: float = 150
    brc_tick_len: float = 20
    brc_end_gap: float = 10
    sc_masonry: float = 14
    sc_blind: float = 6
    sc_fill: float = 14
    section_gap: float = 150


STD = Std()


# ───────────────────────── PARAMETERS ────────────────────────────────────────
@dataclass(frozen=True)
class Params:
    name: str
    foot_w: float = 800
    foot_d: float = 250
    blind_t: float = 50
    slab_t: float = 150            # 150 zone between DPM level and hardcore top (as dimensioned)
    hc_h: float = 300
    wall_t: float = 270            # ASSUMED (scaled from photo) when not dimensioned
    wall_x0: float = None          # None -> wall centred on footing
    hc_left: bool = False
    hc_right: bool = True
    cover: float = 40              # ASSUMED foundation cover when not stated (to OUTER face of link)
    bar_d: float = 12              # longitudinal bars
    link_d: float = 12
    n_bars: int = 4                # bars per layer
    link_type: str = "U"           # "U" (open, legs up) | "CLOSED" (two layers of bars)
    link_mark: str = "01"
    link_spacing: float = 200
    link_order: str = "mark_first"  # "D 12-01-200"  | "spacing_first" -> "D 12-200-01"
    bar_mark: str = "02"
    agg_size: float = 20           # INPUT: max aggregate size, used only for min clear spacing check
    brc_ref: str = "A142"
    brc_depth: float = 50          # ASSUMED depth of BRC below slab top
    dos_gap: float = 200           # drawn length of wall break (true D.O.S. not dimensioned)
    wall_above: float = 250        # wall length drawn above DPM
    wall_below_hc: float = 150     # wall drawn below hardcore before break
    lower_stub: float = 200        # wall drawn above footing after break

    @property
    def min_clear(self):           # ASSUMED rule: max(bar size, aggregate + 5) -- confirm against code
        return max(self.bar_d, self.agg_size + 5)

    @property
    def link_label(self):
        d = f"D {self.link_d:g}"
        if self.link_order == "mark_first":
            return f"{d}-{self.link_mark}-{self.link_spacing:g}"
        return f"{d}-{self.link_spacing:g}-{self.link_mark}"

    @property
    def bar_label(self):
        return f"{self.n_bars} D{self.bar_d:g}-{self.bar_mark}"


# ───────────────────────── GEOMETRY + REINFORCEMENT MODEL ────────────────────
class Geo:
    def __init__(self, p: Params, std: Std = STD):
        self.p, self.std = p, std
        self.wx0 = p.wall_x0 if p.wall_x0 is not None else (p.foot_w - p.wall_t) / 2
        self.wx1 = self.wx0 + p.wall_t
        self.y_wall_top, self.y_dpm, self.y_slab_bot = p.wall_above, 0.0, -p.slab_t
        self.y_hc_bot = self.y_slab_bot - p.hc_h
        self.y_br_up = self.y_hc_bot - p.wall_below_hc
        self.y_br_lo = self.y_br_up - p.dos_gap
        self.y_foot_top = self.y_br_lo - p.lower_stub
        self.y_foot_bot = self.y_foot_top - p.foot_d
        self.y_blind_bot = self.y_foot_bot - p.blind_t
        self.y_bracket = self.y_blind_bot - 40
        self.y_dim_w = self.y_bracket - 110
        self.y_title = self.y_dim_w - 170
        self.rw = p.foot_w - self.wx1
        self.lw = self.wx0
        self.m = reinf_model(p, self)
        self.labels = [p.link_label, p.bar_label, "B.R.C fabric", f"No. {p.brc_ref}", "500g D.P.M",
                       "300mm H/D", "fillings", "50mm blinding", f"{p.hc_h:g}"]

    @property
    def right_extent(self):          # estimated drawing extent right of footing left edge
        w = max(len(s) for s in self.labels) * self.std.char_w * self.std.ann_h
        return self.p.foot_w + self.std.margin + self.std.tail + 10 + w

    @property
    def left_extent(self):
        return self.std.dos_off + 60


@dataclass
class ReinfModel:
    link_pts: list
    link_cl_x0: float
    link_cl_x1: float
    link_cl_yb: float
    leg_top_y: float          # end of U legs / centreline of top leg of closed link
    rows: list                # y of each bar row
    xs: list                  # bar centre x
    r: float


def reinf_model(p: Params, g: "Geo") -> ReinfModel:
    d, r = p.link_d, p.bar_d / 2
    lx0, lx1 = p.cover + d / 2, p.foot_w - p.cover - d / 2            # cover to OUTER face of link
    yb = g.y_foot_bot + p.cover + d / 2
    if p.link_type == "U":
        leg_top = g.y_foot_top - p.cover                              # cut end of leg
        pts = [(lx0, leg_top), (lx0, yb), (lx1, yb), (lx1, leg_top)]
    else:
        leg_top = g.y_foot_top - p.cover - d / 2                      # top leg centreline
        pts = [(lx0, leg_top), (lx0, yb), (lx1, yb), (lx1, leg_top), (lx0 + d, leg_top)]  # open lap
    rows = [yb + d / 2 + r]
    if p.link_type == "CLOSED":
        rows.append(leg_top - d / 2 - r)
    a, b = p.cover + d + r, p.foot_w - p.cover - d - r
    xs = [(a + b) / 2] if p.n_bars == 1 else [a + i * (b - a) / (p.n_bars - 1) for i in range(p.n_bars)]
    return ReinfModel(pts, lx0, lx1, yb, leg_top, rows, xs, r)


# ───────────────────────── VALIDATION (deterministic) ────────────────────────
def validate(p: Params, std: Std = STD):
    """Returns list of (level, code, message). level in ERROR / WARN / INFO."""
    I = []
    add = lambda lv, c, m: I.append((lv, c, m))
    if p.link_type not in ("U", "CLOSED"):
        raise ConfigError(f"[{p.name}] unsupported link_type {p.link_type!r}")
    if p.hc_left and not p.hc_right:
        raise ConfigError(f"[{p.name}] annotations assume the interior side is RIGHT; mirrored sections unsupported")
    if not p.hc_right:
        raise ConfigError(f"[{p.name}] section without an interior (right) side is unsupported")
    if p.n_bars < 1:
        raise ConfigError(f"[{p.name}] n_bars must be >= 1")
    for f in ("foot_w", "foot_d", "blind_t", "slab_t", "hc_h", "wall_t", "bar_d", "link_d", "cover"):
        if getattr(p, f) <= 0:
            raise ConfigError(f"[{p.name}] {f} must be > 0")
    g = Geo(p, std)
    if g.wx0 < 0 or g.wx1 > p.foot_w:
        add("ERROR", "WALL_OUTSIDE", f"wall {g.wx0:g}..{g.wx1:g} not within footing 0..{p.foot_w:g}")
    if g.rw <= 0:
        add("ERROR", "NO_INTERIOR", "no footing projection on interior side for hardcore/slab")
    if p.hc_left and g.lw <= 0:
        add("ERROR", "NO_INTERIOR_L", "no footing projection on left side for hardcore/slab")
    m = g.m
    # vertical stack in footing
    bottom_top = p.cover + p.link_d + p.bar_d              # top of bottom bars above footing soffit
    if p.link_type == "U":
        if p.foot_d - p.cover <= bottom_top:
            add("ERROR", "LEG_SHORT", f"U-bar leg end (cover {p.cover:g} from top) does not clear bars: need foot_d > {bottom_top + p.cover:g}")
    else:
        clear_v = p.foot_d - 2 * bottom_top
        if clear_v < p.min_clear:
            add("ERROR", "VERT_CLEAR", f"vertical clear between bar layers {clear_v:g} < min {p.min_clear:g}")
    # horizontal spacing and fit
    if len(m.xs) > 1:
        clear_h = (m.xs[1] - m.xs[0]) - p.bar_d
        if clear_h < p.min_clear:
            add("ERROR", "HORIZ_CLEAR", f"clear spacing {clear_h:g} < min {p.min_clear:g} for {p.n_bars} D{p.bar_d:g}")
    if p.foot_w - 2 * (p.cover + p.link_d) < p.bar_d:
        add("ERROR", "BARS_NO_FIT", "bar does not fit between link legs")
    # slab / BRC
    if not (0 < p.brc_depth < p.slab_t):
        add("ERROR", "BRC_DEPTH", f"brc_depth {p.brc_depth:g} outside slab 0..{p.slab_t:g}")
    # breaks must not collide with the pieces they bound
    amp = std.break_ratio * p.wall_t
    for nm, seg in (("upper wall mid piece", p.hc_h + p.slab_t + p.wall_below_hc - p.slab_t),
                    ("lower wall stub", p.lower_stub), ("wall above DPM", p.wall_above)):
        if seg <= 2 * amp:
            add("ERROR", "BREAK_AMP", f"{nm} ({seg:g}) too short for break amplitude {amp:g}")
    if p.dos_gap <= 2 * amp:
        add("ERROR", "BREAK_GAP", f"break gap {p.dos_gap:g} <= 2 x amplitude {2 * amp:g}")
    # layout
    if g.rw < 120:
        add("WARN", "NARROW_PANEL", f"interior projection {g.rw:g} < 120: leader tips are cramped")
    # information the template CANNOT verify
    ecc = (g.wx0 + g.wx1) / 2 - p.foot_w / 2
    add("INFO", "ECCENTRIC", f"wall centre offset {ecc:g} from footing centre; projections L {g.wx0:g} / R {g.rw:g}. "
                             "Eccentric load / bearing not checked by this template")
    add("INFO", "ANCHORAGE", "link hooks, bar anchorage, laps and bend radii are NOT drawn (not shown in reference) and NOT verified")
    add("INFO", "MIN_CLEAR", f"min clear spacing uses assumed rule max(bar size, agg {p.agg_size:g}+5) = {p.min_clear:g}; confirm against governing code")
    add("INFO", "DPM", "DPM continuity/lap with DPC and meaning of the 150 zone are as read from the reference; not verified")
    if p.link_type == "CLOSED":
        add("WARN", "LABEL_COUNT", f"label '{p.bar_label}' counts bars per layer (reference convention); drawn bars = {2 * p.n_bars}")
    return I


# ───────────────────────── DRAWING CONTEXT / REGISTRIES ──────────────────────
class Ctx:
    def __init__(self, msp, std=STD):
        self.msp, self.std = msp, std
        self.geom, self.breaks, self.reinf = [], [], []
        self.texts = []      # (owner, x0, y0, x1, y1, string)
        self.segs = []       # (owner, a, b)  leaders / bracket lines
        self.issues = []


def box_for(pos, s, h, rot, align, std):
    w, hh = std.char_w * h * len(s), h
    x, y = pos
    if rot == 0:
        if align == TA.LEFT:
            return (x, y, x + w, y + hh)
        if align == TA.BOTTOM_CENTER:
            return (x - w / 2, y, x + w / 2, y + hh)
        return (x - w / 2, y - hh / 2, x + w / 2, y + hh / 2)       # MIDDLE_CENTER
    return (x - hh, y - w / 2, x, y + w / 2)                         # rot 90, BOTTOM_CENTER


def text(c, s, pos, h, rot=0, layer="ANN", align=TA.LEFT, owner="free"):
    t = c.msp.add_text(s, height=h, rotation=rot, dxfattribs={"layer": layer})
    t.set_placement(pos, align=align)
    c.texts.append((owner, *box_for(pos, s, h, rot, align, c.std), s))


def line(c, a, b, layer="OUTLINE"):
    c.msp.add_line(a, b, dxfattribs={"layer": layer})


def rect(c, x0, y0, x1, y1, layer="OUTLINE"):
    c.msp.add_lwpolyline([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], close=True, dxfattribs={"layer": layer})


def tick(c, p, s=18):
    line(c, (p[0] - s / 2, p[1] - s / 2), (p[0] + s / 2, p[1] + s / 2), "DIM")


def horizontal_break_pts(x0, x1, y, amp):
    mid, d = (x0 + x1) / 2, (x1 - x0) * 0.06
    return [(x0, y), (mid - 2 * d, y), (mid - d, y + amp), (mid + d, y - amp), (mid + 2 * d, y), (x1, y)]


def vertical_break_pts(x, y0, y1, amp):
    mid, d = (y0 + y1) / 2, (y1 - y0) * 0.06
    return [(x, y0), (x, mid - 2 * d), (x + amp, mid - d), (x - amp, mid + d), (x, mid + 2 * d), (x, y1)]


def shift(ox, pts):
    return [(x + ox, y) for x, y in pts]


def hatch_poly(c, pts, layer, pattern, scale, angle=0, color=None):
    h = c.msp.add_hatch(color=color or 256, dxfattribs={"layer": layer})
    h.set_pattern_fill(pattern, scale=scale, angle=angle)
    h.paths.add_polyline_path(pts, is_closed=True)


def solid_bar(c, cx, cy, radius):
    h = c.msp.add_hatch(color=1, dxfattribs={"layer": "REINF"})
    h.set_solid_fill()
    h.paths.add_polyline_path([(cx - radius, cy, 1), (cx + radius, cy, 1)], is_closed=True)
    c.msp.add_circle((cx, cy), radius, dxfattribs={"layer": "REINF"})


def arrow(c, tip, frm, size=28, layer="ANN"):
    a = math.atan2(tip[1] - frm[1], tip[0] - frm[0])
    bx, by = tip[0] - size * math.cos(a), tip[1] - size * math.sin(a)
    nx, ny = -math.sin(a) * size * 0.18, math.cos(a) * size * 0.18
    c.msp.add_solid([tip, (bx + nx, by + ny), (bx - nx, by - ny), (bx - nx, by - ny)], dxfattribs={"layer": layer})


def leader(c, owner, tip, elbow, lines, tail_x):
    c.msp.add_lwpolyline([tip, elbow, (tail_x, elbow[1])], dxfattribs={"layer": "ANN"})
    arrow(c, tip, elbow)
    c.segs += [(owner, tip, elbow), (owner, elbow, (tail_x, elbow[1]))]
    n, h = len(lines), c.std.ann_h
    for i, s in enumerate(lines):
        text(c, s, (tail_x + 10, elbow[1] + 12 + (n - 1 - i) * h * 1.3), h, owner=owner)


def dim_h(c, x0, x1, y, ext_y):
    line(c, (x0, ext_y - 10), (x0, y - 20), "DIM")
    line(c, (x1, ext_y - 10), (x1, y - 20), "DIM")
    line(c, (x0, y), (x1, y), "DIM")
    tick(c, (x0, y)); tick(c, (x1, y))
    text(c, f"{abs(x1 - x0):g}", ((x0 + x1) / 2, y + 12), c.std.dim_h, layer="DIM", align=TA.BOTTOM_CENTER)


def dim_v(c, x, y0, y1, ext_to_x):
    line(c, (ext_to_x, y0), (x + 20, y0), "DIM")
    line(c, (ext_to_x, y1), (x + 20, y1), "DIM")
    line(c, (x, y0), (x, y1), "DIM")
    tick(c, (x, y0)); tick(c, (x, y1))
    text(c, f"{abs(y1 - y0):g}", (x - 14, (y0 + y1) / 2), c.std.dim_h, rot=90, layer="DIM", align=TA.BOTTOM_CENTER)


# ───────────────────────── LAYERS ────────────────────────────────────────────
def make_layers(doc):
    for n, col, lt, lw in [
        ("OUTLINE", 7, "CONTINUOUS", 50), ("HATCH-RC", 8, "CONTINUOUS", 13), ("HATCH-MASONRY", 9, "CONTINUOUS", 13),
        ("HATCH-BLIND", 34, "CONTINUOUS", 13), ("HATCH-FILL", 32, "CONTINUOUS", 13), ("HATCH-EARTH", 253, "CONTINUOUS", 13),
        ("REINF", 1, "CONTINUOUS", 35), ("DPM", 4, "CONTINUOUS", 25), ("BREAKLINE", 7, "CONTINUOUS", 25),
        ("DIM", 3, "CONTINUOUS", 13), ("ANN", 5, "CONTINUOUS", 18), ("CENTRELINE", 6, "CENTER", 13),
        ("TITLE", 7, "CONTINUOUS", 35)]:
        doc.layers.add(n, color=col, linetype=lt, lineweight=lw)


# ───────────────────────── COMPONENTS ────────────────────────────────────────
def draw_blinding(c, ox, g):
    p = g.p
    hatch_poly(c, shift(ox, [(0, g.y_foot_bot), (p.foot_w, g.y_foot_bot), (p.foot_w, g.y_blind_bot), (0, g.y_blind_bot)]),
               "HATCH-BLIND", "ANSI37", c.std.sc_blind, color=34)
    rect(c, ox, g.y_blind_bot, ox + p.foot_w, g.y_foot_bot)
    c.geom.append((f"{p.name} Blinding", 0, p.foot_w, g.y_blind_bot, g.y_foot_bot, "ANSI37", "-"))


def draw_footing(c, ox, g):
    p = g.p      # reinforced -> NO hatch
    rect(c, ox, g.y_foot_bot, ox + p.foot_w, g.y_foot_top)
    c.geom.append((f"{p.name} Footing (RC)", 0, p.foot_w, g.y_foot_bot, g.y_foot_top, "NONE (reinforced)", "-"))


def draw_wall(c, ox, g):
    p, s = g.p, c.std
    amp = s.break_ratio * p.wall_t
    b_top = horizontal_break_pts(g.wx0, g.wx1, g.y_wall_top, amp)
    b_up = horizontal_break_pts(g.wx0, g.wx1, g.y_br_up, amp)
    b_lo = horizontal_break_pts(g.wx0, g.wx1, g.y_br_lo, amp)
    pieces = [b_top + [(g.wx1, g.y_dpm), (g.wx0, g.y_dpm)],
              [(g.wx0, g.y_slab_bot), (g.wx1, g.y_slab_bot)] + b_up[::-1],
              b_lo + [(g.wx1, g.y_foot_top), (g.wx0, g.y_foot_top)]]
    for pts in pieces:
        for ang in (0, 90):       # cross-hatch = two entities on the same boundary
            hatch_poly(c, shift(ox, pts), "HATCH-MASONRY", "ANSI31", s.sc_masonry, ang, 9)
    for x in (g.wx0, g.wx1):
        line(c, (ox + x, g.y_wall_top), (ox + x, g.y_br_up))
        line(c, (ox + x, g.y_br_lo), (ox + x, g.y_foot_top))
    line(c, (ox + g.wx0, g.y_slab_bot), (ox + g.wx1, g.y_slab_bot))
    line(c, (ox + g.wx0, g.y_foot_top), (ox + g.wx1, g.y_foot_top))
    for pts, y, nm in ((b_top, g.y_wall_top, "top"), (b_up, g.y_br_up, "end of upper"), (b_lo, g.y_br_lo, "start of lower")):
        c.msp.add_lwpolyline(shift(ox, pts), dxfattribs={"layer": "BREAKLINE"})
        c.breaks.append((f"{p.name} Wall", nm, "Horizontal", f"Y={y:g}", f"X {g.wx0:g}..{g.wx1:g}"))
    n = p.name
    c.geom += [(f"{n} Wall upper", g.wx0, g.wx1, g.y_dpm, g.y_wall_top, "ANSI31 x2 (45/135)", "top (H)"),
               (f"{n} Wall mid", g.wx0, g.wx1, g.y_br_up, g.y_slab_bot, "ANSI31 x2", "bottom (H)"),
               (f"{n} Wall slab-zone band", g.wx0, g.wx1, g.y_slab_bot, g.y_dpm, "NONE (as ref.)", "-"),
               (f"{n} Wall lower", g.wx0, g.wx1, g.y_foot_top, g.y_br_lo, "ANSI31 x2", "top (H)")]


def draw_side(c, ox, g, side):
    p, s = g.p, c.std
    xi, xo = (g.wx0, 0.0) if side == "L" else (g.wx1, p.foot_w)
    b_hc = vertical_break_pts(xo, g.y_hc_bot, g.y_slab_bot, s.break_ratio * p.hc_h)
    poly = (b_hc + [(xi, g.y_slab_bot), (xi, g.y_hc_bot)]) if side == "L" else ([(xi, g.y_hc_bot)] + b_hc + [(xi, g.y_slab_bot)])
    hatch_poly(c, shift(ox, poly), "HATCH-FILL", "GRAVEL", s.sc_fill, color=32)
    line(c, (ox + xi, g.y_hc_bot), (ox + xo, g.y_hc_bot))
    line(c, (ox + xi, g.y_slab_bot), (ox + xo, g.y_slab_bot))
    b_sl = vertical_break_pts(xo, g.y_slab_bot, g.y_dpm, s.break_ratio * p.slab_t)
    for b in (b_hc, b_sl):
        c.msp.add_lwpolyline(shift(ox, b), dxfattribs={"layer": "BREAKLINE"})
    xa, xb = sorted((xi, xo))
    c.geom += [(f"{p.name} Hardcore {side}", xa, xb, g.y_hc_bot, g.y_slab_bot, "GRAVEL", f"outer vertical x={xo:g}"),
               (f"{p.name} Slab {side}", xa, xb, g.y_slab_bot, g.y_dpm, "NONE (BRC)", f"outer vertical x={xo:g}")]
    c.breaks += [(f"{p.name} Hardcore {side}", "outer edge", "Vertical", f"X={xo:g}", f"Y {g.y_hc_bot:g}..{g.y_slab_bot:g}"),
                 (f"{p.name} Slab {side}", "outer edge", "Vertical", f"X={xo:g}", f"Y {g.y_slab_bot:g}..{g.y_dpm:g}")]


def draw_dpm(c, ox, g):
    p = g.p
    xl = 0 if p.hc_left else g.wx0
    for y in (g.y_dpm, g.y_dpm - c.std.dpm_t):
        line(c, (ox + xl, y), (ox + p.foot_w, y), "DPM")
    for x in ([xl + 60] if p.hc_left else []) + [p.foot_w - 60]:
        arrow(c, (ox + x, g.y_dpm + 22), (ox + x, g.y_dpm - 4), size=22, layer="DPM")


def draw_dimensions(c, ox, g):
    p, s = g.p, c.std
    dim_h(c, ox, ox + p.foot_w, g.y_dim_w, g.y_blind_bot)
    xe = ox + (0 if p.hc_left else g.wx0)
    dim_v(c, ox - s.dim_off, g.y_foot_bot, g.y_foot_top, ox)
    dim_v(c, ox - s.dim_off, g.y_slab_bot, g.y_dpm, xe)
    xd = ox - s.dos_off
    line(c, (xd, g.y_dpm), (xd, g.y_foot_top), "DIM")
    for y in (g.y_dpm, g.y_slab_bot, g.y_foot_top):
        tick(c, (xd, y))
    text(c, "D.O.S", (xd - 14, (g.y_slab_bot + g.y_foot_top) / 2), s.dim_h, rot=90, layer="DIM", align=TA.BOTTOM_CENTER)


def draw_annotations(c, ox, g):
    p, s, m = g.p, c.std, g.m
    ex, tx = ox + p.foot_w + s.margin, ox + p.foot_w + s.margin + s.tail
    X = lambda x: ox + x
    leader(c, "brc", (X(g.wx1 + 0.5 * g.rw), -p.brc_depth), (ex, g.y_dpm + 1.3 * p.wall_above), ["B.R.C fabric", f"No. {p.brc_ref}"], tx)
    leader(c, "dpm", (X(g.wx1 + 0.8 * g.rw), g.y_dpm - s.dpm_t / 2), (ex, g.y_dpm + 0.4 * p.wall_above), ["500g D.P.M"], tx)
    y_hc = (g.y_slab_bot + g.y_hc_bot) / 2
    leader(c, "hc", (X(g.wx1 + 0.6 * g.rw), y_hc), (ex, y_hc), [f"{p.hc_h:g}mm H/D", "fillings"], tx)
    y_lk = (m.link_cl_yb + m.leg_top_y) / 2
    leader(c, "link", (X(m.link_cl_x1), y_lk), (ex, y_lk), [p.link_label], tx)
    y_bl = g.y_foot_bot - p.blind_t / 2
    tip_x = min(p.foot_w - 5, max(m.xs[-1] + 2 * p.bar_d, p.foot_w - p.cover / 2))
    leader(c, "blind", (X(tip_x), y_bl), (ex, y_bl), [f"{p.blind_t:g}mm blinding"], tx)
    # bar bracket: verticals from bottom bars to bracket line, then out to text
    for x in m.xs:
        line(c, (X(x), m.rows[0] - m.r), (X(x), g.y_bracket), "ANN")
        c.segs.append(("bars", (X(x), m.rows[0] - m.r), (X(x), g.y_bracket)))
    line(c, (X(m.xs[0]), g.y_bracket), (tx, g.y_bracket), "ANN")
    c.segs.append(("bars", (X(m.xs[0]), g.y_bracket), (tx, g.y_bracket)))
    text(c, p.bar_label, (tx + 10, g.y_bracket + 12), s.ann_h, owner="bars")
    if p.link_type == "CLOSED":
        pass  # label convention flagged in validate()


def draw_break_note(c, ox, g):
    p, s = g.p, c.std
    y = (g.y_br_up + g.y_br_lo) / 2
    for i, t in enumerate(("BREAK = N mm of wall", "(D.O.S. not dimensioned)")):
        text(c, t, (ox + g.wx1 + 30, y + 6 - i * s.note_h * 1.3), s.note_h, owner="note")


def draw_title(c, ox, g):
    cx = ox + g.p.foot_w / 2
    text(c, f"SECTION {g.p.name}", (cx, g.y_title), c.std.title_h, layer="TITLE", align=TA.MIDDLE_CENTER)
    line(c, (cx - 210, g.y_title - 40), (cx + 210, g.y_title - 40), "TITLE")


def draw_reinforcement(c, ox, g):          # ALWAYS LAST
    p, m, s = g.p, g.m, c.std
    for sd in (["L"] if p.hc_left else []) + ["R"]:
        a, b = (0, g.wx0) if sd == "L" else (g.wx1, p.foot_w)
        c.msp.add_line((ox + a + s.brc_end_gap, -p.brc_depth), (ox + b - s.brc_end_gap, -p.brc_depth), dxfattribs={"layer": "REINF"})
        x = a + s.brc_end_gap
        while x <= b - s.brc_end_gap + 1e-9:
            line(c, (ox + x, -p.brc_depth - s.brc_tick_len / 2), (ox + x, -p.brc_depth + s.brc_tick_len / 2), "REINF")
            x += s.brc_tick_pitch
        c.reinf.append((f"BRC {p.brc_ref} ({sd})", "Fabric", f"{-p.brc_depth:g}", f"ticks @{s.brc_tick_pitch:g}", "-", f"B.R.C fabric No. {p.brc_ref}"))
    c.msp.add_lwpolyline(shift(ox, m.link_pts), dxfattribs={"layer": "REINF"})
    c.reinf.append((p.link_label, f"Link {p.link_type}", f"{m.link_cl_yb:g}..{m.leg_top_y:g}",
                    f"{m.link_cl_x0:g}, {m.link_cl_x1:g}", "-", p.link_label))
    for y in m.rows:
        for x in m.xs:
            solid_bar(c, ox + x, y, m.r)
    c.reinf.append((f"D{p.bar_d:g}-{p.bar_mark}", "Long. bars", ", ".join(f"{y:g}" for y in m.rows),
                    ", ".join(f"{x:g}" for x in m.xs), m.r, p.bar_label))


def draw_section(c, p: Params, ox: float):
    g = Geo(p, c.std)
    draw_blinding(c, ox, g); draw_footing(c, ox, g); draw_wall(c, ox, g)
    if p.hc_left:
        draw_side(c, ox, g, "L")
    draw_side(c, ox, g, "R")
    draw_dpm(c, ox, g)
    draw_dimensions(c, ox, g); draw_annotations(c, ox, g); draw_break_note(c, ox, g); draw_title(c, ox, g)
    draw_reinforcement(c, ox, g)
    return g


# ───────────────────────── LAYOUT CHECKS ─────────────────────────────────────
def _orient(a, b, c_):
    return (b[0] - a[0]) * (c_[1] - a[1]) - (b[1] - a[1]) * (c_[0] - a[0])


def segs_cross(a, b, c_, d):
    o1, o2, o3, o4 = _orient(a, b, c_), _orient(a, b, d), _orient(c_, d, a), _orient(c_, d, b)
    return (o1 * o2 < 0) and (o3 * o4 < 0)


def seg_hits_box(a, b, bx):
    x0, y0, x1, y1 = bx
    inside = lambda p: x0 < p[0] < x1 and y0 < p[1] < y1
    if inside(a) or inside(b):
        return True
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return any(segs_cross(a, b, corners[i], corners[(i + 1) % 4]) for i in range(4))


def check_layout(c: Ctx):
    out = []
    T = c.texts
    for i in range(len(T)):
        for j in range(i + 1, len(T)):
            a, b = T[i], T[j]
            if a[1] < b[3] and b[1] < a[3] and a[2] < b[4] and b[2] < a[4]:
                out.append(("ERROR", "TEXT_OVERLAP", f"'{a[5]}' overlaps '{b[5]}'"))
    S = c.segs
    for i in range(len(S)):
        for j in range(i + 1, len(S)):
            if S[i][0] != S[j][0] and segs_cross(S[i][1], S[i][2], S[j][1], S[j][2]):
                out.append(("ERROR", "LEADER_CROSS", f"leader '{S[i][0]}' crosses '{S[j][0]}'"))
    for (own, a, b) in S:
        for t in T:
            if t[0] != own and seg_hits_box(a, b, t[1:5]):
                out.append(("ERROR", "LEADER_TEXT", f"leader '{own}' runs through text '{t[5]}'"))
    return out


def check_reinforcement_clearances(p: Params, g: Geo):
    """Model-level checks: cover to link outer face, bar-to-link and bar-to-bar clearances."""
    m, out = g.m, []
    d = p.link_d
    xs = [pt[0] for pt in m.link_pts]; ys = [pt[1] for pt in m.link_pts]
    cov_l, cov_r = min(xs) - d / 2, p.foot_w - (max(xs) + d / 2)
    cov_b = (min(ys) - d / 2) - g.y_foot_bot
    cov_t = g.y_foot_top - (max(ys) + (d / 2 if p.link_type == "CLOSED" else 0))
    for nm, v in (("left", cov_l), ("right", cov_r), ("bottom", cov_b), ("top", cov_t)):
        if v < p.cover - 1e-6:
            out.append(("ERROR", "COVER", f"cover {nm} = {v:g} < {p.cover:g}"))
    for y in m.rows:
        for x in m.xs:
            if x - m.r < m.link_cl_x0 + d / 2 - 1e-6 or x + m.r > m.link_cl_x1 - d / 2 + 1e-6:
                out.append(("ERROR", "BAR_IN_LEG", "bar overlaps link leg"))
            if y - m.r < m.link_cl_yb + d / 2 - 1e-6:
                out.append(("ERROR", "BAR_IN_BASE", "bar overlaps link base"))
    return out


# ───────────────────────── COMPOSE / RUN ─────────────────────────────────────
def audit_text(c: Ctx):
    L = ["", "GEOMETRY TABLE", f"{'Name':26}{'X0':>7}{'X1':>7}{'Y0':>8}{'Y1':>8}{'W':>7}{'H':>7}  {'Hatch':20}Break edges"]
    for n, x0, x1, y0, y1, h, b in c.geom:
        L.append(f"{n:26}{x0:7g}{x1:7g}{y0:8g}{y1:8g}{abs(x1 - x0):7g}{abs(y1 - y0):7g}  {h:20}{b}")
    L += ["", "BREAK LINE TABLE"] + ["  " + " | ".join(map(str, r)) for r in c.breaks]
    L += ["", "REINFORCEMENT TABLE"] + ["  " + " | ".join(map(str, r)) for r in c.reinf]
    L += ["", "ISSUES"] + [f"  {lv:5} {code:14} {msg}" for lv, code, msg in c.issues]
    return "\n".join(L)


REFERENCE_SECTIONS = [
    Params("A-A", wall_x0=None, hc_left=True),
    Params("C-C", wall_x0=160),
    Params("D-D", wall_x0=160, link_type="CLOSED", link_order="spacing_first"),
]


def generate(sections, out="footing_sections_v2.dxf", png=None, strict=True):
    """Validate all sections, draw them side by side, run layout checks, save."""
    doc = ezdxf.new("R2010", setup=True)
    doc.header["$INSUNITS"], doc.header["$MEASUREMENT"], doc.header["$LUNITS"] = 4, 1, 2
    make_layers(doc)
    c = Ctx(doc.modelspace())
    ox = 0.0
    for i, p in enumerate(sections):
        iss = validate(p)
        c.issues += [(lv, code, f"[{p.name}] {m}") for lv, code, m in iss]
        if strict and any(lv == "ERROR" for lv, _, _ in iss):
            raise ConfigError("; ".join(f"[{p.name}] {code}: {m}" for lv, code, m in iss if lv == "ERROR"))
        g = Geo(p)
        if i:
            ox += Geo(sections[i - 1]).right_extent + STD.section_gap + g.left_extent
        draw_section(c, p, ox)
        c.issues += [(lv, code, f"[{p.name}] {m}") for lv, code, m in check_reinforcement_clearances(p, g)]
    c.issues += check_layout(c)
    if strict and any(lv == "ERROR" for lv, _, _ in c.issues):
        raise ConfigError("; ".join(f"{code}: {m}" for lv, code, m in c.issues if lv == "ERROR"))
    doc.saveas(out)
    if png:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        from ezdxf.addons.drawing import RenderContext, Frontend
        from ezdxf.addons.drawing.matplotlib import MatplotlibBackend
        from ezdxf.addons.drawing.config import Configuration, HatchPolicy, BackgroundPolicy
        fig = plt.figure(figsize=(22, 9), facecolor="white")
        ax = fig.add_axes([0, 0, 1, 1])
        cfg = Configuration(hatch_policy=HatchPolicy.SHOW_APPROXIMATE_PATTERN, background_policy=BackgroundPolicy.WHITE)
        Frontend(RenderContext(doc), MatplotlibBackend(ax), config=cfg).draw_layout(c.msp)
        fig.savefig(png, dpi=130, facecolor="white")
    return c


def main():
    c = generate(REFERENCE_SECTIONS, "footing_sections_v2.dxf", "footing_sections_v2_preview.png")
    print(audit_text(c))


if __name__ == "__main__":
    main()
