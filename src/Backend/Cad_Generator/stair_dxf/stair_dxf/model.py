"""
Parametric model for a two-flight (U-shaped) reinforced-concrete waist-slab stair
with an intermediate landing and an upper floor.  Pure geometry / engineering
logic - no DXF here.  Everything drawn later is derived from `derive()`.

Coordinate convention (canonical, landing on the LEFT; the drawing layer mirrors
x for landing_side == 'right'):
    x = 0   inner face of the landing-side wall, +x toward the hall / far end
    y = 0   FINISHED ground-floor level
    y +     up
All lengths in mm.

Finishes: every finished surface (tread, landing, floors) carries the same
finish thickness `tread_finish_t`; this is not a choice - it is what keeps every
riser equal to `riser` (otherwise the first/last riser would differ).
Structural top of any floor/landing = finished level - tread_finish_t.
Waist thickness `waist_t` is measured perpendicular to the slope from the
soffit to the line through the internal corners (roots) of the concrete steps.
"""
from __future__ import annotations
import math
from dataclasses import dataclass, field, replace
from typing import Optional, List, Tuple, Dict

from shapely.geometry import Polygon, LineString, Point, box
from shapely.ops import unary_union

Pt = Tuple[float, float]
TOL = 1e-6


class ConfigError(ValueError):
    """Raised for configurations the template cannot represent (fail loudly)."""


# --------------------------------------------------------------------------
# inputs
# --------------------------------------------------------------------------
@dataclass(frozen=True)
class Rules:
    """Detailing rules the checks can use.  None = not supplied -> NOT_VERIFIED.
    Values for the first group must come from the project's detailing dataset
    (IStructE Standard Method / BS 8110 extractions); none are guessed here.
    The second group is advisory stair-geometry guidance only (UK Approved
    Document K, private stairs) - jurisdiction of the drawings is not confirmed."""
    min_cover: Optional[float] = None
    bend_radius_factor: Optional[float] = None      # internal radius / bar dia
    anchorage_factor: Optional[float] = None        # anchorage length / bar dia
    lap_factor: Optional[float] = None              # lap / crossing length / bar dia
    max_main_spacing: Optional[float] = None
    min_clear_spacing: Optional[float] = None
    # advisory
    max_rise: Optional[float] = 220.0
    min_going: Optional[float] = 220.0
    max_pitch_deg: Optional[float] = 42.0
    twoRplusG: Optional[Tuple[float, float]] = (550.0, 700.0)
    min_headroom: Optional[float] = 2000.0
    advisory_source: str = "UK ADK private-stair guidance (advisory; jurisdiction not confirmed)"


@dataclass(frozen=True)
class Balustrade:
    handrail_w: float; handrail_h: float; handrail_label: str
    rail_w: float; rail_h: float; rail_label: str
    baluster_s: float; baluster_len: float; baluster_label: str
    standard_s: float; standard_h: float; standard_label: str
    plate_label: str = ""
    balusters_per_tread: int = 1


@dataclass(frozen=True)
class StairParams:
    name: str
    drg_no: str
    # ---- vertical / flight geometry
    floor_to_floor: float
    riser: float
    going: float
    # ---- plan
    flight_width: float
    well_gap: float
    wall_t: float
    landing_depth: float
    hall_depth: float
    far_end: str                      # 'break' | 'wall'
    landing_side: str                 # 'left' | 'right'
    # ---- structure
    waist_t: float
    landing_t: float
    floor_t: float
    ground_t: float
    cover: float
    main_dia: float
    main_spacing: float
    dist_dia: float
    dist_per_step: int
    landing_dia: float
    landing_spacing: Optional[float]
    floor_dia: float
    floor_spacing: Optional[float]
    ground_dia: float
    # ---- finishes
    tread_finish_t: float
    riser_finish_t: float
    plaster_t: float
    nosing_w: float
    nosing_h: float
    bal: Balustrade
    concrete_mix: str = "1:2:4"
    bar_type_note: str = "plain round (assumed from 'mm dia' / M.S. notation)"
    wall_below: float = 300.0         # display only (wall continues -> break)
    wall_above: float = 500.0
    plot_scale: float = 25.0
    detail_scale: float = 5.0
    stated: Dict[str, float] = field(default_factory=dict)   # dims printed on the reference, for cross-check
    assumptions: Tuple[str, ...] = ()
    unresolved: Tuple[str, ...] = ()


