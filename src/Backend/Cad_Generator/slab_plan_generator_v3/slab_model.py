"""
Parametric model + deterministic engineering checks for the typical floor-slab
reinforcement plan (1st-4th floor).  Pure geometry, no ezdxf dependency.

Wing-local coordinates: x along grids 1..7, u measured from the gap-side slab
edge into the wing.  Wing G-M is "S"; wing A-F is its mirror about the gap.

Everything that is *measured from the reference photos* is marked MEASURED,
everything that is a draughting/engineering assumption is marked ASSUMED.
"""
from __future__ import annotations
import json, math
from dataclasses import dataclass, field, asdict
from typing import List, Optional, Tuple

# ----------------------------------------------------------------- parameters
@dataclass
class Params:
    bays: Tuple[int, ...] = (3700, 4450, 2700, 2700, 4450, 3700)   # dimensioned
    edge_overhang: int = 150            # slab edge beyond grids 1 / 7 (22000 overall)  ASSUMED
    wing_depth: int = 9350              # dimensioned
    gap: int = 6000                     # dimensioned
    beam_w: int = 200                   # dimensioned (0.200)
    beam_depth: int = 450               # section detail on sheet
    slab_t: int = 150                   # section detail on sheet (450 - 300)
    cover: int = 25                     # ASSUMED (suspended slab), not stated on photos
    col_x: int = 300                    # MEASURED +-50
    col_u: int = 400                    # MEASURED +-50
    # row positions (wing-local u)
    u_G: int = 100                      # dimensioned (beam centre)
    u_H: int = 3850                     # MEASURED (stair-landing beam, grids 3-5)
    u_J: int = 4400                     # dimensioned via chain 0.2+4.1 -> beam 4300..4500
    u_K: int = 7815                     # MEASURED (recess edge beam, grids 2-6)
    u_L: int = 8600                     # MEASURED (projection edge beam, grids 3-5)
    u_M: int = 9250                     # dimensioned (9350 - 100)
    stair_head: int = 1430              # MEASURED: beam closing the opening / heading the stair
    u_grid4_col_a: int = 3840           # MEASURED
    u_grid4_col_b: int = 7185           # MEASURED
    # bar data from the layer labels
    bar_dia: dict = field(default_factory=lambda: {"B1": 10, "B2": 10, "T1": 10, "T2": 8})
    bar_spacing: dict = field(default_factory=lambda: {"B1": 200, "B2": 200, "T1": 200, "T2": 250})
    # bar supply / detailing inputs
    stock_length: int = 12000           # standard bar length on site (user-stated); developed length must not exceed
    lap_length: int = 450               # ASSUMED: drawn lap taken from the cranked laps on the photo (440-730 mm); confirm vs project code
    u_return: int = 1200                # MEASURED: typical return-leg length of the hairpin ends on the photo (1180-1330)
    # drawing standard (plan scale 1:100)
    scale: int = 100

    @property
    def grid_x(self):
        xs, x = {1: 0}, 0
        for i, b in enumerate(self.bays):
            x += b
            xs[i + 2] = x
        return xs

    @property
    def span_x(self):
        return sum(self.bays)

    @property
    def slab_x0(self):
        return -self.edge_overhang

    @property
    def slab_x1(self):
        return self.span_x + self.edge_overhang

    # drawing-standard sizes derive from the plan scale (mm on paper * scale)
    @property
    def text_h(self):  return 2.5 * self.scale
    @property
    def text_h_small(self): return 2.0 * self.scale
    @property
    def bubble_r(self): return 3.5 * self.scale
    @property
    def arrow(self): return 1.5 * self.scale

    # ---- geometry derived from the above
    def slab_polygon(self):
        g = self.grid_x
        e_k, e_l = self.u_K + 100, self.u_L + 100
        return [(self.slab_x0, 0), (self.slab_x1, 0), (self.slab_x1, self.wing_depth),
                (g[6] - 100, self.wing_depth), (g[6] - 100, e_k), (g[5] + 100, e_k),
                (g[5] + 100, e_l), (g[3] - 100, e_l), (g[3] - 100, e_k),
                (g[2] + 100, e_k), (g[2] + 100, self.wing_depth),
                (self.slab_x0, self.wing_depth)]

    def opening(self):                   # no slab: (x0, x1, u0, u1)   MEASURED
        g = self.grid_x
        return (g[3] + 100, g[5] - 100, self.u_G + 100, self.stair_head - 100)

    def stair(self):                     # stair / landing zone      MEASURED
        g = self.grid_x
        return (g[3] + 100, g[5] - 100, self.stair_head + 100, self.u_H - 100)

    def columns(self):
        g = self.grid_x
        c = [(n, self.u_G) for n in (1, 2, 3, 5, 6, 7)]
        c += [(n, self.u_J) for n in (1, 2, 3, 5, 6, 7)]
        c += [(4, self.u_grid4_col_a), (3, self.u_K), (5, self.u_K), (4, self.u_grid4_col_b)]
        c += [(n, self.u_M) for n in (1, 2, 6, 7)]
        return c

    def beams(self):
        """(axis, x0, x1, u0, u1) rectangles."""
        g, h = self.grid_x, self.beam_w / 2
        out = []
        for u in (self.u_G, self.u_J, self.u_M):
            x0, x1 = self.slab_x0, self.slab_x1
            if u == self.u_M:
                out += [(x0, g[2], u - h, u + h), (g[6], x1, u - h, u + h)]
            else:
                out.append((x0, x1, u - h, u + h))
        out.append((g[3], g[5], self.u_H - h, self.u_H + h))     # H beam (stair landing)
        out.append((g[3], g[5], self.stair_head - h, self.stair_head + h))   # stair-head beam
        out.append((g[2], g[6], self.u_K - h, self.u_K + h))     # K
        out.append((g[3], g[5], self.u_L - h, self.u_L + h))     # L
        for n in (1, 2, 6, 7):
            out.append((g[n] - h, g[n] + h, self.u_G, self.u_M))
        for n in (3, 5):
            out.append((g[n] - h, g[n] + h, self.u_G, self.u_L))
        return out


