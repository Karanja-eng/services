"""General cast in-situ RC rectangular box: inspection chambers, manholes,
septic tanks (compartments), distribution / collection boxes, settlement tanks.

Section is a stepped cut along X through every pipe axis, roof opening centre
and partition ports; plan shows outline, roof openings, pipes, partitions
(hidden), hidden base/blinding projections and roof bars.

Coordinates: x=0 at outer face of left wall, y=0 at ground level GL, below
ground negative.  Every Y = absolute level - gl_level.  Plan Y (front->back)
is local to the plan drawing.

All reinforcement is positioned from ONE layout (self.layout()) used by the
validator, the drawing and the schedule so they cannot disagree.  The bar
arrangement is a drawing TEMPLATE (ASSUMED); the tool does not design it.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from kernel.core import Drafter, Component, BarRec, fillet_polyline
from kernel.rules import (Issues, area_per_m, bend_centre_radius, anchorage_length,
                          min_clear_spacing)
from kernel.schedule import Schedule


# ----------------------------------------------------------------- inputs
@dataclass
class Pipe:
    side: str            # 'L' or 'R'
    invert: float        # absolute level
    dia: float = 150.0
    role: str = "in"     # 'in' | 'out'
    y_off: Optional[float] = None    # plan offset from front internal face; None = centre
    material: str = "PVC"
    stub_in: float = 0.0
    stub_out: float = 600.0
    tee_dip: float = 0.0   # vertical tee leg below pipe invert (0 = none)
    tee_up: float = 0.0    # tee leg above pipe crown


@dataclass
class Opening:
    """Roof opening (manhole).  x0 from left internal face; yc from front internal face."""
    length: float = 600.0
    width: float = 450.0
    x0: Optional[float] = None
    yc: Optional[float] = None


@dataclass
class Port:
    invert: float          # absolute level of port invert
    dia: float = 100.0
    y_off: Optional[float] = None   # plan offset; None = centre


@dataclass
class Partition:
    x: float                       # left face, from left internal face
    t: float = 150.0
    top_gap: float = 150.0         # rising: gap between top of partition and roof soffit
    kind: str = "rising"           # "rising" (from floor) | "hanging" (from roof, baffle)
    bottom_gap: float = 300.0      # hanging: gap between baffle bottom and floor
    ports: List[Port] = field(default_factory=list)


@dataclass
class BarSpec:
    dia: float
    spacing: float


@dataclass
class BoxReinf:
    wall_v: BarSpec = field(default_factory=lambda: BarSpec(12, 200))
    wall_h: BarSpec = field(default_factory=lambda: BarSpec(10, 200))
    base_x: BarSpec = field(default_factory=lambda: BarSpec(12, 200))
    base_y: BarSpec = field(default_factory=lambda: BarSpec(12, 200))
    roof_x: BarSpec = field(default_factory=lambda: BarSpec(12, 200))
    roof_y: BarSpec = field(default_factory=lambda: BarSpec(12, 200))
    part_v: BarSpec = field(default_factory=lambda: BarSpec(10, 200))
    part_h: BarSpec = field(default_factory=lambda: BarSpec(10, 200))
    wall_curtains: int = 2
    cover: float = 40.0
    fcu: float = 30.0
    fy: float = 460.0
    hagg: float = 20.0
    hy: bool = True


ChamberReinf = BoxReinf   # backwards-compatible name


# ---------------------------------------------------------------- helpers
def _stack(face: float, dias: List[float], cover: float, direction: int) -> List[float]:
    out, cur = [], face + direction * cover
    for dia in dias:
        out.append(cur + direction * dia / 2)
        cur += direction * dia
    return out


def _layout_positions(lo, hi, spacing, dia, cover):
    a, b = lo + cover + dia / 2, hi - cover - dia / 2
    if b < a:
        return []
    n = int((b - a) // spacing) + 1
    off = (b - a - (n - 1) * spacing) / 2
    return [a + off + i * spacing for i in range(n)]


def _subtract(lo, hi, cuts: List[Tuple[float, float]]):
    """Intervals of [lo,hi] left after removing cuts."""
    out, cur = [], lo
    for a, b in sorted(cuts):
        if b <= cur:
            continue
        if a > cur:
            out.append((cur, min(a, hi)))
        cur = max(cur, b)
        if cur >= hi:
            break
    if cur < hi:
        out.append((cur, hi))
    return [(a, b) for a, b in out if b - a > 1e-6]


def _group(lengths: List[float]) -> Dict[float, int]:
    g: Dict[float, int] = {}
    for L in lengths:
        k = round(L)
        g[k] = g.get(k, 0) + 1
    return g


# ------------------------------------------------------------------ class
@dataclass
class RCBox:
    name: str = "RC BOX"
    section_name: str = "A-A"
    scale: float = 20.0
    gl_level: float = 52840.0
    level_prefix: str = "V"
    clear_len: float = 1600.0
    clear_wid: float = 1800.0
    floor_level: Optional[float] = None
    t_wall: float = 200.0
    t_base: float = 325.0
    t_roof: float = 200.0
    t_gran: float = 40.0
    t_blind: float = 75.0
    blind_proj: float = 75.0
    roof_top_offset: float = 0.0
    openings: List[Opening] = field(default_factory=lambda: [Opening()])
    partitions: List[Partition] = field(default_factory=list)
    cover_ref: str = "CAST IRON MANHOLE COVER AND FRAME|TO BS 497 REF BA-22"
    mix_rc: str = "1:1½:3"
    mix_blind: str = "1:4:8"
    pipes: List[Pipe] = field(default_factory=list)
    reinf: Optional[BoxReinf] = None
    design_basis: str = "BS8110"
    water_table_level: Optional[float] = None
    liquid_level: Optional[float] = None     # None -> outlet invert (drawn only if draw_liquid)
    draw_liquid: bool = False
    check_free_drop: bool = True          # False for liquid-holding tanks (inlet sits at liquid level)
    max_free_drop: float = 600.0          # DEFAULT - UNVERIFIED
    min_crown_clearance: float = 100.0    # DEFAULT - UNVERIFIED
    min_ligament: float = 150.0           # DEFAULT - UNVERIFIED
    min_pipe_side_clear: float = 100.0    # DEFAULT - UNVERIFIED
    assumptions: List[str] = field(default_factory=list)

    # =============================================================== geometry
    def g(self):
        t = self.t_wall
        lowest = min((p.invert for p in self.pipes), default=self.gl_level - 1500)
        floor = self.floor_level if self.floor_level is not None else lowest
        G = dict(xo0=0.0, xi0=t, xi1=t + self.clear_len, xo1=2 * t + self.clear_len,
                 y_rt=self.roof_top_offset, y_rb=self.roof_top_offset - self.t_roof,
                 y_f=floor - self.gl_level)
        G["y_bt"] = G["y_f"] - self.t_gran
        G["y_bb"] = G["y_bt"] - self.t_base
        G["y_blb"] = G["y_bb"] - self.t_blind
        G["int_h"] = G["y_rb"] - G["y_f"]
        G["Lo"] = G["xo1"]
        G["Wo"] = self.clear_wid + 2 * t
        ops = []
        for o in self.openings:
            ox = (self.clear_len - o.length) / 2 if o.x0 is None else o.x0
            x0 = G["xi0"] + ox
            yc = t + (self.clear_wid / 2 if o.yc is None else o.yc)   # from front OUTER face
            ops.append(dict(x0=x0, x1=x0 + o.length, y0=yc - o.width / 2, y1=yc + o.width / 2, o=o))
        G["ops"] = sorted(ops, key=lambda a: a["x0"])
        parts = []
        for p in self.partitions:
            x0 = G["xi0"] + p.x
            if p.kind == "hanging":
                y_lo, y_hi = G["y_f"] + p.bottom_gap, G["y_rb"]
            else:
                y_lo, y_hi = G["y_bt"], G["y_rb"] - p.top_gap
            parts.append(dict(x0=x0, x1=x0 + p.t, y_top=y_hi, y_hi=y_hi, y_lo=y_lo, p=p))
        G["parts"] = sorted(parts, key=lambda a: a["x0"])
        return G

    def lvl(self, y):
        return self.gl_level + y

    def fmt_level(self, y):
        return f"{self.level_prefix} {self.lvl(y):.0f}"

    def pipe_y(self, p):
        return p.y_off if p.y_off is not None else self.clear_wid / 2

    def pipe_zone(self, p: Pipe, margin=0.0):
        y0 = p.invert - self.gl_level
        return (y0 - margin, y0 + p.dia + margin)

    def liquid_y(self):
        if self.liquid_level is not None:
            return self.liquid_level - self.gl_level
        outs = [p for p in self.pipes if p.role == "out"]
        return (outs[0].invert - self.gl_level) if outs else None

    def compartments(self):
        """List of (x0, x1) clear compartment lengths."""
        G = self.g()
        xs = [G["xi0"]]
        for p in G["parts"]:
            xs += [p["x0"], p["x1"]]
        xs.append(G["xi1"])
        return [(xs[i], xs[i + 1]) for i in range(0, len(xs), 2)]

    # ================================================================= layout
    def layout(self):
        R = self.reinf
        G = self.g()
        c = R.cover
        dv, dh = R.wall_v.dia, R.wall_h.dia
        L = {}
        L["base_bot"] = _stack(G["y_bb"], [R.base_x.dia, R.base_y.dia, dv], c, +1)
        L["base_top"] = _stack(G["y_bt"], [R.base_x.dia, R.base_y.dia, dv], c, -1)
        L["roof_top"] = _stack(G["y_rt"], [R.roof_x.dia, R.roof_y.dia, dv], c, -1)
        L["roof_bot"] = _stack(G["y_rb"], [R.roof_x.dia, R.roof_y.dia, dv], c, +1)
        t = self.t_wall
        if R.wall_curtains == 2:
            L["wall_L"] = dict(out_h=G["xo0"] + c + dh / 2, out_v=G["xo0"] + c + dh + dv / 2,
                               in_h=G["xi0"] - c - dh / 2, in_v=G["xi0"] - c - dh - dv / 2)
            L["wall_R"] = dict(out_h=G["xo1"] - c - dh / 2, out_v=G["xo1"] - c - dh - dv / 2,
                               in_h=G["xi1"] + c + dh / 2, in_v=G["xi1"] + c + dh + dv / 2)
        else:
            L["wall_L"] = dict(out_h=G["xo0"] + t / 2 - dv / 2 - dh / 2, out_v=G["xo0"] + t / 2)
            L["wall_R"] = dict(out_h=G["xo1"] - t / 2 + dv / 2 + dh / 2, out_v=G["xo1"] - t / 2)
        L["foot"] = self.foot_length()
        L["lap"] = L["foot"]
        L["rv"] = bend_centre_radius(dv, R.hy)
        return L

    def foot_length(self) -> float:
        R = self.reinf
        La = anchorage_length(R.wall_v.dia, R.fcu, R.fy)
        return math.ceil(La / 25.0) * 25.0

    def part_foot(self) -> float:
        R = self.reinf
        return math.ceil(anchorage_length(R.part_v.dia, R.fcu, R.fy) / 25.0) * 25.0

    def wall_pieces(self, side: str, ya: float, yb: float, margin: float):
        zones = [self.pipe_zone(p, margin) for p in self.pipes if p.side == side]
        return _subtract(ya, yb, zones)

    # ============================================================= validation
    def validate(self) -> Issues:
        I = Issues()
        G = self.g()
        for nm in ("clear_len", "clear_wid", "t_wall", "t_base", "t_roof", "t_blind"):
            if getattr(self, nm) <= 0:
                I.err("DIM-NONPOS", f"{nm} must be > 0")
        if self.t_gran < 0:
            I.err("DIM-NONPOS", "t_gran must be >= 0")
        if I.errors:
            return I
        if not self.pipes:
            I.err("NO-PIPES", "needs at least one pipe")
        if G["int_h"] <= 0:
            I.err("NO-HEADROOM", f"internal height {G['int_h']:.0f} <= 0")
        outs = [p for p in self.pipes if p.role == "out"]
        ins = [p for p in self.pipes if p.role == "in"]
        if len(outs) != 1:
            I.err("OUTLET-COUNT", f"exactly one outlet required, found {len(outs)}")
        for side in ("L", "R"):
            ps = sorted((p for p in self.pipes if p.side == side), key=self.pipe_y)
            for a, b in zip(ps[:-1], ps[1:]):
                if self.pipe_y(b) - self.pipe_y(a) < (a.dia + b.dia) / 2 + 100 and \
                        not (a.invert + a.dia < b.invert or b.invert + b.dia < a.invert):
                    I.err("PIPE-OVERLAP", f"pipes on wall {side} clash")
        for p in self.pipes:
            y_inv = p.invert - self.gl_level
            y_crn = y_inv + p.dia
            if y_inv < G["y_f"] - 1e-6:
                I.err("PIPE-BELOW-FLOOR", f"pipe invert {p.invert:.0f} below floor {self.lvl(G['y_f']):.0f}")
            top = y_crn + p.tee_up
            if top > G["y_rb"] - self.min_crown_clearance + 1e-6:
                I.err("PIPE-HITS-ROOF", f"pipe/tee top {self.lvl(top):.0f} leaves < {self.min_crown_clearance:.0f} to roof soffit (DEFAULT limit)")
            if y_inv - p.tee_dip < G["y_f"] + 50 and p.tee_dip > 0:
                I.err("TEE-HITS-FLOOR", f"tee leg ends {self.lvl(y_inv - p.tee_dip):.0f}, within 50 of floor")
            yo = self.pipe_y(p)
            if yo - p.dia / 2 < self.min_pipe_side_clear or yo + p.dia / 2 > self.clear_wid - self.min_pipe_side_clear:
                I.err("PIPE-EDGE", f"pipe plan offset {yo:.0f} leaves < {self.min_pipe_side_clear:.0f} to a side wall")
            if p.stub_in < 0 or p.stub_in > self.clear_len / 2:
                I.err("PIPE-STUB", "stub_in outside 0..clear_len/2")
            if p.tee_dip > 0 and p.stub_in <= p.dia:
                I.err("TEE-STUB", "tee needs stub_in > pipe dia")
        if outs and ins:
            for p in ins:
                if p.invert < outs[0].invert - 1e-6:
                    I.err("BACKFALL", f"inlet invert {p.invert:.0f} below outlet {outs[0].invert:.0f}")
                drop = p.invert - self.lvl(G["y_f"])
                if self.check_free_drop and drop > self.max_free_drop and p.tee_dip == 0:
                    I.warn("FREE-DROP", f"inlet {p.invert:.0f} is {drop:.0f} above floor (> {self.max_free_drop:.0f}, DEFAULT UNVERIFIED limit): provide backdrop / drop connection")
        # openings
        ops = G["ops"]
        for k, a in enumerate(ops):
            if a["x0"] < G["xi0"] or a["x1"] > G["xi1"] or a["y0"] < self.t_wall or a["y1"] > self.t_wall + self.clear_wid:
                I.err("OPENING-OUT", f"opening {k+1} not inside the clear plan area")
                continue
            if min(a["x0"] - G["xi0"], G["xi1"] - a["x1"]) < self.min_ligament:
                I.warn("OPENING-LIGAMENT", f"opening {k+1} leaves < {self.min_ligament:.0f} to a wall face (DEFAULT UNVERIFIED)")
        for a, b in zip(ops[:-1], ops[1:]):
            if b["x0"] < a["x1"] + 2 * (self.reinf.cover if self.reinf else 40) and not (a["y1"] < b["y0"] or b["y1"] < a["y0"]):
                I.err("OPENING-OVERLAP", "roof openings overlap or leave no ligament")
        # partitions
        parts = G["parts"]
        for k, p in enumerate(parts):
            if p["x0"] < G["xi0"] + 300 or p["x1"] > G["xi1"] - 300:
                I.err("PART-POSITION", f"partition {k+1} within 300 of an end wall (DEFAULT limit)")
            if p["p"].kind not in ("rising", "hanging"):
                I.err("PART-KIND", "partition kind must be rising or hanging")
            if p["y_hi"] - p["y_lo"] <= 200:
                I.err("PART-HEIGHT", f"partition {k+1} height <= 200 (no useful height / gap too large)")
            for q in p["p"].ports:
                yi = q.invert - self.gl_level
                if yi < p["y_lo"] or yi + q.dia > p["y_hi"]:
                    I.err("PORT-RANGE", f"partition {k+1} port outside partition height")
                if q.dia + 2 * 50 > self.clear_wid:
                    I.err("PORT-SIZE", "port larger than width")
        for a, b in zip(parts[:-1], parts[1:]):
            if b["x0"] < a["x1"] + 300:
                I.err("PART-SPACING", "partitions closer than 300 (DEFAULT)")
        if self.water_table_level is not None:
            self._flotation(I, G)
        else:
            I.info("FLOTATION", "water_table_level not supplied: flotation check skipped")
        if self.design_basis.upper() == "BS8007":
            I.unv("BS8007", "water-retaining crack-width / minimum-steel checks NOT implemented")
        I.unv("STRUCT-DESIGN", "thicknesses and bar sizes are inputs; not designed for earth, traffic or hydrostatic load")
        if self.reinf and not I.errors:
            self._validate_reinf(I, G)
        for a in self.assumptions:
            I.info("ASSUMPTION", a)
        return I

    def _flotation(self, I, G):
        gw = self.water_table_level - self.gl_level
        if gw <= G["y_bb"]:
            I.info("FLOTATION", "water table below base: no uplift")
            return
        uplift = 9.81 * (gw - G["y_bb"]) / 1000.0 * G["Lo"] * G["Wo"] / 1e6
        w = 24.0 * self.concrete_volume()
        fs = w / uplift
        if fs < 1.1:
            I.err("FLOTATION", f"self-weight {w:.1f} kN vs uplift {uplift:.1f} kN: FoS {fs:.2f} < 1.1 (DEFAULT UNVERIFIED limit; no soil credit)")
        else:
            I.info("FLOTATION", f"FoS {fs:.2f} (self-weight only)")

    def _validate_reinf(self, I, G):
        R = self.reinf
        c = R.cover
        if R.wall_curtains not in (1, 2):
            I.err("CURTAINS", "wall_curtains must be 1 or 2")
            return
        ms = lambda d: min_clear_spacing(d, R.hagg)
        for nm, t, dias in (("base", self.t_base, [R.base_x.dia, R.base_y.dia, R.wall_v.dia]),
                            ("roof", self.t_roof, [R.roof_x.dia, R.roof_y.dia, R.wall_v.dia])):
            gap = t - 2 * c - 2 * sum(dias)
            if gap < ms(max(dias)):
                I.err("CLASH", f"{nm}: 2 layers of {dias} + cover {c:.0f} leave clear gap {gap:.0f} < {ms(max(dias)):.0f} in {t:.0f} slab")
        dh, dv = R.wall_h.dia, R.wall_v.dia
        if R.wall_curtains == 2:
            gap = self.t_wall - 2 * c - 2 * (dh + dv)
            if gap < ms(max(dh, dv)):
                I.err("CLASH", f"wall: 2 curtains leave clear gap {gap:.0f} < {ms(max(dh, dv)):.0f} in {self.t_wall:.0f} wall")
        elif self.t_wall - 2 * c < dh + dv:
            I.err("CLASH", "wall: single curtain does not fit between covers")
        for k, p in enumerate(self.partitions):
            if p.t - 2 * c < R.part_h.dia + R.part_v.dia:
                I.err("CLASH", f"partition {k+1}: thickness {p.t:.0f} too small for cover {c:.0f} + crossed bars")
        if c < 25:
            I.err("COVER", "cover < 25 mm")
        elif c < 40:
            I.warn("COVER", f"cover {c:.0f} < 40 mm (PROMPT value for foundations); confirm exposure")
        names = ["wall_v", "wall_h", "base_x", "base_y", "roof_x", "roof_y"] + (["part_v", "part_h"] if self.partitions else [])
        for nm in names:
            s = getattr(R, nm)
            if s.spacing - s.dia < ms(s.dia) - 1e-6:
                I.err("BAR-SPACING", f"{nm}: clear spacing {s.spacing - s.dia:.0f} < {ms(s.dia):.0f} (RECALLED BS 8110 3.12.11.1)")
            tt = {"wall": self.t_wall, "base": self.t_base, "roof": self.t_roof,
                  "part": (self.partitions[0].t if self.partitions else 150)}[nm.split("_")[0]]
            mx = min(750.0, 3 * (tt - c - s.dia / 2))
            if s.spacing > mx + 1e-6:
                I.warn("BAR-SPACING-MAX", f"{nm}: spacing {s.spacing:.0f} > {mx:.0f} (RECALLED 3d/750)")
        pv = area_per_m(dv, R.wall_v.spacing) * R.wall_curtains / (1000 * self.t_wall)
        if pv < 0.004:
            I.warn("MIN-STEEL-WALL-V", f"vertical steel {pv*100:.2f}% < 0.40% (RECALLED BS 8110 wall rule; verify)")
        ph = area_per_m(dh, R.wall_h.spacing) * R.wall_curtains / (1000 * self.t_wall)
        if ph < 0.0025:
            I.warn("MIN-STEEL-WALL-H", f"horizontal steel {ph*100:.2f}% < 0.25% (RECALLED BS 8110 wall rule; verify)")
        for nm, s, t in (("base_x", R.base_x, self.t_base), ("roof_x", R.roof_x, self.t_roof)):
            p = area_per_m(s.dia, s.spacing) / (1000 * t)
            if p < 0.0013:
                I.warn("MIN-STEEL-SLAB", f"{nm}: {p*100:.3f}% < 0.13% (RECALLED BS 8110 Table 3.25)")
        La = anchorage_length(dv, R.fcu, R.fy)
        foot = self.foot_length()
        if foot + 1e-6 < La:
            I.err("ANCHORAGE", f"foot {foot:.0f} < anchorage {La:.0f}")
        r = bend_centre_radius(dv, R.hy)
        if foot < r:
            I.err("BEND-FIT", f"foot {foot:.0f} shorter than bend tangent {r:.0f}")
        L = self.layout()
        y_lo, y_hi = L["base_bot"][2], L["roof_top"][2]
        if y_hi - y_lo < 4 * r:
            I.err("BEND-FIT", "wall bar run too short for both end bends")
        # wall feet must clear each other / partition feet on the same layer
        spans = [("left wall foot", G["xi0"], G["xi0"] + foot), ("right wall foot", G["xi1"] - foot, G["xi1"])]
        pf = self.part_foot() if self.partitions else 0
        for k, p in enumerate(G["parts"]):
            spans.append((f"partition {k+1} foot", p["x1"], p["x1"] + pf))
        for k, (n1, a1, b1) in enumerate(spans):
            for n2, a2, b2 in spans[k + 1:]:
                if a1 < b2 and a2 < b1:
                    I.err("FOOT-CLASH", f"{n1} [{a1:.0f},{b1:.0f}] overlaps {n2} [{a2:.0f},{b2:.0f}] on the same layer")
        for p in self.pipes:
            mg = c + dh / 2
            ya, yb = L["base_bot"][2], L["roof_top"][2]
            for (a, b) in self.wall_pieces(p.side, ya, yb, mg):
                free_end = (a > ya + 1e-6) or (b < yb - 1e-6)
                if free_end and (b - a) < La:
                    I.warn("PIPE-BAR-ANCHOR", f"wall bar piece {b-a:.0f} long beside pipe opening < straight anchorage {La:.0f} "
                                              f"(RECALLED formula); detail end bends round the trimmer - bend anchorage credit NOT applied/verified")
            if p.dia + 2 * mg > G["y_rb"] - G["y_bt"]:
                I.err("PIPE-BAR-CLASH", "pipe opening plus cover exceeds wall height")
            if p.dia > 2 * R.wall_v.spacing:
                I.warn("PIPE-TRIMMERS", f"pipe dia {p.dia:.0f} cuts > 2 vertical bars; trimmers need designer check")
        I.unv("LAP-FACTOR", "1.4 enhancement (corner / low cover laps) not applied; lap = tension anchorage length")
        I.unv("TEMPLATE-BARS", "bar arrangement (feet direction, hoops, trimmers) is a drawing template, not a design")

    # ============================================================ quantities
    def concrete_volume(self) -> float:
        G = self.g()
        vol_total = G["Lo"] * G["Wo"] * (G["y_rt"] - G["y_bb"])
        vol_void = self.clear_len * self.clear_wid * (G["y_rb"] - G["y_bt"])
        vol_open = sum(o.length * o.width * self.t_roof for o in self.openings)
        vol_pipe = sum(math.pi * (p.dia / 2) ** 2 * self.t_wall for p in self.pipes)
        vol_part = sum(p["p"].t * self.clear_wid * (p["y_hi"] - p["y_lo"]) for p in G["parts"])
        vol_port = sum(math.pi * (q.dia / 2) ** 2 * p["p"].t for p in G["parts"] for q in p["p"].ports)
        return (vol_total - vol_void - vol_open - vol_pipe + vol_part - vol_port) / 1e9

    def liquid_volume_m3(self):
        """Clear volume below the liquid level (all compartments)."""
        G = self.g()
        ly = self.liquid_y()
        if ly is None:
            return 0.0
        depth = ly - G["y_f"]
        return sum((b - a) * self.clear_wid * depth for a, b in self.compartments()) / 1e9

    # ================================================================== build
    def pipe_out_len(self):
        return max((p.stub_out for p in self.pipes), default=0)

    def build(self, check: bool = True) -> Drafter:
        I = self.validate()
        if check:
            I.raise_if_errors()
        d = Drafter(self.name, self.scale)
        d.issues.extend(I)
        G = self.g()
        self.sched = Schedule()
        self._ew = self.pipe_out_len() + 4 * d.th
        plan_top = G["y_blb"] - 24 * d.th
        self._plan = {}
        self._draw_section(d, G)
        self._draw_plan(d, G, plan_top)
        if self.reinf:
            self._draw_bars(d, G)
        xl = G["xo0"] - self.blind_proj - self._ew - 12 * d.th
        ext = (xl, plan_top - G["Wo"] - 20 * d.th, G["xo1"] + self._ew + self.blind_proj, G["y_rt"] + 14 * d.th)
        if self.reinf:
            self.sched.draw(d, ext[2] + 40 * d.th, ext[1] + 60 * d.th)
        self.extent = ext
        d.finish(ext)
        return d

    # --------------------------------------------------------------- section
    def _wall_intervals(self, side, y0, y1):
        return _subtract(y0, y1, [self.pipe_zone(p) for p in self.pipes if p.side == side])

    def _draw_section(self, d: Drafter, G):
        t = self.t_wall
        xo0, xi0, xi1, xo1 = G["xo0"], G["xi0"], G["xi1"], G["xo1"]
        y_rt, y_rb, y_bt, y_bb, y_blb, y_f = (G[k] for k in ("y_rt", "y_rb", "y_bt", "y_bb", "y_blb", "y_f"))
        bp = self.blind_proj
        ops = G["ops"]
        reinforced = self.reinf is not None
        d.add_component(Component("RC (walls+base+roof)", xo0, xo1, y_bb, y_rt, f"RC {self.mix_rc}",
                                  "none (bars)" if reinforced else "ANSI31", "-", "section"), occupy=False)
        # roof segments between openings
        roof_segs = _subtract(xo0, xo1, [(o["x0"], o["x1"]) for o in ops])
        pieces = [(xo0, y_bb, xo1, y_bt)] + [(a, y_rb, b, y_rt) for a, b in roof_segs]
        for side, (xa, xb) in (("L", (xo0, xi0)), ("R", (xi1, xo1))):
            for (a, b) in self._wall_intervals(side, y_bt, y_rb):
                pieces.append((xa, a, xb, b))
        # partitions
        for pi, pr in enumerate(G["parts"]):
            zones = [(q.invert - self.gl_level, q.invert - self.gl_level + q.dia) for q in pr["p"].ports]
            for (a, b) in _subtract(pr["y_lo"], pr["y_hi"], zones):
                pieces.append((pr["x0"], a, pr["x1"], b))
            d.components.append(Component(f"Partition {pi+1} ({pr['p'].kind})", pr["x0"], pr["x1"], pr["y_lo"], pr["y_hi"],
                                          f"RC {self.mix_rc}", "none (bars)" if reinforced else "ANSI31", "free edge open", "section"))
            for (a, b) in _subtract(pr["y_lo"], pr["y_hi"], zones):
                d.line((pr["x0"], a), (pr["x0"], b))
                d.line((pr["x1"], a), (pr["x1"], b))
            if pr["p"].kind == "rising":
                d.line((pr["x0"], pr["y_hi"]), (pr["x1"], pr["y_hi"]))
            else:
                d.line((pr["x0"], pr["y_lo"]), (pr["x1"], pr["y_lo"]))
            for z0, z1 in zones:
                d.line((pr["x0"], z0), (pr["x1"], z0))
                d.line((pr["x0"], z1), (pr["x1"], z1))
        if reinforced:
            d.reinforced.append("RC")
        else:
            for k, (a, b, c_, e) in enumerate(pieces):
                d.hatch([(a, b), (c_, b), (c_, e), (a, e)], "rc", name=f"RC{k}")
        # outline
        d.line((xo0, y_bb), (xo1, y_bb))
        for a, b in roof_segs:
            d.line((a, y_rt), (b, y_rt))
        for o in ops:
            d.line((o["x0"], y_rt), (o["x0"], y_rb))
            d.line((o["x1"], y_rt), (o["x1"], y_rb))
        for a, b in _subtract(xi0, xi1, [(o["x0"], o["x1"]) for o in ops]):
            d.line((a, y_rb), (b, y_rb))
        d.line((xi0, y_bt), (xi1, y_bt))
        for side, (xout, xin) in (("L", (xo0, xi0)), ("R", (xo1, xi1))):
            for (a, b) in self._wall_intervals(side, y_bb, y_rt):
                d.line((xout, a), (xout, b))
            for (a, b) in self._wall_intervals(side, y_bt, y_rb):
                d.line((xin, a), (xin, b))
        # granolithic
        if self.t_gran > 0:
            d.add_component(Component("Granolithic", xi0, xi1, y_bt, y_f, "granolithic", "ANSI33", "-", "section"), occupy=False)
            for a, b in _subtract(xi0, xi1, [(p["x0"], p["x1"]) for p in G["parts"] if p["p"].kind == "rising"]):
                d.hatch([(a, y_bt), (b, y_bt), (b, y_f), (a, y_f)], "screed", name="GRAN")
                d.line((a, y_f), (b, y_f))
        # blinding
        bx0, bx1 = xo0 - bp, xo1 + bp
        d.add_component(Component("Blinding", bx0, bx1, y_blb, y_bb, f"blinding {self.mix_blind}", "ANSI37", "-", "section"), occupy=False)
        d.hatch([(bx0, y_blb), (bx1, y_blb), (bx1, y_bb), (bx0, y_bb)], "blinding", name="BLIND")
        d.polyline([(bx0, y_bb), (bx0, y_blb), (bx1, y_blb), (bx1, y_bb)], "OUTLINE")
        # covers
        fh = 12.0
        for k, o in enumerate(ops):
            d.rect(o["x0"], y_rt, o["x1"], y_rt + fh)
            d.components.append(Component(f"Cover + frame {k+1}", o["x0"], o["x1"], y_rt, y_rt + fh, "cast iron", "-", "-", "section"))
        # earth + ground
        ew = self._ew
        for side in ("L", "R"):
            sgn = -1 if side == "L" else 1
            x_wall = xo0 if side == "L" else xo1
            x_bl = bx0 if side == "L" else bx1
            x_edge = x_bl + sgn * ew
            zones = sorted(self.pipe_zone(p) for p in self.pipes if p.side == side)
            cuts = sorted({y_blb, y_bb, y_rt} | {z for zz in zones for z in zz})
            for ya, yb in zip(cuts[:-1], cuts[1:]):
                if any(zl - 1e-6 <= ya and yb <= zh + 1e-6 for zl, zh in zones):
                    continue
                xr = x_bl if yb <= y_bb + 1e-6 else x_wall
                xs = sorted((x_edge, xr))
                d.hatch([(xs[0], ya), (xs[1], ya), (xs[1], yb), (xs[0], yb)], "earth", name=f"EARTH-{side}")
            d.vertical_break(x_edge, y_blb, y_rt, 0.5 * d.th, f"Earth {side}")
            d.ground_line(*(sorted((x_edge, x_wall))), y_rt)
        # liquid
        ly = self.liquid_y()
        if self.draw_liquid and ly is not None:
            for a, b in self.compartments():
                d.line((a, ly), (b, ly), "WATERLINE", "DASHED")
            d.level_marker(xi0 + 0.5 * d.th, ly, f"W.L. {self.fmt_level(ly)}", "right", 3 * d.th) if False else None
        # pipes
        for p in self.pipes:
            self._draw_pipe_section(d, G, p)
        # dimensions
        dy = y_rt + 5 * d.th
        xs = [xo0, xi0]
        for p in G["parts"]:
            xs += [p["x0"], p["x1"]]
        xs += [xi1, xo1]
        d.dim_chain_h(xs, dy, y_rt)
        # opening dims on a second row
        for o in ops:
            d.dim_h(o["x0"], o["x1"], y_rt + 9.5 * d.th, y_rt)
        xd = bx0 - ew - 6 * d.th
        d.dim_v(y_bb, y_bt, xd, bx0 - ew)
        d.dim_v(y_f, y_rb, xd, bx0 - ew)
        d.dim_v(y_rb, y_rt, xd, bx0 - ew)
        d.dim_v(y_blb, y_rt, xd - 6 * d.th, bx0 - ew)
        # levels (label above the line to keep text off the surface)
        items = [(y_f, f"FLOOR {self.fmt_level(y_f)}")]
        for p in self.pipes:
            items.append((p.invert - self.gl_level, f"INVERT {self.level_prefix} {p.invert:.0f}"))
        if self.draw_liquid and ly is not None:
            items.append((ly, f"W.L. {self.fmt_level(ly)}"))
        first_x0, first_x1 = self.compartments()[0]
        d.level_group((first_x0 + first_x1) / 2 - 7 * d.th, items, "right", length=2.5 * d.th)
        d.level_marker(xo1 + 0.5 * d.th, y_rt + 2.0 * d.th, f"G.L. {self.fmt_level(y_rt)}", "right", 3 * d.th)
        # leaders
        l1, l2 = self.cover_ref.split("|")
        o = ops[-1]
        d.leader(((o["x0"] + o["x1"]) / 2, y_rt + fh), [l1, l2], "right", prefer_y=y_rt + 12 * d.th)
        d.leader((xo1 - t * 0.5, (y_rb + y_bt) / 2 + 150), [f"{t:.0f}mm THICK R.C. WALL", f"({self.mix_rc})"], "right")
        d.leader((xo1 - 40, (y_rt + y_rb) / 2), [f"{self.t_roof:.0f}mm R.C. ({self.mix_rc}) SLAB"], "right")
        d.leader((xo1 - 80, (y_bt + y_bb) / 2), [f"{self.t_base:.0f}mm R.C. SLAB ({self.mix_rc})"], "right")
        if self.t_gran > 0:
            d.leader((xi1 - 80, (y_bt + y_f) / 2), [f"{self.t_gran:.0f}mm GRANOLITHIC"], "right")
        d.leader((xo1 - 80, (y_bb + y_blb) / 2), [f"{self.t_blind:.0f}mm BLINDING ({self.mix_blind})"], "right")
        for k, pr in enumerate(G["parts"]):
            lo_port = min([q.invert - self.gl_level for q in pr["p"].ports], default=pr["y_hi"])
            ymid = (pr["y_lo"] + lo_port) / 2
            d.text(f"{pr['p'].t:.0f}mm R.C. PARTITION", (pr["x0"] - 0.9 * d.th, ymid), h=0.8 * d.th, layer="ANN", align="center", rot=90)
        d.title_block((xo0 + xo1) / 2, y_rt + 20 * d.th, f"SECTION {self.section_name}", f"SCALE 1:{self.scale:.0f}")

    def _draw_pipe_section(self, d, G, p: Pipe):
        y_inv = p.invert - self.gl_level
        y_crn = y_inv + p.dia
        sgn = -1 if p.side == "L" else 1
        x_wall_out = G["xo0"] if p.side == "L" else G["xo1"]
        x_wall_in = G["xi0"] if p.side == "L" else G["xi1"]
        x_end = x_wall_out + sgn * p.stub_out
        x_in = x_wall_in - sgn * p.stub_in
        d.components.append(Component(f"Pipe {p.dia:.0f} {p.material} ({p.side})", min(x_end, x_in), max(x_end, x_in),
                                      y_inv, y_crn, p.material, "-", "vertical @ end", "section"))
        if p.tee_dip > 0:
            # horizontal run stops at the near face of the tee; tee legs drawn as open pipe
            r = p.dia / 2
            xa, xb = x_in - r, x_in + r
            near = xb if p.side == "R" else xa   # tee face nearer to the pipe's outer end? (pipe comes from wall)
            run_end = xa if p.side == "R" else xb
            for y in (y_inv, y_crn):
                d.line((x_end, y), (run_end, y), "PIPE")
            lo, hi = y_inv - p.tee_dip, y_crn + p.tee_up
            d.line((xa, lo), (xa, hi), "PIPE")
            d.line((xb, lo), (xb, hi), "PIPE")
            d.line((xa, hi), (xb, hi), "PIPE")
            d.leader(((xa + xb) / 2, lo), [f"TEE {p.dia:.0f}mm Ø (DIP {p.tee_dip:.0f})"], "right")
        else:
            for y in (y_inv, y_crn):
                d.line((x_end, y), (x_in, y), "PIPE")
            if p.stub_in > 0:
                d.line((x_in, y_inv), (x_in, y_crn), "PIPE")
        d.vertical_break(x_end, y_inv, y_crn, 0.25 * p.dia, f"Pipe {p.side}")
        tip = (x_wall_out + sgn * p.stub_out * 0.55, y_crn)
        d.leader(tip, [f"{p.dia:.0f}mm Ø {p.material} PIPE"], "left" if p.side == "L" else "right")

    # ------------------------------------------------------------------ plan
    def _draw_plan(self, d: Drafter, G, y_top):
        t = self.t_wall
        Wo = G["Wo"]
        y1, y0 = y_top, y_top - Wo
        xo0, xi0, xi1, xo1 = G["xo0"], G["xi0"], G["xi1"], G["xo1"]
        bp = self.blind_proj
        self._plan = dict(y0=y0, y1=y1)
        d.components.append(Component("Plan: roof outline", xo0, xo1, y0, y1, "RC", "-", "-", "plan"))
        d.polyline([(xo0, y0), (xo1, y0), (xo1, y1), (xo0, y1)], "OUTLINE", closed=True)
        d.polyline([(xi0, y0 + t), (xi1, y0 + t), (xi1, y1 - t), (xi0, y1 - t)], "HIDDEN", True, "DASHED")
        d.polyline([(xo0 - bp, y0 - bp), (xo1 + bp, y0 - bp), (xo1 + bp, y1 + bp), (xo0 - bp, y1 + bp)],
                   "HIDDEN", True, "DASHED")
        for pr in G["parts"]:
            d.polyline([(pr["x0"], y0 + t), (pr["x1"], y0 + t), (pr["x1"], y1 - t), (pr["x0"], y1 - t)],
                       "HIDDEN", True, "DASHED")
        for k, o in enumerate(G["ops"]):
            oy0, oy1 = y0 + o["y0"], y0 + o["y1"]
            d.polyline([(o["x0"], oy0), (o["x1"], oy0), (o["x1"], oy1), (o["x0"], oy1)], "OUTLINE", closed=True)
            d.line((o["x0"], oy0), (o["x1"], oy1))
            d.line((o["x0"], oy1), (o["x1"], oy0))
            d.components.append(Component(f"Plan: opening {k+1}", o["x0"], o["x1"], oy0, oy1, "cast iron", "-", "-", "plan"))
            d.dim_h(o["x0"], o["x1"], y1 + bp + 5 * d.th, y1 + bp)
        for p in self.pipes:
            yc = y0 + t + self.pipe_y(p)
            sgn = -1 if p.side == "L" else 1
            x_wo = xo0 if p.side == "L" else xo1
            x_wi = xi0 if p.side == "L" else xi1
            x_end = x_wo + sgn * p.stub_out
            x_in = x_wi - sgn * p.stub_in
            for yy in (yc - p.dia / 2, yc + p.dia / 2):
                d.line((x_end, yy), (x_wo, yy), "PIPE")
                d.line((x_wo, yy), (x_in, yy), "HIDDEN", "DASHED")
            d.vertical_break(x_end, yc - p.dia / 2, yc + p.dia / 2, 0.25 * p.dia, f"Pipe {p.side} (plan)")
            d.line((x_end, yc), (x_in, yc), "CENTRELINE", "CENTER")
            if p.tee_dip > 0:
                d.circle((x_in, yc), p.dia / 2, "HIDDEN", linetype="DASHED")
        d.line(((xo0 + xo1) / 2, y0 - bp - 3 * d.th), ((xo0 + xo1) / 2, y1 + bp + 3 * d.th), "CENTRELINE", "CENTER")
        xs = [xo0, xi0]
        for pr in G["parts"]:
            xs += [pr["x0"], pr["x1"]]
        xs += [xi1, xo1]
        d.dim_chain_h(xs, y0 - bp - 5 * d.th, y0 - bp)
        d.dim_chain_v([y0, y0 + t, y1 - t, y1], xo0 - bp - self._ew - 6 * d.th, xo0 - bp)
        o = G["ops"][0]
        d.leader(((o["x0"] + o["x1"]) / 2, y0 + (o["y0"] + o["y1"]) / 2 + 40),
                 [f"OPENING {o['o'].length:.0f} x {o['o'].width:.0f}"], "right", prefer_y=y1 - 4 * d.th)
        d.title_block((xo0 + xo1) / 2, y0 - bp - 14 * d.th, "PLAN", f"SCALE 1:{self.scale:.0f}")

    # --------------------------------------------------------- reinforcement
    def _roof_x_segments(self, ypl, G, c):
        """Straight roof X bar segments at plan y (from front outer face)."""
        cuts = [(o["x0"] - c, o["x1"] + c) for o in G["ops"] if o["y0"] - R_DIA(self) <= ypl <= o["y1"] + R_DIA(self)]
        return _subtract(G["xo0"] + c, G["xo1"] - c, cuts)

    def _draw_bars(self, d: Drafter, G):
        R = self.reinf
        c = R.cover
        L = self.layout()
        S = self.sched
        foot, lap = L["foot"], L["lap"]
        dv, dh = R.wall_v.dia, R.wall_h.dia
        xo0, xi0, xi1, xo1 = G["xo0"], G["xi0"], G["xi1"], G["xo1"]
        y_rt, y_rb, y_bt, y_bb = G["y_rt"], G["y_rb"], G["y_bt"], G["y_bb"]
        Lo, Wo = G["Lo"], G["Wo"]
        t = self.t_wall
        leaders = []

        def reg(ref, kind, pos, xs, r, label):
            d.bars.append(BarRec(ref, kind, pos, xs, r, label))

        # ---- wall vertical C-bars --------------------------------------------
        n_end = len(_layout_positions(0, Wo, R.wall_v.spacing, dv, c))
        n_fb = len(_layout_positions(0, Lo, R.wall_v.spacing, dv, c))
        rv = L["rv"]
        curtains = ["out", "in"] if R.wall_curtains == 2 else ["out"]
        rng = {"out": (L["base_bot"][2], L["roof_top"][2]), "in": (L["base_top"][2], L["roof_bot"][2])}
        for curtain in curtains:
            ya, yb = rng[curtain]
            full_len = None
            for side in ("L", "R"):
                W = L[f"wall_{side}"]
                xv = W[f"{curtain}_v"] if f"{curtain}_v" in W else W["out_v"]
                sgn = +1 if side == "L" else -1
                for k, (a, b) in enumerate(self.wall_pieces(side, ya, yb, c + dh / 2)):
                    first, last = abs(a - ya) < 1e-6, abs(b - yb) < 1e-6
                    P = ([(xv + sgn * foot, a), (xv, a)] if first else [(xv, a)]) + [(xv, b)] + \
                        ([(xv + sgn * foot, b)] if last else [])
                    try:
                        ln = d.bar_path(P, dv, rv)
                    except ValueError as e:
                        d.issues.err("BEND-FIT", str(e))
                        continue
                    reg(f"WV-{side}-{curtain}-{k+1}", "wall vertical C-bar (in plane)", f"x={xv:.0f}",
                        f"y {a:.0f}..{b:.0f}", rv, f"D{dv:.0f}-{R.wall_v.spacing:.0f}")
            pts = [(foot, ya), (0, ya), (0, yb), (foot, yb)]
            _, full_len = fillet_polyline(pts, rv)
            lab = S.add(dv, R.wall_v.spacing, "C-bar (2 bends)", f"wall vert. {'outer' if curtain=='out' else 'inner'}",
                        2 * n_end + 2 * n_fb, full_len)
            xx = L["wall_L"].get(f"{curtain}_v", L["wall_L"]["out_v"])
            leaders.append(((xx, (y_bt + y_rb) / 2 + (250 if curtain == "out" else -250)), [lab, f"WALL VERT. {curtain.upper()}"]))
        # ---- wall hoops (circles) -----------------------------------------------
        ys = _layout_positions(y_bt, y_rb, R.wall_h.spacing, dh, c)
        for side in ("L", "R"):
            zones = [self.pipe_zone(p, dh) for p in self.pipes if p.side == side]
            W = L[f"wall_{side}"]
            xs_list = [W["out_h"]] + ([W["in_h"]] if R.wall_curtains == 2 else [])
            for x in xs_list:
                for y in ys:
                    if any(zl <= y <= zh for zl, zh in zones):
                        continue
                    d.solid_bar(x, y, dh / 2)
                for zl, zh in zones:
                    d.solid_bar(x, zl - dh / 2 - 5, dh / 2)
                    d.solid_bar(x, zh + dh / 2 + 5, dh / 2)
        per_out = 2 * ((Lo - 2 * c - dh) + (Wo - 2 * c - dh))
        per_in = 2 * ((self.clear_len + 2 * (t - c - dh)) + (self.clear_wid + 2 * (t - c - dh)))
        for curtain, per in (("out", per_out), ("in", per_in)):
            if R.wall_curtains == 1 and curtain == "in":
                continue
            lab = S.add(dh, R.wall_h.spacing, "closed hoop (lapped)", f"wall horiz. {'outer' if curtain=='out' else 'inner'}",
                        len(ys), per + lap)
            reg(f"WH-{curtain}", "wall hoop (circles)", f"y {y_bt:.0f}..{y_rb:.0f}", f"n={len(ys)}", 0.0, lab)
            xx = L["wall_L"]["out_h" if curtain == "out" else "in_h"] if R.wall_curtains == 2 else L["wall_L"]["out_h"]
            leaders.append(((xx, ys[len(ys) // 2] if ys else y_bt), [lab, f"WALL HORIZ. {curtain.upper()}"]))
        for p in self.pipes:
            nc = R.wall_curtains
            lab = S.add(dh, 0, "straight trimmer", f"pipe {p.dia:.0f} {p.side} (above/below)", 2 * nc,
                        p.dia + 2 * anchorage_length(dh, R.fcu, R.fy))
            lab2 = S.add(dv, 0, "straight trimmer", f"pipe {p.dia:.0f} {p.side} (each side)", 2 * nc,
                         p.dia + 2 * c + 2 * anchorage_length(dv, R.fcu, R.fy))
            reg(f"TRIM-{p.side}", "pipe-opening trimmers", "wall", "", 0.0, f"{lab}/{lab2} (ASSUMED)")
        # ---- partitions -----------------------------------------------------------------
        if G["parts"]:
            pf = self.part_foot()
            dpv, dph = R.part_v.dia, R.part_h.dia
            rp = bend_centre_radius(dpv, R.hy)
            ya = L["base_top"][2]
            for pi, pr in enumerate(G["parts"]):
                xm = (pr["x0"] + pr["x1"]) / 2
                zones = [(q.invert - self.gl_level - c, q.invert - self.gl_level + q.dia + c) for q in pr["p"].ports]
                hang = pr["p"].kind == "hanging"
                if hang:
                    ya_, yb_ = pr["y_lo"] + c, L["roof_bot"][2]          # bar rises into the roof bottom layer
                else:
                    ya_, yb_ = ya, pr["y_hi"] - c
                pieces = _subtract(ya_, yb_, zones)
                for k, (a, b) in enumerate(pieces):
                    if hang:
                        P = [(xm, a)] + [(xm, b)] + ([(xm + pf, b)] if abs(b - yb_) < 1e-6 else [])
                    else:
                        first = abs(a - ya_) < 1e-6
                        P = ([(xm + pf, a), (xm, a)] if first else [(xm, a)]) + [(xm, b)]
                    try:
                        d.bar_path(P, dpv, rp)
                    except ValueError as e:
                        d.issues.err("BEND-FIT", str(e))
                yb = yb_
                for y in _layout_positions(pr["y_lo"], pr["y_hi"], R.part_h.spacing, dph, c):
                    if any(z0 <= y <= z1 for z0, z1 in zones):
                        continue
                    d.solid_bar(xm - dpv / 2 - dph / 2 if False else xm + dpv / 2 + dph / 2, y, dph / 2)
                _, ln = fillet_polyline([(pf, ya_), (0, ya_), (0, yb_)] if not hang else [(0, ya_), (0, yb_), (pf, yb_)], rp)
                npv = len(_layout_positions(0, self.clear_wid, R.part_v.spacing, dpv, c))
                nph = len(_layout_positions(pr["y_lo"], pr["y_hi"], R.part_h.spacing, dph, c))
                lab = S.add(dpv, R.part_v.spacing, "L-bar (1 bend)", f"partition {pi+1} vert.", npv, ln)
                lab2 = S.add(dph, R.part_h.spacing, "straight", f"partition {pi+1} horiz.", nph, self.clear_wid - 2 * c)
                reg(f"PART-{pi+1}", "partition bars", f"x={xm:.0f}", "", rp, f"{lab}/{lab2}")
                leaders.append(((xm, (ya_ + yb_) / 2 + 300), [lab, f"PARTITION {pi+1} VERT."]))
        # ---- base slab -----------------------------------------------------------------------
        yb1, yb2, yb3 = L["base_bot"]
        yt1, yt2, yt3 = L["base_top"]
        d.bar_path([(xo0 + c, yb1), (xo1 - c, yb1)], R.base_x.dia, 0)
        d.bar_path([(xi0 + c, yt1), (xi1 - c, yt1)], R.base_x.dia, 0)
        xs_by = _layout_positions(xo0, xo1, R.base_y.spacing, R.base_y.dia, c)
        for x in xs_by:
            d.solid_bar(x, yb2, R.base_y.dia / 2)
            if xi0 + c < x < xi1 - c:
                d.solid_bar(x, yt2, R.base_y.dia / 2)
        n_bx = len(_layout_positions(0, Wo, R.base_x.spacing, R.base_x.dia, c))
        n_byt = sum(1 for x in xs_by if xi0 + c < x < xi1 - c)
        l1 = S.add(R.base_x.dia, R.base_x.spacing, "straight", "base bottom (along X)", n_bx, Lo - 2 * c)
        l2 = S.add(R.base_y.dia, R.base_y.spacing, "straight", "base bottom (along Y)", len(xs_by), Wo - 2 * c)
        l3 = S.add(R.base_x.dia, R.base_x.spacing, "straight", "base top (along X)", n_bx, self.clear_len - 2 * c)
        l4 = S.add(R.base_y.dia, R.base_y.spacing, "straight", "base top (along Y)", n_byt, self.clear_wid - 2 * c)
        reg("BASE-BOT-X", "base bottom (in plane)", f"y={yb1:.0f}", f"x {xo0 + c:.0f}..{xo1 - c:.0f}", 0.0, l1)
        reg("BASE-BOT-Y", "base bottom (circles)", f"y={yb2:.0f}", f"n={len(xs_by)}", 0.0, l2)
        reg("BASE-TOP-X", "base top (in plane)", f"y={yt1:.0f}", f"x {xi0 + c:.0f}..{xi1 - c:.0f}", 0.0, l3)
        reg("BASE-TOP-Y", "base top (circles)", f"y={yt2:.0f}", f"n={n_byt}", 0.0, l4)
        leaders.append(((xo0 + Lo * 0.3, yb1), [l1, "BASE BOT. X"]))
        leaders.append(((xs_by[len(xs_by) // 3], yb2), [l2, "BASE BOT. Y"]))
        leaders.append(((xi0 + 300, yt1), [l3, "BASE TOP X"]))
        # ---- roof slab ---------------------------------------------------------------------------
        rt1, rt2, rt3 = L["roof_top"]
        rb1, rb2, rb3 = L["roof_bot"]
        ops = G["ops"]
        for yy in (rt1, rb1):
            for a, b in _subtract(xo0 + c, xo1 - c, [(o["x0"] - c, o["x1"] + c) for o in ops]):
                d.bar_path([(a, yy), (b, yy)], R.roof_x.dia, 0)
        guard = c + R.roof_y.dia
        xs_ry = [x for x in _layout_positions(xo0, xo1, R.roof_y.spacing, R.roof_y.dia, c)
                 if not any(o["x0"] - guard <= x <= o["x1"] + guard for o in ops)]
        for x in xs_ry:
            d.solid_bar(x, rt2, R.roof_y.dia / 2)
            d.solid_bar(x, rb2, R.roof_y.dia / 2)
        for o in ops:
            for x in (o["x0"] - c - R.roof_y.dia / 2, o["x1"] + c + R.roof_y.dia / 2):
                d.solid_bar(x, rt2, R.roof_y.dia / 2)
                d.solid_bar(x, rb2, R.roof_y.dia / 2)
        ys_rx = _layout_positions(0, Wo, R.roof_x.spacing, R.roof_x.dia, c)
        seg_lengths = []
        for y in ys_rx:
            for a, b in self._roof_x_segments_y(y, G, c):
                seg_lengths.append(b - a)
        for lay, nm in (("top", "roof top"), ("bot", "roof bottom")):
            for ln, cnt in sorted(_group(seg_lengths).items()):
                S.add(R.roof_x.dia, R.roof_x.spacing, "straight", f"{nm} X", cnt, ln)
            lab = S.add(R.roof_y.dia, R.roof_y.spacing, "straight", f"{nm} Y", len(xs_ry), Wo - 2 * c)
            reg(f"ROOF-{lay.upper()}-Y", f"{nm} (circles)", "", f"n={len(xs_ry)}", 0.0, lab)
            S.add(R.roof_y.dia, 0, "straight trimmer", f"{nm} opening trimmers (ASSUMED)", 2 * len(ops), Wo - 2 * c)
        leaders.append(((xo0 + 300, rt1), [f"D{R.roof_x.dia:.0f}-{R.roof_x.spacing:.0f}", "ROOF TOP X"]))
        leaders.append(((xo0 + 300, rb1), [f"D{R.roof_x.dia:.0f}-{R.roof_x.spacing:.0f}", "ROOF BOT. X"]))
        for tip, lines in leaders:
            d.leader(tip, lines, "left")
        # plan roof bars
        y0p = self._plan["y0"]
        for y in ys_rx:
            for a, b in self._roof_x_segments_y(y, G, c):
                d.bar_path([(a, y0p + y), (b, y0p + y)], R.roof_x.dia, 0)
        d.reinforced.append("RC")

    def _roof_x_segments_y(self, ypl, G, c):
        dia = self.reinf.roof_x.dia
        cuts = [(o["x0"] - c, o["x1"] + c) for o in G["ops"] if o["y0"] - dia <= ypl <= o["y1"] + dia]
        return _subtract(G["xo0"] + c, G["xo1"] - c, cuts)


def R_DIA(box):
    return box.reinf.roof_x.dia if box.reinf else 0.0