# --------------------------------------------------------------------------
# results
# --------------------------------------------------------------------------
@dataclass
class Finding:
    id: str
    status: str          # PASS | FAIL | WARN | NOT_VERIFIED | INFO
    msg: str

    def __str__(self):
        return f"[{self.status:12s}] {self.id}: {self.msg}"


@dataclass
class Flight:
    name: str
    sx: int                      # +1 rises toward +x, -1 toward -x
    n: int                       # risers
    xc: List[float]              # concrete riser-face x
    yc: List[float]              # concrete riser-bottom y
    xf: List[float]              # finished riser-face x
    top: List[Pt]                # concrete top profile, lower -> upper
    finished_top: List[Pt]       # finished (nosing) profile
    root0: Pt
    L: float
    d: Pt
    nn: Pt
    A: Pt                        # soffit corner, lower support
    B: Pt                        # soffit corner, upper support
    poly: Polygon
    lower_stop: float
    upper_stop: float
    ytop_u: float


@dataclass
class Bar:
    kind: str                    # main | dist | landing | slab | ground
    dia: float
    label: str
    lane: str
    pts: List[Pt] = field(default_factory=list)       # polyline (bars in the cut plane)
    centres: List[Pt] = field(default_factory=list)   # circles (bars across the cut plane)
    note: str = ""


@dataclass
class Lane:
    name: str                    # 'A' (flight 1, ground->landing) | 'B' (flight 2, landing->floor)
    flight: Flight
    member: Polygon
    pieces: Dict[str, Polygon]
    bars: List[Bar] = field(default_factory=list)
    crest: Dict[str, float] = field(default_factory=dict)
    cover_for_clip: float = 25.0
    skipped_dist: int = 0


@dataclass
class Geo:
    p: StairParams
    n_total: int; n_f: int; n_t: int
    YL: float; YF: float
    xs: float; xe: float; x_far: float
    bearing: float
    Wt: float
    ground_top: float
    ground: Polygon
    wall_near: Polygon
    wall_far: Optional[Polygon]
    laneA: Lane
    laneB: Lane
    floor_slab: Polygon
    lane_y: Dict[str, Tuple[float, float]]
    findings: List[Finding] = field(default_factory=list)