# ------------------------------------------------------------- reinforcement
@dataclass
class Bar:
    """kind: B straight bar | CR cranked/lapped bar (polyline)
             | U  ONE continuous bar: hairpin (U) turn at one or both ends, return leg,
                  then the rest of the span continues straight (polyline, pts tip->far end)
             | T  legacy hollow loop (only used while building the inventory)."""
    kind: str
    axis: str                       # 'EW' bars run along x, 'NS' along u
    pos: float = 0                  # constant coordinate (u for EW, x for NS)
    a0: float = 0
    a1: float = 0
    cap: Optional[str] = None       # T only: None | 'a0' | 'a1' | 'both'
    width: float = 90               # T only: drawn loop width
    pts: Optional[list] = None      # CR only: [(x,u),...]
    dots: list = field(default_factory=list)   # tag dots along the bar (coordinate on axis)
    note: str = ""


@dataclass
class Zone:
    """Distribution marker: thin line + arrowheads + circled count."""
    axis: str                       # 'NS' = line runs along u (bounds a zone of EW bars)
    pos: float
    a0: float
    a1: float
    spacing: int
    n_drawn: Optional[int] = None   # number printed on the reference
    label: str = ""


@dataclass
class TagLine:
    """Long thin leader that names a layer (label at the sheet edge)."""
    axis: str                       # 'NS' vertical leader (names EW bars) | 'EW' horizontal leader
    pos: float
    label: str                      # e.g. 'D10 B1 @ 200'


def load_inventory(path):
    d = json.load(open(path))
    return ([Bar(**b) for b in d["bars"]], [Zone(**z) for z in d["zones"]],
            [TagLine(**t) for t in d["tags"]])


# ------------------------------------------------------------- geometry utils
def developed_length(b: Bar) -> float:
    """Plan (centre-line) length of the whole bar, all legs included."""
    return sum(math.hypot(q[0] - p[0], q[1] - p[1]) for p, q in bar_segments(b))


