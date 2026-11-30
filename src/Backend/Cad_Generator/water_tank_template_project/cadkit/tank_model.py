"""Engineering model for the underground RC water tank (section A-A + plan).

Pure geometry/validation, no drawing calls.  Every dimension, label and
audit row is derived from TankParams.

Coordinate system (mm):  x = 0 at the INNER face of the structural wall,
x < 0 toward the soil, x > 0 toward the tank centre line.  y = 0 at ground
level (GL); y > 0 above ground, y < 0 below.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field, replace

from shapely.geometry import Polygon

from .core import VBreak

Point = tuple[float, float]


DIM_BELOW_SLAB_MIN = 450.0     # soffit height needed to dimension under the slab


class UnsupportedConfig(ValueError):
    """Raised for parameter sets the template cannot detail correctly."""


@dataclass
class TankParams:
    # ---- plan / extent ----------------------------------------------------
    plan_shape: str = "circular"            # "circular" | "rectangular"
    internal_dia: float = 5600              # circular: to inner face of wall
    internal_length: float | None = None    # rectangular plan only
    internal_width: float | None = None
    # ---- section levels ---------------------------------------------------
    depth_gl_to_blinding: float = 4500      # GL to underside of (thick) blinding
    slab_soffit_above_gl: float = 450       # GL to underside of cover slab
    # ---- members -----------------------------------------------------------
    slab_t: float = 150
    slab_overhang: float = 150              # past outer face of brick wall
    wall_t: float = 200
    mastic_v_t: float = 20
    brick_t: float = 100
    plaster_t: float = 12                   # 0 = none
    screed_t: float = 15                    # 0 = none
    bed_t: float = 300
    mastic_h_t: float = 30
    blinding_t: float = 150
    blinding_step: float = 0                # raised-inboard step (tank 1 shows 300)
    blinding_low_len: float = 1200          # length of deep portion from outer face
    fillet: float = 50                      # mastic angle fillet leg
    # ---- cover -------------------------------------------------------------
    cover_size: float = 600
    cover_t: float = 40                     # ASSUMED (not shown)
    frame_w: float = 50                     # ASSUMED
    frame_h: float = 100                    # ASSUMED
    frame_ledge: float = 20                 # ASSUMED
    cover_cx: float | None = None           # from inner face; None = centre line
    # ---- details -----------------------------------------------------------
    throat_dia: float = 20
    throat_inset: float = 30                # ASSUMED, from slab edge
    step_dia: float = 12
    step_pitch: float = 300
    step_proj: float = 150                  # ASSUMED
    step_embed: float = 100                 # ASSUMED
    step_top_gap: float = 450               # ASSUMED, soffit to first step
    step_bot_gap: float = 300               # ASSUMED, floor to last step
    waterbar: bool = True
    waterbar_t: float = 5
    waterbar_w: float = 150                 # ASSUMED
    # ---- ground ------------------------------------------------------------
    topsoil: float = 150
    rock_depth: float | None = 3200         # below GL; None = not shown
    earth_width: float = 300                # drawn soil strip width
    brk_margin: float = 250                 # past cover frame to break line
    # ---- text ----------------------------------------------------------------
    concrete_mix: str = "1:2:4"
    blinding_mix: str = "1:3:6"
    title: str = "UNDERGROUND WATER TANK"
    notes: list[str] = field(default_factory=lambda: [
        "Rock commences 3.2m below ground level",
        "Protective wall constructed after structural wall is cast",
        "Ignore reinforcement",
        "Top soil 150mm average",
        "The site is bushy",
        "All dimensions in mm",
    ])

    # ---- derived ---------------------------------------------------------
    @property
    def half_span(self) -> float:
        if self.plan_shape == "circular":
            return self.internal_dia / 2
        return (self.internal_length or 0) / 2

    @property
    def cx(self) -> float:
        return self.half_span if self.cover_cx is None else self.cover_cx


def preset_tank1() -> TankParams:
    """Reference drawings 1, 3, 4: circular tank, 5600 internal diameter."""
    return TankParams()


def preset_tank1_stepped() -> TankParams:
    """Reference drawing 1 variant: blinding thickened 300 under the wall."""
    return replace(TankParams(), blinding_step=300)


def preset_tank2() -> TankParams:
    """Reference drawing 2: rectangular tank (values read from the drawing;
    GL/slab relationship and 730+2920 split are interpretations)."""
    return TankParams(
        plan_shape="rectangular", internal_length=16700, internal_width=11290,
        depth_gl_to_blinding=2920 + 730, slab_soffit_above_gl=0,
        slab_t=200, wall_t=250, plaster_t=0, screed_t=0, bed_t=250,
        blinding_t=170, fillet=50, topsoil=200, rock_depth=None,
        cover_cx=1500, blinding_mix="1:3:6", concrete_mix="1:2:4",
        waterbar=False, throat_dia=0, notes=[
            "Site is bushy", "Vegetable soil average depth 200 mm",
            "Protective wall is first constructed"],
    )


# --------------------------------------------------------------------------
@dataclass
class Geometry:
    p: TankParams
    solids: dict[str, Polygon]
    embeds: dict[str, Polygon]            # items embedded in solids
    breaks: dict[str, VBreak]
    k: dict[str, float]                   # named key coordinates
    assumptions: list[str]
    hatch: dict[str, str]                 # component -> hatch kind
    break_edges: dict[str, str]


def validate(p: TankParams) -> list[str]:
    """Return warnings; raise UnsupportedConfig for impossible configs."""
    w: list[str] = []
    pos = dict(slab_t=p.slab_t, wall_t=p.wall_t, mastic_v_t=p.mastic_v_t,
               brick_t=p.brick_t, bed_t=p.bed_t, mastic_h_t=p.mastic_h_t,
               blinding_t=p.blinding_t, cover_size=p.cover_size,
               depth=p.depth_gl_to_blinding)
    for n, v in pos.items():
        if v <= 0:
            raise UnsupportedConfig(f"{n} must be > 0 (got {v})")
    for n in ("plaster_t", "screed_t", "blinding_step", "fillet",
              "slab_overhang", "topsoil"):
        if getattr(p, n) < 0:
            raise UnsupportedConfig(f"{n} must be >= 0")
    if p.plan_shape not in ("circular", "rectangular"):
        raise UnsupportedConfig(f"unknown plan_shape {p.plan_shape!r}")
    if p.plan_shape == "rectangular" and not (p.internal_length and p.internal_width):
        raise UnsupportedConfig("rectangular plan needs internal_length and internal_width")
    if p.half_span <= 0:
        raise UnsupportedConfig("internal span must be > 0")
    if p.slab_soffit_above_gl < 0:
        raise UnsupportedConfig("slab soffit below GL is not supported (brick/mastic top is taken at GL)")
    floor_top = (-p.depth_gl_to_blinding + p.blinding_step + p.blinding_t
                 + p.mastic_h_t + p.bed_t + p.screed_t)
    if p.slab_soffit_above_gl - floor_top <= 0:
        raise UnsupportedConfig("no internal height: floor is above the slab soffit")
    # cover must fit inside the span, clear of the wall
    left = p.cx - p.cover_size / 2 - p.frame_w
    if left <= p.plaster_t:
        raise UnsupportedConfig(
            f"cover frame (x={left:.0f}) collides with the wall/plaster face")
    if p.plan_shape == "circular" and p.cx + p.cover_size / 2 + p.frame_w > 2 * p.half_span - p.plaster_t:
        raise UnsupportedConfig("cover frame crosses the opposite wall")
    if not (p.cover_t + p.frame_ledge < p.frame_h < p.slab_t):
        raise UnsupportedConfig(
            "frame must satisfy cover_t + ledge < frame_h < slab_t")
    if p.throat_dia < 0 or p.throat_dia >= p.slab_t / 2:
        raise UnsupportedConfig("throat_dia must be >= 0 and < half the slab thickness")
    if p.throat_dia and p.slab_soffit_above_gl < DIM_BELOW_SLAB_MIN:
        raise UnsupportedConfig(
            "throating note and overhang dimension collide when the soffit is "
            f"< {DIM_BELOW_SLAB_MIN:g} above GL; set throat_dia=0 or raise the slab")
    if p.rock_depth is not None and not (0 < p.rock_depth < p.depth_gl_to_blinding):
        raise UnsupportedConfig("rock_depth must lie between GL and the blinding soffit")
    if p.step_embed >= p.wall_t:
        raise UnsupportedConfig("step iron embedment must be < wall thickness")
    if p.blinding_step > 0:
        if p.blinding_low_len <= p.blinding_step:
            raise UnsupportedConfig("blinding_low_len must exceed the step run")
        outer = p.wall_t + p.mastic_v_t + p.brick_t
        if p.blinding_low_len - outer < p.wall_t + p.mastic_v_t:
            w.append("deep blinding portion ends under the wall footprint")
    x_brk = p.cx + p.cover_size / 2 + p.frame_w + p.brk_margin
    outer = p.wall_t + p.mastic_v_t + p.brick_t
    if p.blinding_step > 0 and (-outer + p.blinding_low_len + p.blinding_step) >= x_brk:
        raise UnsupportedConfig("blinding step falls beyond the break line")
    if p.waterbar and not (0 < p.waterbar_w < p.wall_t):
        raise UnsupportedConfig(
            "water bar width must be > 0 and less than the wall thickness "
            f"(got {p.waterbar_w:g} in a {p.wall_t:g} wall)")
    if p.screed_t and not p.plaster_t:
        w.append("screed without wall plaster: floor/wall corner detail unverified")
    return w


def _stack_poly(xl: float, y0: float, y1: float, br: VBreak) -> list[Point]:
    return [(xl, y0)] + br.slice(y0, y1) + [(xl, y1)]


def build(p: TankParams) -> Geometry:
    warnings = validate(p)
    A: list[str] = list(warnings)
    # ---- levels ---------------------------------------------------------
    y_soff = p.slab_soffit_above_gl
    y_top = y_soff + p.slab_t
    y_bb_in = -p.depth_gl_to_blinding + p.blinding_step      # blinding soffit inboard
    y_bl1 = y_bb_in + p.blinding_t                           # blinding top
    y_mh1 = y_bl1 + p.mastic_h_t
    y_bt = y_mh1 + p.bed_t                                   # bed top = wall joint
    y_scr = y_bt + p.screed_t
    # ---- plan-x -----------------------------------------------------------
    x_wo = -p.wall_t
    x_mv = x_wo - p.mastic_v_t
    xb0 = x_mv - p.brick_t                                   # brick/blinding outer face
    xs0 = xb0 - p.slab_overhang                              # slab outer edge
    cx = p.cx
    xo_l = cx - p.cover_size / 2 - p.frame_w                 # recess edge
    xo_r = cx + p.cover_size / 2 + p.frame_w
    x_brk = xo_r + p.brk_margin
    amp_slab = 0.2 * p.slab_t
    amp_stack = 0.2 * (y_scr - y_bb_in)
    br_slab = VBreak(x_brk, y_soff, y_top, amp_slab)
    br_stack = VBreak(x_brk, y_bb_in, y_scr, amp_stack)
    ew = p.earth_width
    br_earth = VBreak(xb0 - ew, -p.depth_gl_to_blinding, 0.0, 0.2 * ew)

    S: dict[str, Polygon] = {}
    E: dict[str, Polygon] = {}
    H: dict[str, str] = {}

    def add(name, pts, hatch):
        S[name] = Polygon(pts)
        H[name] = hatch

    # ---- slab with through-hole, rebate and throating -----------------------
    holeL, holeR = cx - p.cover_size / 2, cx + p.cover_size / 2
    tx = xs0 + p.throat_inset + p.throat_dia / 2
    r_t = p.throat_dia / 2
    arc = ([(tx - r_t * math.cos(a), y_soff + r_t * math.sin(a))
            for a in [math.pi * i / 12 for i in range(13)]] if r_t > 0 else [])
    slab_l = [(xs0, y_soff)] + arc + [(holeL, y_soff),
              (holeL, y_top - p.frame_h), (xo_l, y_top - p.frame_h),
              (xo_l, y_top), (xs0, y_top)]
    add("slab_L", slab_l, "rc")
    slab_r = ([(holeR, y_soff)] + br_slab.slice(y_soff, y_top)
              + [(xo_r, y_top), (xo_r, y_top - p.frame_h), (holeR, y_top - p.frame_h)])
    add("slab_R", slab_r, "rc")
    # ---- frame + cover (cast iron) ------------------------------------------
    fw, fl, ct = p.frame_w, p.frame_ledge, p.cover_t
    frameL = [(xo_l, y_top), (xo_l + fw, y_top), (xo_l + fw, y_top - ct),
              (xo_l + fw + fl, y_top - ct), (xo_l + fw + fl, y_top - ct - fl),
              (xo_l + fw, y_top - ct - fl), (xo_l + fw, y_top - p.frame_h),
              (xo_l, y_top - p.frame_h)]
    mirror = lambda pts: [(2 * cx - x, y) for x, y in pts][::-1]
    add("frame_L", frameL, "metal")
    add("frame_R", mirror(frameL), "metal")
    add("cover", [(holeL, y_top - ct), (holeR, y_top - ct), (holeR, y_top),
                  (holeL, y_top)], "metal")
    # ---- wall ----------------------------------------------------------------
    add("wall", [(x_wo, y_bt), (0, y_bt), (0, y_soff), (x_wo, y_soff)], "rc")
    if p.plaster_t:
        add("plaster", [(0, y_bt), (p.plaster_t, y_bt), (p.plaster_t, y_soff),
                        (0, y_soff)], "plaster")
    # ---- vertical mastic, brick (chamfered for fillet), fillet --------------
    add("mastic_v", [(x_mv, y_mh1), (x_wo, y_mh1), (x_wo, 0.0), (x_mv, 0.0)], "mastic")
    f = p.fillet
    brick = [(xb0, y_mh1)] + ([(x_mv - f, y_mh1), (x_mv, y_mh1 + f)] if f else [(x_mv, y_mh1)]) \
        + [(x_mv, 0.0), (xb0, 0.0)]
    add("brick", brick, "masonry")
    if f:
        add("fillet", [(x_mv, y_mh1), (x_mv - f, y_mh1), (x_mv, y_mh1 + f)], "mastic")
    # ---- floor stack -----------------------------------------------------------
    add("bed", _stack_poly(x_wo, y_mh1, y_bt, br_stack), "rc")
    if p.screed_t:
        add("screed", _stack_poly(p.plaster_t, y_bt, y_scr, br_stack), "screed")
    add("mastic_h", _stack_poly(xb0, y_bl1, y_mh1, br_stack), "mastic")
    # blinding (optionally thickened under the wall, 45-degree transition ASSUMED)
    yb_out = -p.depth_gl_to_blinding
    if p.blinding_step > 0:
        xa = xb0 + p.blinding_low_len
        bl = [(xb0, yb_out), (xa, yb_out), (xa + p.blinding_step, y_bb_in)]
        A.append("blinding transition drawn at 45 deg (slope not dimensioned)")
    else:
        bl = [(xb0, yb_out)]
    bl += br_stack.slice(y_bb_in, y_bl1) + [(xb0, y_bl1)]
    add("blinding", bl, "blinding")
    # ---- ground (soil strip beside the brick, rock below rock level) ---------
    xe = xb0 - ew
    earth_edge = br_earth.slice(-p.depth_gl_to_blinding, 0.0)
    rd = p.rock_depth
    if rd is not None:
        add("soil", [(xb0, 0.0)] + br_earth.slice(-rd, 0.0)[::-1] + [(xb0, -rd)], "earth")
        add("rock", [(xb0, -rd)] + br_earth.slice(-p.depth_gl_to_blinding, -rd)[::-1]
            + [(xb0, -p.depth_gl_to_blinding)], "rock")
    else:
        add("soil", [(xb0, 0.0)] + earth_edge[::-1] + [(xb0, -p.depth_gl_to_blinding)], "earth")

    # ---- embedded items -----------------------------------------------------
    y_first = y_soff - p.step_top_gap
    y_last = y_scr + p.step_bot_gap
    steps, y = [], y_first
    while y >= y_last - 1e-9:
        steps.append(y)
        y -= p.step_pitch
    h = p.step_dia / 2
    for i, y in enumerate(steps):
        E[f"step_{i + 1}"] = Polygon([(-p.step_embed, y - h), (p.step_proj, y - h),
                                      (p.step_proj, y + h), (-p.step_embed, y + h)])
    if not steps:
        A.append("no step irons fit between the stated gaps")
    if p.waterbar:
        xc = x_wo / 2
        E["waterbar"] = Polygon([(xc - p.waterbar_w / 2, y_bt - p.waterbar_t / 2),
                                 (xc + p.waterbar_w / 2, y_bt - p.waterbar_t / 2),
                                 (xc + p.waterbar_w / 2, y_bt + p.waterbar_t / 2),
                                 (xc - p.waterbar_w / 2, y_bt + p.waterbar_t / 2)])

    k = dict(y_soff=y_soff, y_top=y_top, y_bb_in=y_bb_in, y_bl1=y_bl1,
             y_mh1=y_mh1, y_bt=y_bt, y_scr=y_scr, x_wo=x_wo, x_mv=x_mv,
             xb0=xb0, xs0=xs0, xo_l=xo_l, xo_r=xo_r, x_brk=x_brk, cx=cx,
             tx=tx, xe=xe, y_bb_out=yb_out)
    k["step_ys"] = steps  # type: ignore[assignment]
    brks = {"slab": br_slab, "floor_stack": br_stack, "soil": br_earth}
    edges = {"slab_R": "R (vertical break, continues across tank)",
             "bed/screed/mastic_h/blinding": "R (one stack break)",
             "soil/rock": "L (soil continues outward)"}
    span = (f"{p.internal_dia:g} mm" if p.plan_shape == "circular"
            else f"{p.internal_length:g} x {p.internal_width:g} mm")
    A += [
        f"Internal size {span} taken to the INNER face of the structural wall"
        + (f"; the {p.plaster_t:g} plaster is extra inboard" if p.plaster_t else ""),
        f"{p.slab_soffit_above_gl:g} taken as GL to slab soffit; "
        f"{p.depth_gl_to_blinding:g} as GL to underside of the (thickest) blinding",
        f"{p.slab_overhang:g} slab overhang taken beyond the OUTER face of the brick wall",
        "Brick/mastic top at GL (above GL the wall is shown unprotected)",
        "Vertical mastic runs down the wall AND bed edge to meet the horizontal mastic; "
        "brick stands on the horizontal mastic (continuity of the tanking is an interpretation)",
        "NOT shown on the reference, so assumed: cover plate thickness "
        f"{p.cover_t:g}, frame {p.frame_w:g}x{p.frame_h:g} with {p.frame_ledge:g} ledge"
        + (f", throating {p.throat_inset:g} from slab edge" if p.throat_dia else "")
        + (f", water-bar width {p.waterbar_w:g}" if p.waterbar else "")
        + f", step iron projection {p.step_proj:g} / embedment {p.step_embed:g} / "
        f"first step {p.step_top_gap:g} below soffit / last {p.step_bot_gap:g} above floor",
        "Reinforcement is not drawn (drawing note 'ignore reinforcement') -> concrete hatched; "
        "bar sizes, laps and cover are therefore NOT detailed or checked here",
        "Blinding stipple is AR-SAND (ANSI37 is a cross grid, indistinguishable from brick)",
        "Reference drawings are not to scale; this drawing is dimensionally exact to the labelled values",
    ]
    if p.plan_shape == "rectangular":
        A.append("Rectangular plan: tank 2 depth 3650 = 2920 + 730 and slab at GL are interpretations")
    return Geometry(p, S, E, brks, k, A, H, edges)