# --------------------------------------------------------------------------
# flight construction
# --------------------------------------------------------------------------
def _build_flight(p: StairParams, name: str, sx: int, x0f: float, y0f: float,
                  lower_stop: float, upper_stop: float, n: int) -> Flight:
    R, G, tf, rf, t = p.riser, p.going, p.tread_finish_t, p.riser_finish_t, p.waist_t
    L = math.hypot(G, R)
    d = (sx * G / L, R / L)
    nn = (sx * R / L, -G / L)                     # unit normal, pointing down/away from steps
    xf = [x0f + sx * j * G for j in range(n)]
    xc = [x0f + sx * (j * G + rf) for j in range(n)]
    yc = [y0f + j * R - tf for j in range(n)]
    top: List[Pt] = [(xc[0], yc[0])]
    for j in range(n):
        top.append((xc[j], yc[j] + R))
        if j < n - 1:
            top.append((xc[j + 1], yc[j] + R))
    fin: List[Pt] = [(xf[0], y0f)]
    for j in range(n):
        fin.append((xf[j], y0f + (j + 1) * R))
        if j < n - 1:
            fin.append((xf[j + 1], y0f + (j + 1) * R))
    root0 = (xc[0], yc[0])
    p0 = (root0[0] + t * nn[0], root0[1] + t * nn[1])      # soffit point under root0

    def at_y(y):                                           # soffit point at level y
        s = (y - p0[1]) * L / R
        return (p0[0] + s * d[0], p0[1] + s * d[1])

    A, B = at_y(lower_stop), at_y(upper_stop)
    ytop_u = y0f + n * R - tf
    # supported-configuration tests (fail loudly instead of drawing nonsense)
    if (A[0] - xc[0]) * sx <= 0:
        raise ConfigError(f"{name}: waist soffit meets the lower support behind the first riser "
                          f"(waist thinner than the supporting slab at the junction) - unsupported")
    if (B[0] - xc[-1]) * sx <= 0:
        raise ConfigError(f"{name}: waist soffit meets the upper support before the last riser "
                          f"(support slab deeper than the waist at the junction) - unsupported")
    pts = [A, B, (B[0], ytop_u)] + top[::-1]
    if abs(yc[0] - lower_stop) > TOL:
        pts.append((xc[0], lower_stop))
    poly = Polygon(pts)
    if not poly.is_valid or poly.area <= 0:
        raise ConfigError(f"{name}: flight outline is not a simple polygon - unsupported configuration")
    return Flight(name, sx, n, xc, yc, xf, top, fin, root0, L, d, nn, A, B, poly,
                  lower_stop, upper_stop, ytop_u)


# --------------------------------------------------------------------------
# reinforcement
# --------------------------------------------------------------------------
def _bar_line_at(f: Flight, p: StairParams, y: float) -> Pt:
    """Point on the inclined main-bar centre line (offset cover+dia/2 from soffit) at level y."""
    cb = p.cover + p.main_dia / 2
    off = p.waist_t - cb
    b0 = (f.root0[0] + off * f.nn[0], f.root0[1] + off * f.nn[1])
    s = (y - b0[1]) / f.d[1]                         # s along unit direction d
    return (b0[0] + s * f.d[0], b0[1] + s * f.d[1])


def _dist_points(f: Flight, p: StairParams) -> List[Pt]:
    """Distribution bars (across the cut plane) lying on top of the main bars, per step."""
    R = p.riser
    off = p.waist_t - (p.cover + p.main_dia + p.dist_dia / 2)      # from root line toward soffit
    b0 = (f.root0[0] + off * f.nn[0], f.root0[1] + off * f.nn[1])
    out = []
    for j in range(f.n):
        nose = (f.xc[j], f.yc[j] + R)
        s_nose = (nose[0] - b0[0]) * f.d[0] + (nose[1] - b0[1]) * f.d[1]
        for i in range(p.dist_per_step):
            s = s_nose - (i + 0.5) * f.L / p.dist_per_step
            out.append((b0[0] + s * f.d[0], b0[1] + s * f.d[1]))
    return out


def _clip_back(lane: Lane, dia: float, y: float, x_anchor: float, x_wanted: float) -> float:
    """x where a horizontal bar at level y, running from x_anchor toward x_wanted, must stop so that it
    stays inside the member with cover (the member is not a rectangle: steps stand above/below it)."""
    cov = lane.cover_for_clip
    inset = lane.member.buffer(-(cov + dia / 2) + 0.01)
    far = max(abs(x_wanted) + abs(x_anchor), 1.0) * 4
    seg = LineString([(x_anchor, y), (x_wanted, y)])
    inter = inset.intersection(seg)
    if inter.is_empty:
        return x_anchor
    parts = list(inter.geoms) if hasattr(inter, "geoms") else [inter]
    # part that touches the anchor end
    best = min(parts, key=lambda g_: g_.distance(Point(x_anchor, y)))
    xs_ = [c[0] for c in best.coords]
    return min(xs_, key=lambda x: abs(x - x_wanted))