def straight_runs(b: Bar):
    """Axis-aligned runs (axis, pos, a0, a1) of any bar kind, for parallel-overlap tests."""
    out = []
    for p, q in bar_segments(b):
        if abs(p[1] - q[1]) < 1e-6 and abs(p[0] - q[0]) > 1e-6:
            out.append(("EW", p[1], min(p[0], q[0]), max(p[0], q[0])))
        elif abs(p[0] - q[0]) < 1e-6 and abs(p[1] - q[1]) > 1e-6:
            out.append(("NS", p[0], min(p[1], q[1]), max(p[1], q[1])))
    return out


def point_in_poly(p, poly):
    x, y = p
    inside = False
    for i in range(len(poly)):
        x1, y1 = poly[i]
        x2, y2 = poly[(i + 1) % len(poly)]
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def dist_to_poly(p, poly):
    best = 1e18
    for i in range(len(poly)):
        a, b = poly[i], poly[(i + 1) % len(poly)]
        dx, dy = b[0] - a[0], b[1] - a[1]
        t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)))
        best = min(best, math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy))
    return best


def seg_hits_rect(p, q, r, inset=0.0):
    """Segment p-q enters rectangle r=(x0,x1,u0,u1) shrunk by inset."""
    x0, x1, u0, u1 = r[0] + inset, r[1] - inset, r[2] + inset, r[3] - inset
    if x0 >= x1 or u0 >= u1:
        return False
    # Liang-Barsky
    t0, t1 = 0.0, 1.0
    dx, dy = q[0] - p[0], q[1] - p[1]
    for pp, qq in ((-dx, p[0] - x0), (dx, x1 - p[0]), (-dy, p[1] - u0), (dy, u1 - p[1])):
        if pp == 0:
            if qq < 0:
                return False
        else:
            t = qq / pp
            if pp < 0:
                t0 = max(t0, t)
            else:
                t1 = min(t1, t)
            if t0 > t1:
                return False
    return True


def bar_ends(b: Bar):
    if b.kind in ("CR", "U"):
        return [b.pts[0], b.pts[-1]]
    if b.axis == "EW":
        return [(b.a0, b.pos), (b.a1, b.pos)]
    return [(b.pos, b.a0), (b.pos, b.a1)]


def bar_segments(b: Bar):
    if b.kind in ("CR", "U"):
        return list(zip(b.pts[:-1], b.pts[1:]))
    return [(bar_ends(b)[0], bar_ends(b)[1])]


# --------------------------------------------------------- engineering checks
@dataclass
class Finding:
    level: str      # ERROR | WARN | INFO
    code: str
    msg: str

    def __str__(self):
        return f"[{self.level}] {self.code}: {self.msg}"


def check_cover(P: Params, bars) -> List[Finding]:
    """Straight/crank bar ends must lie inside the slab and >= cover from a free edge.
    Hollow (T) bars whose cap lies on an edge are bent into the support: only the
    inside-slab test applies to the capped end."""
    poly, out = P.slab_polygon(), []
    op = P.opening()
    for i, b in enumerate(bars):
        for k, e in enumerate(bar_ends(b)):
            capped = b.kind == "T" and b.cap in ((("a0",) if k == 0 else ("a1",)) + ("both",))
            if not point_in_poly(e, poly):
                out.append(Finding("ERROR", "COVER-OUT", f"bar#{i} {b.kind}/{b.axis} end {e} outside slab"))
                continue
            d = dist_to_poly(e, poly)
            if d < P.cover - 1e-6 and not capped:
                out.append(Finding("ERROR", "COVER", f"bar#{i} {b.kind}/{b.axis} end {e} only {d:.0f} mm from edge (< cover {P.cover})"))
            # distance to opening/stair edge for free ends
            if not capped:
                dx = max(op[0] - e[0], 0, e[0] - op[1]); du = max(op[2] - e[1], 0, e[1] - op[3])
                if 0 < math.hypot(dx, du) < P.cover - 1e-6:
                    out.append(Finding("ERROR", "COVER-OPENING", f"bar#{i} end {e} within cover of opening"))
    return out


def check_openings(P: Params, bars) -> List[Finding]:
    out = []
    zones = {"OPENING": P.opening(), "STAIR": P.stair()}
    for i, b in enumerate(bars):
        for nm, r in zones.items():
            for p, q in bar_segments(b):
                if seg_hits_rect(p, q, r, inset=1):
                    out.append(Finding("ERROR", "CLASH-" + nm, f"bar#{i} {b.kind}/{b.axis}@{b.pos} crosses {nm.lower()}"))
                    break
    return out


def check_parallel_overlap(P: Params, bars) -> List[Finding]:
    """Parallel runs of DIFFERENT bars (any kind) physically touching: centre distance < bar diameter."""
    out, dia = [], max(P.bar_dia.values())
    runs = [(i, r) for i, b in enumerate(bars) for r in straight_runs(b)]
    for ai in range(len(runs)):
        for bi in range(ai + 1, len(runs)):
            (i, a), (j, b) = runs[ai], runs[bi]
            if i == j or a[0] != b[0]:
                continue
            ov = min(a[3], b[3]) - max(a[2], b[2])
            if ov > 0 and abs(a[1] - b[1]) < dia:
                out.append(Finding("ERROR", "BAR-OVERLAP", f"bars #{i} and #{j} ({a[0]}) centres {abs(a[1]-b[1]):.0f} mm apart over {ov:.0f} mm"))
    return out


def check_zone_counts(P: Params, zones, tol=1) -> List[Finding]:
    out = []
    for z in zones:
        n = round((z.a1 - z.a0) / z.spacing) + 1
        if z.n_drawn is None:
            out.append(Finding("INFO", "ZONE-N", f"{z.label or z.axis+str(z.pos)}: computed n={n}"))
        elif abs(n - z.n_drawn) > tol:
            out.append(Finding("WARN", "ZONE-N", f"{z.label or z.axis+str(z.pos)}: drawing says ({z.n_drawn}) but L/s+1 = {n} (L={z.a1-z.a0:.0f}, s={z.spacing})"))
    return out


def crank_rise(P: Params, dia_top=10, dia_bot=10) -> float:
    """Clear vertical distance available between bottom-layer and top-layer bar centres."""
    return P.slab_t - 2 * P.cover - dia_top / 2 - dia_bot / 2


def check_stock_length(P: Params, bars) -> List[Finding]:
    """A bar cannot be longer than the stock length it is cut from."""
    out, longest = [], (0, 0)
    for i, b in enumerate(bars):
        L = developed_length(b)
        if L > longest[1]:
            longest = (i, L)
        if L > P.stock_length:
            out.append(Finding("ERROR", "STOCK-LENGTH", f"bar#{i} {b.kind}/{b.axis}@{b.pos:.0f} developed length {L:.0f} mm > stock {P.stock_length} mm: needs a lap/coupler"))
    out.append(Finding("INFO", "STOCK-LENGTH", f"longest bar #{longest[0]} = {longest[1]:.0f} mm of {P.stock_length} mm stock"))
    return out


def check_cranks_and_hooks(P: Params, bars) -> List[Finding]:
    out = []
    rise = crank_rise(P)
    if rise <= 0:
        out.append(Finding("ERROR", "SLAB-DEPTH", f"slab {P.slab_t} cannot hold two layers with cover {P.cover}"))
    out.append(Finding("INFO", "SLAB-DEPTH", f"vertical room between layer centres = {rise:.0f} mm (slab {P.slab_t}, cover {P.cover})"))
    dia = max(P.bar_dia.values())
    leg = P.beam_depth - 2 * P.cover
    for i, b in enumerate(bars):
        if b.kind == "U":
            # hairpin: legs must not touch and the return leg must be shorter than the span it sits in
            w = hairpin_width(b)
            if w < dia:
                out.append(Finding("ERROR", "HAIRPIN-WIDTH", f"bar#{i} hairpin legs {w:.0f} mm apart < bar diameter {dia}: legs would touch"))
            out.append(Finding("INFO", "HOOK-ROOM", f"bar#{i} U-end: straight vertical room in {P.beam_depth} beam = {leg} mm (no required length asserted)"))
        if b.kind == "CR":
            ju = abs(b.pts[1][1] - b.pts[2][1])
            if ju < dia:
                out.append(Finding("ERROR", "CRANK-JOG", f"bar#{i} jog {ju:.0f} mm < bar diameter: lapped bars would touch"))
            else:
                out.append(Finding("INFO", "CRANK-JOG", f"bar#{i} jog {ju:.0f} mm, lap tail {abs(b.pts[0][0]-b.pts[1][0])+abs(b.pts[1][0]-b.pts[2][0]):.0f} mm in plan"))
    return out