def _build_bars(g: Geo, lane: Lane):
    p, f = g.p, lane.flight
    cb = p.cover + p.main_dia / 2
    sx = f.sx
    lbl_main = f"{p.main_dia:g} mm dia bars @ {p.main_spacing:g} c/c"
    lbl_dist = (f"{p.dist_dia:g} mm dia distribution bar"
                + (" at each step" if p.dist_per_step == 1 else f", {p.dist_per_step} No at every step"))
    ce = p.cover + p.main_dia / 2          # centre-line distance from an end face

    # ---- main bar: lower support -> upper support (see detailing logic in notes)
    # upper end is a CREST of the soffit layer: a bar bent continuously round it
    # would try to straighten and burst the cover -> bar is carried straight across
    # the crest and the support slab bottom bars are lapped with it.
    if lane.name == "A":
        # flight 1 : lower end bears on ground slab, upper end crosses into landing
        y_start = f.lower_stop + cb
        P0 = _bar_line_at(f, p, y_start)
        top_face = f.ytop_u
        y_b = f.upper_stop + cb                              # landing bottom layer centre
        K2 = _bar_line_at(f, p, y_b)
        E = _bar_line_at(f, p, top_face - cb)                # crossed bar end (just under top cover)
        lane.bars.append(Bar("main", p.main_dia, lbl_main, "A", pts=[P0, K2, E],
                             note="flight bar crossed at landing crest"))
        cross_h = abs(E[0] - K2[0])
        lane.crest = {"y_layer": y_b, "K": K2[0], "E": E[0], "cross_h": cross_h,
                      "avail_depth": top_face - cb - y_b, "slab_t": p.landing_t}
        x_end = _clip_back(lane, p.landing_dia, y_b, -g.bearing + ce, K2[0] - sx * cross_h)
        ext = (K2[0] - x_end) * sx * -1 if False else abs(K2[0] - x_end)
        lane.bars.append(Bar("landing", p.landing_dia,
                             f"{p.landing_dia:g} mm dia bars (VRC {p.concrete_mix})", "A",
                             pts=[(-g.bearing + p.cover + p.landing_dia / 2, y_b), (x_end, y_b)],
                             note="landing bottom bar, laps flight bar"))
        lane.crest["lap_ext"] = min(cross_h, abs(x_end - K2[0]))
    else:
        # flight 2 : lower end continuous with the landing bottom bar (trough kink - bar
        # presses INTO the concrete, so a continuous bend is acceptable), upper end crosses into floor slab
        y_b = f.lower_stop + cb
        K1 = _bar_line_at(f, p, y_b)
        y_bu = f.upper_stop + cb
        K2 = _bar_line_at(f, p, y_bu)
        E = _bar_line_at(f, p, f.ytop_u - cb)
        lane.bars.append(Bar("main", p.main_dia, lbl_main, "B",
                             pts=[(-g.bearing + ce, y_b), K1, K2, E],
                             note="landing bar continuous into flight; crossed at floor crest"))
        cross_h = abs(E[0] - K2[0])
        lane.crest = {"y_layer": y_bu, "K": K2[0], "E": E[0], "cross_h": cross_h,
                      "avail_depth": f.ytop_u - cb - y_bu, "slab_t": p.floor_t}
        x_far_end = g.x_far + (g.bearing - p.cover - p.floor_dia / 2 if p.far_end == "wall" else 0.0)
        x_back = _clip_back(lane, p.floor_dia, y_bu, x_far_end, K2[0] - sx * cross_h)
        ext = (K2[0] - x_back) * sx
        lane.bars.append(Bar("slab", p.floor_dia,
                             f"{p.floor_dia:g} mm dia bars both ways" +
                             (f" @ {p.floor_spacing:g} c/c" if p.floor_spacing else ""), "B",
                             pts=[(x_back, y_bu), (x_far_end, y_bu)],
                             note="floor slab bottom bar, laps flight bar"))
        lane.crest["lap_ext"] = min(cross_h, ext)

    # ---- distribution bars (across the plane)
    allc = _dist_points(f, p)
    envelope = f.poly.buffer(-(p.cover + p.dist_dia / 2) + 0.01).intersection(
        lane.member.buffer(-(p.cover + p.dist_dia / 2) + 0.01))
    cents = [c for c in allc if envelope.contains(Point(c))]
    lane.skipped_dist = len(allc) - len(cents)
    lane.bars.append(Bar("dist", p.dist_dia, lbl_dist, lane.name, centres=cents))

    # ---- ground slab bar (lane A drawing only; bar position at mid-depth = ASSUMED)
    if lane.name == "A":
        ym = g.ground_top - p.ground_t / 2
        x_end = g.x_far + (g.bearing - p.cover - p.ground_dia / 2 if p.far_end == "wall" else 0.0)
        lane.bars.append(Bar("ground", p.ground_dia, f"{p.ground_dia:g} mm dia bars", "A",
                             pts=[(p.cover + p.ground_dia / 2, ym), (x_end, ym)], note="mid-depth position assumed"))
    # ---- transverse (cross) bars of landing / floor slab as dots if spacing is given
    def _cross_dots(x0, x1, y, dia, sp):
        if not sp:
            return []
        n = int((abs(x1 - x0)) // sp)
        xs_ = [min(x0, x1) + sp / 2 + i * sp for i in range(max(n, 0))]
        return [(x, y) for x in xs_]
    if lane.name == "B" and p.floor_spacing:
        yb = f.upper_stop + p.cover + p.floor_dia + p.floor_dia / 2
        x_a = f.xc[-1]
        x_b = g.x_far + (g.bearing if p.far_end == "wall" else 0.0)
        lane.bars.append(Bar("slab", p.floor_dia, "", "B",
                             centres=_cross_dots(x_a + p.cover, x_b - p.cover, yb, p.floor_dia, p.floor_spacing)))
    if p.landing_spacing:
        yl = (g.YL - p.tread_finish_t - p.landing_t) + p.cover + p.landing_dia + p.landing_dia / 2
        x_a = -g.bearing + p.cover
        # (landing transverse bars drawn only if a spacing is stated on the reference)
        lane.bars.append(Bar("landing", p.landing_dia, "", lane.name,
                             centres=_cross_dots(x_a, g.xs - p.cover, yl, p.landing_dia, p.landing_spacing)))
    

# --------------------------------------------------------------------------
# derive
# --------------------------------------------------------------------------
def derive(p: StairParams, rules: Rules = Rules()) -> Geo:
    if p.landing_side not in ("left", "right"):
        raise ConfigError("landing_side must be 'left' or 'right'")
    if p.far_end not in ("break", "wall"):
        raise ConfigError("far_end must be 'break' or 'wall'")
    ratio = p.floor_to_floor / p.riser
    n_total = round(ratio)
    if abs(ratio - n_total) > 1e-9:
        raise ConfigError(f"floor_to_floor {p.floor_to_floor:g} is not a whole number of "
                          f"{p.riser:g} mm risers ({ratio:.4f})")
    if n_total % 2:
        raise ConfigError(f"{n_total} risers cannot be split into two equal flights of a U-stair")
    n_f = n_total // 2
    if n_f < 2:
        raise ConfigError("each flight needs at least 2 risers")
    n_t = n_f - 1
    R, G, tf = p.riser, p.going, p.tread_finish_t
    YL, YF = n_f * R, n_total * R
    xs = p.landing_depth
    xe = xs + n_t * G
    x_far = xe + p.hall_depth
    bearing = p.wall_t                       # ASSUMED: landing/floor slabs built full wall thickness into masonry
    Wt = 2 * p.flight_width + p.well_gap
    ground_top = -tf
    ground_bot = ground_top - p.ground_t
    land_top = YL - tf
    land_bot = land_top - p.landing_t
    floor_top = YF - tf
    floor_bot = floor_top - p.floor_t

    f1 = _build_flight(p, "flight 1", -1, xe, 0.0, ground_top, land_bot, n_f)
    f2 = _build_flight(p, "flight 2", +1, xs, YL, land_bot, floor_bot, n_f)

    far_ext = p.wall_t if p.far_end == "wall" else 0.0
    ground = box(0.0, ground_bot, x_far + far_ext, ground_top)
    landA = box(-bearing, land_bot, f1.xc[-1], land_top)
    landB = box(-bearing, land_bot, f2.xc[0], land_top)
    floor = box(f2.xc[-1], floor_bot, x_far + far_ext, floor_top)

    y_wb, y_wt = ground_bot - p.wall_below, YF + p.wall_above
    wall_near = box(-p.wall_t, y_wb, 0.0, y_wt)
    wall_far = box(x_far, y_wb, x_far + p.wall_t, y_wt) if p.far_end == "wall" else None

    # member regions used for the cover test - open (break) edges extended so they are not
    # mistaken for concrete faces
    ext_break = 5000.0 if p.far_end == "break" else 0.0
    gX = box(0.0, ground_bot, x_far + far_ext + ext_break, ground_top)
    fX = box(f2.xc[-1], floor_bot, x_far + far_ext + ext_break, floor_top)
    memA = unary_union([gX, f1.poly, landA]).buffer(0)
    memB = unary_union([landB, f2.poly, fX]).buffer(0)

    laneA = Lane("A", f1, memA, {"ground": ground, "landing": landA, "flight": f1.poly}, cover_for_clip=p.cover)
    laneB = Lane("B", f2, memB, {"landing": landB, "flight": f2.poly, "floor": floor}, cover_for_clip=p.cover)
    lane_y = {"A": (0.0, p.flight_width),
              "B": (p.flight_width + p.well_gap, Wt)}
    g = Geo(p, n_total, n_f, n_t, YL, YF, xs, xe, x_far, bearing, Wt, ground_top,
            ground, wall_near, wall_far, laneA, laneB, floor, lane_y)
    for lane in (laneA, laneB):
        _build_bars(g, lane)
    g.findings = run_checks(g, rules)
    return g


# --------------------------------------------------------------------------
# checks  (deterministic; NOT_VERIFIED where the governing rule was not supplied)
# --------------------------------------------------------------------------
def bar_cover_violations(g: Geo, lane: Lane, tol: float = 0.05) -> List[str]:
    """Bars must lie inside the member inset by cover + dia/2.  `tol` (mm) absorbs float noise only."""
    out = []
    p = g.p
    for b in lane.bars:
        inset = lane.member.buffer(-(p.cover + b.dia / 2))
        if b.pts and len(b.pts) >= 2:
            ls = LineString(b.pts)
            bad = ls.difference(inset.buffer(tol))
            if bad.length > 0.5:
                out.append(f"lane {lane.name} bar '{b.kind}' ({b.dia:g}) leaves the cover envelope "
                           f"(outside length {bad.length:.1f} mm)")
        for c in b.centres:
            if not inset.buffer(tol).contains(Point(c)):
                out.append(f"lane {lane.name} bar '{b.kind}' dot at ({c[0]:.0f},{c[1]:.0f}) violates cover")
    return out


def run_checks(g: Geo, rules: Rules) -> List[Finding]:
    p = g.p
    F: List[Finding] = []
    add = lambda i, s, m: F.append(Finding(i, s, m))
    R, G = p.riser, p.going
    theta = math.degrees(math.atan2(R, G))

    add("risers", "PASS", f"{g.n_total} risers of {R:g} = {p.floor_to_floor:g}; 2 flights x {g.n_f} risers, "
        f"{g.n_t} treads per flight")
    # --- stated-dimension cross-checks
    derived = {
        "going_total": g.n_t * G,
        "plan_width": g.Wt + 2 * p.wall_t,
        "plan_length": p.wall_t + g.x_far + (p.wall_t if p.far_end == "wall" else 0.0),
        "landing_to_last_riser": g.xe,
        "width_chain": 2 * p.wall_t + 2 * p.flight_width + p.well_gap,
    }
    for k, v in p.stated.items():
        dv = derived.get(k)
        if dv is None:
            add(f"stated:{k}", "INFO", f"stated {v:g} has no derived counterpart")
        elif abs(dv - v) < 1e-6:
            add(f"stated:{k}", "PASS", f"derived {dv:g} = stated {v:g}")
        else:
            add(f"stated:{k}", "FAIL", f"derived {dv:g} != stated {v:g} (difference {dv - v:+g} mm); "
                f"template uses the sum of the individual dimensions")
    # --- stair geometry advisory
    rr = rules
    msgs = []
    if rr.max_rise is not None and R > rr.max_rise: msgs.append(f"riser {R:g} > {rr.max_rise:g}")
    if rr.min_going is not None and G < rr.min_going: msgs.append(f"going {G:g} < {rr.min_going:g}")
    if rr.max_pitch_deg is not None and theta > rr.max_pitch_deg: msgs.append(f"pitch {theta:.1f} deg > {rr.max_pitch_deg:g}")
    if rr.twoRplusG is not None and not (rr.twoRplusG[0] <= 2 * R + G <= rr.twoRplusG[1]):
        msgs.append(f"2R+G = {2*R+G:g} outside {rr.twoRplusG[0]:g}-{rr.twoRplusG[1]:g}")
    add("stair-geometry", "WARN" if msgs else "PASS",
        (f"{'; '.join(msgs)}" if msgs else f"R={R:g} G={G:g} pitch {theta:.1f} deg 2R+G={2*R+G:g} within limits")
        + f"  [{rr.advisory_source}]")
    # --- headroom under the floor slab edge above flight 1 start
    f1, f2 = g.laneA.flight, g.laneB.flight
    xe_edge = f2.xc[-1]
    # nosing line of flight 1 passes (xf[0], R) and rises toward -x
    y_nose = R + (xe_edge - f1.xf[0]) * (R / G) * f1.sx
    floor_bot = g.YF - p.tread_finish_t - p.floor_t
    head = floor_bot - y_nose
    if rr.min_headroom is not None:
        add("headroom", "PASS" if head >= rr.min_headroom else "WARN",
            f"clear height {head:.0f} mm from flight-1 pitch line to floor slab soffit at slab edge "
            f"(limit {rr.min_headroom:g}, advisory)")
    # --- section stacking: bars must fit with cover on both faces
    stacks = {
        "waist": (p.waist_t, 2 * p.cover + p.main_dia + p.dist_dia),
        "landing": (p.landing_t, 2 * p.cover + p.landing_dia),
        "floor slab": (p.floor_t, 2 * p.cover + p.floor_dia),
        "ground slab": (p.ground_t, 2 * p.cover + p.ground_dia),
    }
    for k, (t, need) in stacks.items():
        add(f"fit:{k}", "PASS" if t >= need else "FAIL",
            f"{k} depth {t:g} vs minimum physical stack {need:g} (2x cover + bars)")
    if rules.min_cover is None:
        add("cover-rule", "NOT_VERIFIED", f"cover {p.cover:g} is an input; no project cover rule supplied "
            f"(exposure/fire/durability not checked)")
    elif p.cover < rules.min_cover:
        add("cover-rule", "FAIL", f"cover {p.cover:g} < required {rules.min_cover:g}")
    else:
        add("cover-rule", "PASS", f"cover {p.cover:g} >= {rules.min_cover:g}")
    # --- spacing
    clear = p.main_spacing - p.main_dia
    s = "PASS" if clear > 0 else "FAIL"
    add("spacing:clear", s, f"main bars clear spacing {clear:g} (pitch {p.main_spacing:g}, dia {p.main_dia:g})")
    if rules.min_clear_spacing is not None:
        add("spacing:min", "PASS" if clear >= rules.min_clear_spacing else "FAIL",
            f"clear {clear:g} vs min {rules.min_clear_spacing:g}")
    else:
        add("spacing:min", "NOT_VERIFIED", "no minimum clear-spacing rule supplied")
    if rules.max_main_spacing is not None:
        add("spacing:max", "PASS" if p.main_spacing <= rules.max_main_spacing else "FAIL",
            f"pitch {p.main_spacing:g} vs max {rules.max_main_spacing:g}")
    else:
        add("spacing:max", "NOT_VERIFIED", "no maximum-spacing rule supplied")
    # --- geometric cover test per lane
    for lane in (g.laneA, g.laneB):
        v = bar_cover_violations(g, lane)
        add(f"cover-envelope:{lane.name}", "FAIL" if v else "PASS",
            "; ".join(v) if v else f"all bars of lane {lane.name} lie inside member with cover")
    # --- crest crossing
    for lane in (g.laneA, g.laneB):
        c = lane.crest
        phi = p.main_dia
        avail = c["lap_ext"]
        base = (f"lane {lane.name}: crest crossing into {c['slab_t']:g} mm slab gives {c['cross_h']:.0f} mm "
                f"before the crossed bar meets top cover; the lap partner fits {avail:.0f} mm "
                f"({avail/phi:.1f} x dia) inside the concrete envelope")
        if avail < 1.0:
            add(f"crest:{lane.name}", "FAIL", base + " - slab too thin to cross the bar")
        elif rules.lap_factor is None:
            add(f"crest:{lane.name}", "NOT_VERIFIED", base + "; lap/crossing rule not supplied")
        else:
            need = rules.lap_factor * phi
            add(f"crest:{lane.name}", "PASS" if avail >= need else "FAIL",
                base + f"; required {need:.0f}")
    # --- support anchorage
    emb = g.bearing - p.cover
    if rules.anchorage_factor is None:
        add("anchorage:wall", "NOT_VERIFIED",
            f"bars embed {emb:g} mm ({emb/p.main_dia:.1f} x dia) in the {p.wall_t:g} mm wall bearing; "
            f"anchorage rule not supplied; bearing length itself is ASSUMED")
    else:
        need = rules.anchorage_factor * p.main_dia
        add("anchorage:wall", "PASS" if emb >= need else "FAIL", f"embed {emb:g} vs required {need:g}")
    # --- bend radius
    if rules.bend_radius_factor is None:
        add("bend", "NOT_VERIFIED", f"slope change {theta:.1f} deg at trough kink; bend-radius rule not supplied "
            f"(bars drawn as sharp polylines)")
    else:
        rb = rules.bend_radius_factor * p.main_dia
        tang = rb * math.tan(math.radians(theta) / 2)
        seg = min(math.dist(a, b) for a, b in zip(g.laneB.bars[0].pts[:-1], g.laneB.bars[0].pts[1:])
                  if math.dist(a, b) > 1)
        add("bend", "PASS" if 2 * tang <= seg else "FAIL",
            f"bend radius {rb:g}: tangent lengths 2x{tang:.0f} vs shortest bar segment {seg:.0f}")
    # --- unresolved engineering gaps (do not disguise as verified)
    add("hogging", "NOT_VERIFIED",
        "continuity / hogging steel at flight-slab junctions and landing edges is not shown on the references; "
        "template does not invent it - designer to confirm from the structural calculation")
    add("capacity", "NOT_VERIFIED",
        "this is a detailing generator: bar size / spacing adequacy for loads is not checked here")
    add("construction-joint", "NOT_VERIFIED",
        "flight 1 foot on ground slab: starter bars / dowels not shown on the references and not invented")
    return F