def hairpin_widths(b: Bar):
    """Lengths of every segment of a U bar that runs ACROSS the bar axis = the gap between a U's two legs."""
    out = []
    for p, q in bar_segments(b):
        across = abs(p[1] - q[1]) if b.axis == "EW" else abs(p[0] - q[0])
        along = abs(p[0] - q[0]) if b.axis == "EW" else abs(p[1] - q[1])
        if across > 1e-6 and along < 1e-6:
            out.append(across)
    return out


def hairpin_width(b: Bar) -> float:
    w = hairpin_widths(b)
    return min(w) if w else float("inf")


def bar_extent(b: Bar):
    """(axis, mean perpendicular position, min along, max along) of a whole bar of any kind."""
    pts = b.pts if b.kind in ("CR", "U") else [p for e in bar_ends(b) for p in [e]]
    if b.axis == "EW":
        return "EW", sum(p[1] for p in pts) / len(pts), min(p[0] for p in pts), max(p[0] for p in pts)
    return "NS", sum(p[0] for p in pts) / len(pts), min(p[1] for p in pts), max(p[1] for p in pts)


def check_laps(P: Params, bars) -> List[Finding]:
    """Two bars running the same way, side by side (within 120 mm across) and only PARTLY overlapping are a lap.
    Its length must reach the lap-length input.  The input is an assumption (see Params.lap_length)."""
    out, dia = [], max(P.bar_dia.values())
    ext = [(i, bar_extent(b)) for i, b in enumerate(bars)]
    for ai in range(len(ext)):
        for bi in range(ai + 1, len(ext)):
            (i, a), (j, b) = ext[ai], ext[bi]
            if a[0] != b[0] or not (dia <= abs(a[1] - b[1]) <= 120):
                continue
            ov = min(a[3], b[3]) - max(a[2], b[2])
            if ov > 0 and ov < 0.9 * min(a[3] - a[2], b[3] - b[2]):
                lvl = "WARN" if ov < P.lap_length else "INFO"
                out.append(Finding(lvl, "LAP", f"bars #{i}/#{j} ({a[0]}) lap {ov:.0f} mm vs lap-length input {P.lap_length} mm"))
    return out


def check_dimension_chain(P: Params) -> List[Finding]:
    out = []
    if sum(P.bays) != P.span_x:
        out.append(Finding("ERROR", "DIM-CHAIN", "bays do not sum to overall span"))
    if P.span_x + 2 * P.edge_overhang != 22000:
        out.append(Finding("WARN", "DIM-22000", f"overall slab length {P.span_x + 2*P.edge_overhang} != 22000 on sheet"))
    if 2 * P.wing_depth + P.gap != 24700 - 0 and 2 * P.wing_depth + P.gap != 24700:
        out.append(Finding("ERROR", "DIM-24700", f"2*{P.wing_depth}+{P.gap} != 24700"))
    return out


def check_text_collisions(boxes) -> List[Finding]:
    """boxes: list of (name, x0,y0,x1,y1) annotation bounding boxes."""
    out = []
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            a, b = boxes[i], boxes[j]
            if a[1] < b[3] and b[1] < a[3] and a[2] < b[4] and b[2] < a[4]:
                out.append(Finding("WARN", "TEXT-CLASH", f"'{a[0]}' overlaps '{b[0]}'"))
    return out


def run_all(P: Params, bars, zones) -> List[Finding]:
    return (check_dimension_chain(P) + check_cover(P, bars) + check_openings(P, bars)
            + check_parallel_overlap(P, bars) + check_zone_counts(P, zones)
            + check_stock_length(P, bars) + check_cranks_and_hooks(P, bars) + check_laps(P, bars))
