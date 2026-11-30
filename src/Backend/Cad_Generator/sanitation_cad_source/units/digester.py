"""Fixed-dome biodigesters (Chinese fixed dome, Deenbandhu) from one parametric class.

Deenbandhu = fixed dome with no straight cylinder (H_cyl = 0): two spherical
segments meeting at the equator.  Floating-drum and tubular-bag types live in
digester_other.py.  Prefabricated units raise Unsupported.

All proportions (dome rise, floor rise, thicknesses, neck size) are DRAWING INPUTS.
Ratio checks use DEFAULT, UNVERIFIED ranges and only warn.  Geometry
consistency (spherical segments, levels, pipe slopes) is checked exactly.

Coordinates: x=0 on the axis, y=0 at ground level, below ground negative.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List, Optional

from kernel.core import Drafter, Component, BarRec, arc_pts, sph_radius
from kernel.rules import Issues, bar_area, min_clear_spacing, bend_centre_radius
from kernel.schedule import Schedule
from units.box import BarSpec, _subtract


class Unsupported(Exception):
    pass


@dataclass
class RingBeam:
    width: float = 230.0
    depth: float = 200.0
    long_bars: int = 4
    long_dia: float = 12.0
    link: BarSpec = field(default_factory=lambda: BarSpec(8, 150))
    cover: float = 30.0       # DEFAULT, UNVERIFIED for buried digester - confirm
    hagg: float = 20.0


@dataclass
class FixedDomeDigester:
    name: str = "FIXED DOME BIODIGESTER"
    kind: str = "chinese"            # "chinese" | "deenbandhu"
    scale: float = 25.0
    dia: float = 2400.0              # internal diameter at equator / cylinder
    h_cyl: float = 1000.0            # straight wall height (0 for deenbandhu)
    rise_dome: float = 600.0         # gas-holder rise above springing
    rise_floor: float = 300.0        # floor rise (depth of spherical floor below cylinder base)
    wall_t: float = 230.0
    dome_t: float = 100.0
    floor_t: float = 100.0
    base_gravel: float = 100.0
    neck_dia: float = 600.0
    neck_t: float = 115.0
    neck_h: float = 450.0            # inner dome crown depth below GL
    zero_level_below_spring: float = 0.0   # slurry zero-pressure level below springing (>=0)
    # inlet: inclined pipe from a mixing pit at ground level
    inlet_dia: float = 150.0
    inlet_level_above_base: float = 400.0   # invert at the wall, above cylinder base
    inlet_slope_deg: float = 30.0
    inlet_pit_w: float = 600.0
    inlet_pit_depth: float = 300.0
    inlet_pit_t: float = 115.0
    # outlet / displacement chamber on the right
    chamber_w: float = 1000.0        # internal length (x) of chamber
    chamber_t: float = 230.0
    chamber_floor_above_base: float = 300.0
    passage_h: float = 300.0
    passage_above_chamber_floor: float = 0.0
    outlet_dia: float = 100.0
    reinf: Optional[RingBeam] = None
    water_table_depth: Optional[float] = None
    assumptions: List[str] = field(default_factory=list)

    # --------------------------------------------------------------- geometry
    def g(self):
        r_i = self.dia / 2
        r_o = r_i + self.wall_t
        G = dict(r_i=r_i, r_o=r_o)
        G["R1"] = sph_radius(r_i, self.rise_dome)
        G["y_cr"] = -self.neck_h                        # inner dome crown
        G["y_s"] = G["y_cr"] - self.rise_dome           # springing
        G["c1y"] = G["y_cr"] - G["R1"]
        G["y_cb"] = G["y_s"] - self.h_cyl               # cylinder base (floor spring)
        G["R2"] = sph_radius(r_i, self.rise_floor)
        G["y_fb"] = G["y_cb"] - self.rise_floor         # inner floor lowest
        G["c2y"] = G["y_fb"] + G["R2"]
        G["y_zero"] = G["y_s"] - self.zero_level_below_spring
        G["y_inv"] = G["y_cb"] + self.inlet_level_above_base
        r_n = self.neck_dia / 2
        G["r_n"] = r_n
        # outer surfaces (same centres)
        G["R1o"] = G["R1"] + self.dome_t
        G["R2o"] = G["R2"] + self.floor_t
        G["y_do"] = G["c1y"] + math.sqrt(G["R1o"] ** 2 - r_o ** 2)         # outer dome meets outer wall
        G["y_fo"] = G["c2y"] - math.sqrt(G["R2o"] ** 2 - r_o ** 2)         # outer floor meets outer wall
        G["y_nk"] = G["c1y"] + math.sqrt(G["R1o"] ** 2 - (r_n + self.neck_t) ** 2)
        G["y_fbo"] = G["c2y"] - G["R2o"]
        G["y_gb"] = G["y_fbo"] - self.base_gravel
        # chamber
        G["x_c0"] = r_o
        G["x_c1"] = r_o + self.chamber_t + self.chamber_w + self.chamber_t
        G["y_chf"] = G["y_cb"] + self.chamber_floor_above_base
        G["y_chb"] = G["y_chf"] - self.floor_t
        G["y_pass0"] = G["y_chf"] + self.passage_above_chamber_floor
        G["y_pass1"] = G["y_pass0"] + self.passage_h
        return G

    # ---------------------------------------------------------------- volumes
    def segment_volume(self, rise, half_chord):
        """Volume of a spherical segment (m^3 x 1e9 -> mm^3)."""
        return math.pi * rise / 6.0 * (3 * half_chord ** 2 + rise ** 2)

    def volumes(self):
        G = self.g()
        r = G["r_i"]
        vc_liq_h = G["y_zero"] - G["y_cb"] if G["y_zero"] <= G["y_s"] else self.h_cyl
        V_floor = self.segment_volume(self.rise_floor, r)
        V_cyl_liq = math.pi * r * r * max(vc_liq_h, 0.0)
        V_cyl_gas = math.pi * r * r * max(G["y_s"] - G["y_zero"], 0.0)
        V_dome = self.segment_volume(self.rise_dome, r)
        return dict(liquid_m3=(V_floor + V_cyl_liq) / 1e9, gas_m3=(V_dome + V_cyl_gas) / 1e9,
                    total_m3=(V_floor + V_cyl_liq + V_cyl_gas + V_dome) / 1e9)

    # ------------------------------------------------------------ validation
    def validate(self) -> Issues:
        I = Issues()
        if self.kind not in ("chinese", "deenbandhu"):
            raise Unsupported(f"digester kind '{self.kind}' not supported (chinese | deenbandhu; "
                              f"prefabricated units are not templated)")
        for nm in ("dia", "rise_dome", "rise_floor", "wall_t", "dome_t", "floor_t", "neck_dia", "neck_t",
                   "inlet_dia", "chamber_w", "chamber_t", "passage_h", "outlet_dia"):
            if getattr(self, nm) <= 0:
                I.err("DIM-NONPOS", f"{nm} must be > 0")
        if self.h_cyl < 0:
            I.err("DIM-NONPOS", "h_cyl must be >= 0")
        if I.errors:
            return I
        if self.kind == "deenbandhu":
            I.warn("KIND", "Deenbandhu is drawn as two spherical segments joined by a short vertical ring (h_cyl); "
                           "inlet/outlet positions are drawing inputs, not verified Deenbandhu standard details")
        if self.h_cyl == 0:
            I.err("KIND", "h_cyl = 0 leaves no wall height for the inlet and outlet passage; give a short ring height")
        r_i = self.dia / 2
        if self.rise_dome > r_i or self.rise_floor > r_i:
            I.err("SEGMENT", "rise exceeds radius: spherical segment would be more than a hemisphere")
        if I.errors:
            return I
        G = self.g()
        rd, rf = self.rise_dome / self.dia, self.rise_floor / self.dia
        if not 0.1 <= rd <= 0.4:
            I.warn("DOME-RATIO", f"dome rise/dia {rd:.2f} outside 0.10-0.40 (DEFAULT UNVERIFIED sanity range)")
        if not 0.05 <= rf <= 0.4:
            I.warn("FLOOR-RATIO", f"floor rise/dia {rf:.2f} outside 0.05-0.40 (DEFAULT UNVERIFIED sanity range)")
        if self.neck_dia > self.dia / 2:
            I.err("NECK", "neck diameter exceeds half the digester diameter")
        if self.neck_h <= self.dome_t:
            I.err("NECK", "neck_h must exceed dome thickness so the neck rises above the dome extrados")
        if G["y_zero"] > G["y_s"] + 1e-6 or G["y_zero"] <= G["y_cb"]:
            I.err("ZERO-LEVEL", "zero-pressure level must lie between cylinder base and springing")
        if self.zero_level_below_spring < 0:
            I.err("ZERO-LEVEL", "zero_level_below_spring must be >= 0")
        # inlet
        if self.inlet_slope_deg <= 0 or self.inlet_slope_deg >= 90:
            I.err("INLET-SLOPE", "slope must be between 0 and 90 degrees")
        elif self.inlet_slope_deg < 15:
            I.warn("INLET-SLOPE", f"slope {self.inlet_slope_deg:.0f} deg < 15 (DEFAULT UNVERIFIED): blockage risk")
        if G["y_inv"] <= G["y_cb"] or G["y_inv"] + self.inlet_dia >= G["y_zero"]:
            I.err("INLET-LEVEL", "inlet pipe must enter between the cylinder base and the zero level")
        # inlet geometry: pipe invert rises from wall to pit floor
        rise_needed = (-self.inlet_pit_depth) - G["y_inv"]
        if rise_needed <= 0:
            I.err("INLET-PIT", "inlet pit floor is below the pipe invert at the wall")
        elif self.inlet_pit_depth <= self.inlet_dia / math.cos(math.radians(self.inlet_slope_deg)) + 50:
            I.err("INLET-PIT", "inlet pit too shallow for the inclined pipe crown")
        elif self.crown_y(-G["r_o"], G) >= G["y_s"] - (self.reinf.depth if self.reinf else 0):
            I.err("INLET-LEVEL", "inlet pipe crown at the outer wall reaches the springing / ring beam")
        # chamber
        if G["y_chf"] <= G["y_cb"] - self.rise_floor or G["y_pass1"] >= G["y_zero"]:
            I.err("PASSAGE", "outlet passage must lie below the zero level and above the chamber floor")
        if G["y_pass0"] < G["y_chf"]:
            I.err("PASSAGE", "passage below chamber floor")
        if self.chamber_w < 400:
            I.warn("CHAMBER", "chamber narrower than 400 (DEFAULT UNVERIFIED)")
        if self.neck_h > -G["y_zero"] and False:
            pass
        # shell and wall thickness plausibility (DEFAULT) - warn
        if self.dome_t < 75:
            I.warn("DOME-T", f"dome {self.dome_t:.0f} < 75 (DEFAULT UNVERIFIED)")
        # volumes
        V = self.volumes()
        I.info("VOLUME", f"liquid {V['liquid_m3']:.2f} m3, gas holder {V['gas_m3']:.2f} m3 "
                         f"({100*V['gas_m3']/V['total_m3']:.0f}% of total)")
        # flotation
        if self.water_table_depth is not None:
            self._flotation(I, G)
        else:
            I.info("FLOTATION", "water_table_depth not supplied: skipped")
        I.unv("GAS-PRESSURE", "dome / ring-beam structural design for gas and earth pressure NOT checked")
        I.unv("PROPORTIONS", "all rise/thickness ratios are inputs, not verified design proportions")
        if self.reinf:
            self._validate_ring(I, G)
        for a in self.assumptions:
            I.info("ASSUMPTION", a)
        return I

    def solids_right(self, G, n=60):
        """Right-half polygons (x >= 0) of each solid, used for weights (Pappus)."""
        r_i, r_o, r_n, t_n = G["r_i"], G["r_o"], G["r_n"], self.neck_t
        c1y, c2y, R1, R2, R1o, R2o = G["c1y"], G["c2y"], G["R1"], G["R2"], G["R1o"], G["R2o"]
        sp = lambda f, xa, xb: [(xa + (xb - xa) * i / n, f(xa + (xb - xa) * i / n)) for i in range(n + 1)]
        a_dome = lambda x: c1y + math.sqrt(max(R1o ** 2 - x * x, 0.0))
        in_dome = lambda x: c1y + math.sqrt(max(R1 ** 2 - x * x, 0.0))
        a_flr = lambda x: c2y - math.sqrt(max(R2o ** 2 - x * x, 0.0))
        i_flr = lambda x: c2y - math.sqrt(max(R2 ** 2 - x * x, 0.0))
        floor = sp(a_flr, 0, r_o) + [(r_o, G["y_cb"]), (r_i, G["y_cb"])] + sp(i_flr, r_i, 0)
        wall = [(r_i, G["y_cb"]), (r_o, G["y_cb"]), (r_o, G["y_s"]), (r_i, G["y_s"])]
        dome = sp(a_dome, r_n + t_n, r_o) + [(r_o, G["y_s"]), (r_i, G["y_s"])] + sp(in_dome, r_i, r_n)
        neck = [(r_n, in_dome(r_n)), (r_n + t_n, in_dome(r_n)), (r_n + t_n, 0.0), (r_n, 0.0)]
        return dict(floor=floor, wall=wall, dome=dome, neck=neck)

    def envelope_radius(self, y, G):
        """Outer radius of the buried body at level y (floor sphere, wall, dome sphere, neck column)."""
        r_o, r_n, t_n = G["r_o"], G["r_n"], self.neck_t
        if y < G["y_fo"]:
            return math.sqrt(max(G["R2o"] ** 2 - (y - G["c2y"]) ** 2, 0.0))
        if y <= G["y_do"]:
            return r_o
        if y <= G["y_nk"]:
            return math.sqrt(max(G["R1o"] ** 2 - (y - G["c1y"]) ** 2, 0.0))
        return r_n + t_n

    def _flotation(self, I, G):
        from kernel.core import revolved_volume
        gw = -self.water_table_depth
        if gw <= G["y_fbo"]:
            I.info("FLOTATION", "water table below the digester: no uplift")
            return
        top = min(gw, 0.0)
        N = 2000
        dy = (top - G["y_fbo"]) / N
        V_dis = sum(math.pi * self.envelope_radius(G["y_fbo"] + (k + 0.5) * dy, G) ** 2 * dy for k in range(N))
        uplift = 9.81 * V_dis / 1e9
        S = self.solids_right(G)
        Wc = 24 * sum(revolved_volume(S[k]) for k in ("floor", "dome", "neck")) / 1e9      # concrete 24 kN/m3 DEFAULT
        Wm = 19 * revolved_volume(S["wall"]) / 1e9                                           # masonry 19 kN/m3 DEFAULT
        W = Wc + Wm
        fs = W / uplift if uplift else 99
        if fs < 1.1:
            I.err("FLOTATION", f"empty-digester self-weight {W:.1f} kN vs uplift {uplift:.1f} kN: FoS {fs:.2f} < 1.1 (DEFAULT UNVERIFIED, no soil credit, chamber ignored)")
        else:
            I.info("FLOTATION", f"FoS {fs:.2f} (self weight {W:.1f} kN / uplift {uplift:.1f} kN; no soil credit, chamber ignored)")

    def _validate_ring(self, I, G):
        R = self.reinf
        if R.width > self.wall_t + 150:
            I.warn("RING-WIDTH", "ring beam much wider than the wall: check detailing")
        inner_w = R.width - 2 * R.cover
        inner_d = R.depth - 2 * R.cover
        if inner_w <= 0 or inner_d <= 0:
            I.err("RING-COVER", "ring beam too small for cover")
            return
        n_per_face = R.long_bars // 2
        need = n_per_face * R.long_dia + (n_per_face - 1) * min_clear_spacing(R.long_dia, R.hagg) + 2 * R.link.dia
        if R.long_bars % 2 or R.long_bars < 4:
            I.err("RING-BARS", "need an even number of longitudinal bars >= 4")
        elif inner_w < need:
            I.err("RING-CLASH", f"{n_per_face} bars/face do not fit in {inner_w:.0f} (need {need:.0f}) with links")
        if R.cover < 25:
            I.err("COVER", "cover < 25")
        elif R.cover < 40:
            I.warn("COVER", f"cover {R.cover:.0f} < 40 (earth-retained): confirm exposure")
        if R.link.spacing > 0.75 * (R.depth - R.cover - R.long_dia):
            I.warn("LINK-SPACING", "link spacing > 0.75d (RECALLED BS 8110)")
        I.unv("RING-DESIGN", "ring beam hoop tension from dome thrust NOT designed; bars are a template")

    # ------------------------------------------------------------------ build
    def build(self, check=True) -> Drafter:
        I = self.validate()
        if check:
            I.raise_if_errors()
        d = Drafter(self.name, self.scale)
        d.issues.extend(I)
        G = self.g()
        self.sched = Schedule()
        self._section(d, G)
        plan_cy = G["y_gb"] - 34 * d.th - G["r_o"]
        self._plan(d, G, plan_cy)
        if self.reinf:
            self._ring(d, G)
        ew = 14 * d.th
        ext = (-G["r_o"] - self._pit_extent() - ew - 16 * d.th, plan_cy - G["r_o"] - 22 * d.th,
               G["x_c1"] + ew + 18 * d.th, 16 * d.th)
        if self.reinf:
            self.sched.draw(d, ext[2] + 40 * d.th, ext[1] + 30 * d.th)
        d.finish(ext)
        self.extent = ext
        return d

    def _inlet_run(self, G):
        rise = (-self.inlet_pit_depth) - G["y_inv"]
        return rise / math.tan(math.radians(self.inlet_slope_deg))

    def _pit_extent(self):
        """Distance from the digester outer wall to the outer (far) face of the inlet pit."""
        G = self.g()
        return (G["r_i"] + self._inlet_run(G) + self.inlet_pit_w + self.inlet_pit_t) - G["r_o"]

    def _pit_geom(self, G):
        w2, t = self.inlet_pit_w / 2, self.inlet_pit_t
        cx = -G["r_i"] - self._inlet_run(G) - w2
        self._pg = dict(cx=cx, x_pit=cx + w2, px0=cx - w2 - t, px1=cx + w2 + t,
                        py_bot_out=-self.inlet_pit_depth - t)

    def inv_y(self, x, G):
        """Invert level of the inclined inlet pipe at abscissa x (left of the digester inner face)."""
        return G["y_inv"] + (-G["r_i"] - x) * math.tan(math.radians(self.inlet_slope_deg))

    def crown_y(self, x, G):
        return self.inv_y(x, G) + self.inlet_dia / math.cos(math.radians(self.inlet_slope_deg))

    # -- section -------------------------------------------------------------------
    def _section(self, d: Drafter, G):
        r_i, r_o, r_n = G["r_i"], G["r_o"], G["r_n"]
        y_s, y_cb, y_cr = G["y_s"], G["y_cb"], G["y_cr"]
        c1y, c2y, R1, R2, R1o, R2o = G["c1y"], G["c2y"], G["R1"], G["R2"], G["R1o"], G["R2o"]
        t_n = self.neck_t
        gv = self.base_gravel
        reinforced = self.reinf is not None
        self._pit_geom(G)
        P = self._pg
        ew = 14 * d.th
        xl = P["px0"] - ew
        xr = G["x_c1"] + ew
        yb = G["y_gb"] - 4 * d.th
        a_dome = lambda x: c1y + math.sqrt(max(R1o ** 2 - x * x, 0.0))
        in_dome = lambda x: c1y + math.sqrt(max(R1 ** 2 - x * x, 0.0))
        a_flr = lambda x: c2y - math.sqrt(max(R2o ** 2 - x * x, 0.0))
        a_flg = lambda x: c2y - math.sqrt(max((R2o + gv) ** 2 - x * x, 0.0))
        i_flr = lambda x: c2y - math.sqrt(max(R2 ** 2 - x * x, 0.0))
        N = 40
        sp = lambda f, xa, xb: [(xa + (xb - xa) * i / N, f(xa + (xb - xa) * i / N)) for i in range(N + 1)]
        inv = lambda x: self.inv_y(x, G)
        crn = lambda x: self.crown_y(x, G)
        # ---- earth ---------------------------------------------------------------------
        regC = [(xl, 0), (P["px0"], 0), (P["px0"], P["py_bot_out"]), (P["px1"], P["py_bot_out"]), (P["px1"], inv(P["px1"])),
                (-r_o, inv(-r_o)), (-r_o, a_flg(-r_o))] + sp(a_flg, -r_o, 0)[1:] + [(0, yb), (xl, yb)]
        d.hatch(regC, "earth", name="EARTH-L")
        regB = [(P["px1"], 0), (-(r_n + t_n), 0)] + sp(a_dome, -(r_n + t_n), -r_o)[1:] + [(-r_o, crn(-r_o)), (P["px1"], crn(P["px1"]))]
        d.hatch(regB, "earth", name="EARTH-LB")
        regR = [(xr, 0), (xr, yb), (0, yb)] + sp(a_flg, 0, r_o)[1:] + [(r_o, G["y_chb"]), (G["x_c1"], G["y_chb"]), (G["x_c1"], 0)]
        d.hatch(regR, "earth", name="EARTH-R")
        cap = [(r_n + t_n, 0), (r_n + t_n, G["y_nk"])] + sp(a_dome, r_n + t_n, r_o)[1:] + [(r_o, 0)]
        d.hatch(cap, "earth", name="EARTH-CAP")
        d.vertical_break(xl, yb, 0, 0.5 * d.th, "Earth L")
        d.vertical_break(xr, yb, 0, 0.5 * d.th, "Earth R")
        d.ground_line(xl, P["px0"], 0)
        d.ground_line(P["px1"], -(r_n + t_n), 0)
        d.ground_line(r_n + t_n, xr, 0)
        # ---- gravel base --------------------------------------------------------------------
        d.hatch(sp(a_flr, -r_o, r_o) + sp(a_flg, r_o, -r_o), "fill", name="GRAVEL")
        d.add_component(Component("Gravel base", -r_o, r_o, G["y_gb"], G["y_fo"], "gravel", "GRAVEL", "-", "section"), occupy=False)
        # ---- floor shell --------------------------------------------------------------------------
        floor_poly = sp(a_flr, -r_o, r_o) + [(r_o, y_cb), (r_i, y_cb)] + sp(i_flr, r_i, -r_i)[:] + [(-r_i, y_cb), (-r_o, y_cb)]
        d.hatch(floor_poly, "rc", name="FLOOR")
        d.add_component(Component("Floor shell (concrete)", -r_o, r_o, G["y_fbo"], y_cb, "concrete", "ANSI31", "-", "section"), occupy=False)
        # ---- cylinder wall (masonry) -------------------------------------------------------------------
        ring_d = self.reinf.depth if self.reinf else 0.0
        yt = y_s - ring_d
        for sgn in (-1, 1):
            xo_, xi_ = sgn * r_o, sgn * r_i
            if sgn == -1:   # inlet pipe cuts the left wall
                d.hatch([(xo_, y_cb), (xi_, y_cb), (xi_, inv(xi_)), (xo_, inv(xo_))], "masonry", name="WALL-LB")
                d.hatch([(xo_, crn(xo_)), (xi_, crn(xi_)), (xi_, yt), (xo_, yt)], "masonry", name="WALL-LT")
            else:           # passage cuts the right wall
                for (a_, b_) in _subtract(y_cb, yt, [(G["y_pass0"], G["y_pass1"])]):
                    d.hatch([(xi_, a_), (xo_, a_), (xo_, b_), (xi_, b_)], "masonry", name="WALL-R")
            d.add_component(Component("Cylinder wall (masonry)", min(xo_, xi_), max(xo_, xi_), y_cb, yt, "masonry", "ANSI31x2", "-", "section"), occupy=False)
        # ---- ring beam outline ---------------------------------------------------------------------------------
        if self.reinf:
            R = self.reinf
            for sgn in (-1, 1):
                x0, x1 = sorted((sgn * r_i, sgn * r_o))
                d.rect(x0, y_s - R.depth, x1, y_s)
            d.add_component(Component("Ring beam (RC)", -r_o, r_o, y_s - R.depth, y_s, "RC", "none (bars)", "-", "section"), occupy=False)
            d.reinforced.append("RING")
        # ---- dome shell and neck -----------------------------------------------------------------------------------
        for sgn in (-1, 1):
            outer = sp(a_dome, sgn * (r_n + t_n), sgn * r_o)
            inner = sp(in_dome, sgn * r_i, sgn * r_n)
            d.hatch(outer + [(sgn * r_o, y_s), (sgn * r_i, y_s)] + inner, "rc", name="DOME")
            x0, x1 = sorted((sgn * r_n, sgn * (r_n + t_n)))
            yl = min(in_dome(x0), in_dome(x1)) - 10
            d.hatch([(x0, yl), (x1, yl), (x1, 0), (x0, 0)], "rc", name="NECK")
        d.add_component(Component("Dome shell (concrete)", -r_o, r_o, y_s, y_cr + self.dome_t, "concrete", "ANSI31", "-", "section"), occupy=False)
        d.add_component(Component("Neck (RC)", -(r_n + t_n), r_n + t_n, y_cr, 0, "concrete", "ANSI31", "-", "section"), occupy=False)
        # ---- outlines (true arcs) --------------------------------------------------------------------------------------
        ang = lambda cx, cy, x, y: math.degrees(math.atan2(y - cy, x - cx))
        a_r = ang(0, c1y, r_i, y_s)
        a_nr = ang(0, c1y, r_n, in_dome(r_n))
        d.arc((0, c1y), R1, a_r, a_nr)
        d.arc((0, c1y), R1, 180 - a_nr, 180 - a_r)
        ao_r = ang(0, c1y, r_o, G["y_do"])
        ao_n = ang(0, c1y, r_n + t_n, G["y_nk"])
        d.arc((0, c1y), R1o, ao_r, ao_n)
        d.arc((0, c1y), R1o, 180 - ao_n, 180 - ao_r)
        for sgn in (-1, 1):
            d.line((sgn * r_n, in_dome(sgn * r_n)), (sgn * r_n, 0))
            d.line((sgn * (r_n + t_n), G["y_nk"]), (sgn * (r_n + t_n), 0))
            d.line((sgn * r_i, y_cb), (sgn * r_i, y_s))
            d.line((sgn * r_o, G["y_fo"]), (sgn * r_o, G["y_do"]))
        d.line((-(r_n + t_n), 0), (-r_n, 0))
        d.line((r_n, 0), (r_n + t_n, 0))
        d.rect(-r_n, 0, r_n, 12)
        b_r = ang(0, c2y, r_i, y_cb)
        d.arc((0, c2y), R2, 180 - b_r, 360 + b_r)
        bo_r = ang(0, c2y, r_o, G["y_fo"])
        d.arc((0, c2y), R2o, 180 - bo_r, 360 + bo_r)
        d.line((-r_o, y_cb), (-r_i, y_cb), "HIDDEN", "DASHED")
        d.line((r_i, y_cb), (r_o, y_cb), "HIDDEN", "DASHED")
        # slurry zero level
        d.line((-r_i, G["y_zero"]), (r_i, G["y_zero"]), "WATERLINE", "DASHED")
        self._chamber(d, G)
        self._inlet(d, G)
        d.line((0, G["y_gb"] - 3 * d.th), (0, 6 * d.th), "CENTRELINE", "CENTER")
        # ---- dimensions -------------------------------------------------------------------------------------------------
        xd = G["x_c1"] + ew + 5 * d.th
        d.dim_v(G["y_fbo"], y_cb, xd, G["x_c1"])
        if self.h_cyl > 0:
            d.dim_v(y_cb, y_s, xd, G["x_c1"])
        d.dim_v(y_s, y_cr, xd, G["x_c1"])
        d.dim_v(y_cr, 0, xd, G["x_c1"])
        d.dim_v(G["y_fbo"], 0, xd + 6 * d.th, G["x_c1"])
        d.dim_h(-r_n, r_n, 5 * d.th, 0)
        d.dim_h(-r_i, r_i, 9 * d.th, 0)
        d.dim_h(-r_o, r_o, yb - 5 * d.th, G["y_gb"])
        # levels (relative to GL)
        if abs(y_s - G["y_zero"]) < 1:
            lv = [(y_s, f"SPRINGING / ZERO LEVEL {y_s:+.0f}")]
        else:
            lv = [(y_s, f"SPRINGING {y_s:+.0f}"), (G["y_zero"], f"ZERO LEVEL {G['y_zero']:+.0f}")]
        if self.h_cyl > 0:
            lv.append((y_cb, f"CYL. BASE {y_cb:+.0f}"))
        d.level_group(-0.45 * r_i, lv, "right", length=2 * d.th)
        # ---- leaders -------------------------------------------------------------------------------------------------------
        if self.h_cyl > 0:
            d.leader((r_o - self.wall_t / 2, (y_cb + y_s) / 2 - 200), [f"{self.wall_t:.0f}mm MASONRY WALL"], "right")
        d.leader((0.7 * r_i, a_dome(0.7 * r_i) - self.dome_t / 2 - 5), [f"{self.dome_t:.0f}mm CONCRETE DOME"], "right")
        xf = 0.6 * r_i
        d.leader((xf, (a_flr(xf) + i_flr(xf)) / 2), [f"{self.floor_t:.0f}mm CONCRETE FLOOR"], "right")
        d.leader((r_n + t_n / 2, y_cr / 2), [f"{self.neck_dia:.0f}mm \u00d8 NECK / MANHOLE"], "right", prefer_y=6 * d.th)
        d.leader((0.3 * r_i, (a_flr(0.3 * r_i) + a_flg(0.3 * r_i)) / 2), [f"{self.base_gravel:.0f}mm GRAVEL BASE"], "left")
        d.title_block(0, 20 * d.th, "SECTION A-A", f"SCALE 1:{self.scale:.0f}")

    def _inlet(self, d, G):
        P = self._pg
        cx = P["cx"]
        w2, t = self.inlet_pit_w / 2, self.inlet_pit_t
        depth = self.inlet_pit_depth
        xp = P["x_pit"]
        inv = lambda x: self.inv_y(x, G)
        crn = lambda x: self.crown_y(x, G)
        d.hatch([(cx - w2 - t, 0), (cx - w2, 0), (cx - w2, -depth - t), (cx - w2 - t, -depth - t)], "masonry", name="PITL")
        d.hatch([(xp, 0), (P["px1"], 0), (P["px1"], crn(P["px1"])), (xp, crn(xp))], "masonry", name="PITR-T")
        d.hatch([(xp, inv(xp)), (P["px1"], inv(P["px1"])), (P["px1"], P["py_bot_out"]), (xp, P["py_bot_out"])], "masonry", name="PITR-B")
        d.hatch([(cx - w2, -depth), (xp, -depth), (xp, -depth - t), (cx - w2, -depth - t)], "rc", name="PITF")
        d.polyline([(cx - w2 - t, 0), (cx - w2 - t, -depth - t), (P["px1"], -depth - t)], "OUTLINE")
        d.line((P["px1"], P["py_bot_out"]), (P["px1"], inv(P["px1"])))
        d.line((P["px1"], crn(P["px1"])), (P["px1"], 0))
        d.polyline([(cx - w2, 0), (cx - w2, -depth), (xp, -depth)], "OUTLINE")
        d.line((xp, crn(xp)), (xp, 0))
        d.line((cx - w2 - t, 0), (cx - w2, 0))
        d.line((xp, 0), (P["px1"], 0))
        d.add_component(Component("Inlet mixing pit", cx - w2 - t, P["px1"], -depth - t, 0, "masonry", "ANSI31x2", "-", "section"), occupy=False)
        # pipe lines from pit inner face to digester inner face
        x_in = -G["r_i"]
        for f in (inv, crn):
            d.line((xp, f(xp)), (x_in, f(x_in)), "PIPE")
        xm = (xp + x_in) / 2
        d.leader((xm, crn(xm)), [f"{self.inlet_dia:.0f}mm \u00d8 INLET PIPE", f"@ {self.inlet_slope_deg:.0f}\u00b0"], "left", prefer_y=-3 * d.th)

    def _chamber(self, d, G):
        r_o = G["r_o"]
        x0 = r_o
        ct = self.chamber_t
        xi0, xi1 = x0 + ct, x0 + ct + self.chamber_w
        x1 = xi1 + ct
        y_chf, y_chb = G["y_chf"], G["y_chb"]
        y_top = 0.0
        # chamber floor
        d.hatch([(x0, y_chb), (x1, y_chb), (x1, y_chf), (x0, y_chf)], "rc", name="CHFLOOR")
        d.hatch([(x1 - ct, y_chf), (x1, y_chf), (x1, y_top), (x1 - ct, y_top)], "masonry", name="CHWALLR")
        # left chamber wall (above the passage and below it)
        for (a, b) in _subtract(y_chf, G["y_do"] if False else y_top, [(G["y_pass0"], G["y_pass1"])]):
            d.hatch([(x0, a), (xi0, a), (xi0, b), (x0, b)], "masonry", name="CHWALLL")
        d.add_component(Component("Outlet chamber", x0, x1, y_chb, y_top, "masonry+RC", "ANSI31x2", "-", "section"), occupy=False)
        # outline
        d.polyline([(x0, y_chb), (x1, y_chb), (x1, y_top)], "OUTLINE")
        d.line((xi1, y_chf), (xi1, y_top))
        d.line((xi0, y_chf), (xi1, y_chf))
        d.line((xi0, G["y_pass1"]), (xi0, y_top))
        d.line((xi0, y_chf), (xi0, G["y_pass0"]))
        d.line((x0, y_top), (xi0, y_top))
        d.line((xi1, y_top), (x1, y_top))
        # passage (through both walls)
        for y in (G["y_pass0"], G["y_pass1"]):
            d.line((x0, y), (xi0, y), "HIDDEN", "DASHED")
            d.line((G["r_i"], y), (x0, y), "HIDDEN", "DASHED")
        # overflow level and outlet pipe through the right wall at zero level
        yz = G["y_zero"]
        d.line((xi0, yz), (xi1, yz), "WATERLINE", "DASHED")
        for y in (yz - self.outlet_dia, yz):
            d.line((xi1, y), (x1 + 3 * self.outlet_dia * 4, y), "PIPE")
        d.vertical_break(x1 + 3 * self.outlet_dia * 4, yz - self.outlet_dia, yz, 0.25 * self.outlet_dia, "Outlet pipe")
        d.leader((xi0 + self.chamber_w / 2, yz), ["OUTLET CHAMBER", "OVERFLOW (ZERO) LEVEL"], "right")
        d.leader((x1 + 100, yz - self.outlet_dia / 2), [f"{self.outlet_dia:.0f}mm Ø OVERFLOW OUTLET"], "right")
        d.leader((xi0 - 100, (G["y_pass0"] + G["y_pass1"]) / 2), [f"{self.passage_h:.0f} HIGH OUTLET PASSAGE"], "right")

    # -- plan ----------------------------------------------------------------------------------
    def _plan(self, d, G, cy):
        r_i, r_o, r_n = G["r_i"], G["r_o"], G["r_n"]
        t_n = self.neck_t
        P = self._pg
        d.add_component(Component("Plan: digester", -r_o, r_o, cy - r_o, cy + r_o, "-", "-", "-", "plan"))
        for r, lay, lt in ((r_o, "HIDDEN", "DASHED"), (r_i, "HIDDEN", "DASHED"), (r_n + t_n, "OUTLINE", None), (r_n, "OUTLINE", None)):
            d.circle((0, cy), r, lay, linetype=lt)
        d.line((-r_n, cy - r_n), (r_n, cy + r_n))
        d.line((-r_n, cy + r_n), (r_n, cy - r_n))
        ct = self.chamber_t
        x0, x1 = r_o, r_o + 2 * ct + self.chamber_w
        hw = max(self.chamber_w / 2, 300)
        d.polyline([(x0, cy - hw - ct), (x1, cy - hw - ct), (x1, cy + hw + ct), (x0, cy + hw + ct)], "OUTLINE", closed=True)
        d.polyline([(x0 + ct, cy - hw), (x1 - ct, cy - hw), (x1 - ct, cy + hw), (x0 + ct, cy + hw)], "OUTLINE", closed=True)
        w2, t = self.inlet_pit_w / 2, self.inlet_pit_t
        cx = P["cx"]
        d.polyline([(cx - w2 - t, cy - w2 - t), (cx + w2 + t, cy - w2 - t), (cx + w2 + t, cy + w2 + t), (cx - w2 - t, cy + w2 + t)], "OUTLINE", closed=True)
        d.polyline([(cx - w2, cy - w2), (cx + w2, cy - w2), (cx + w2, cy + w2), (cx - w2, cy + w2)], "OUTLINE", closed=True)
        for yy in (cy - self.inlet_dia / 2, cy + self.inlet_dia / 2):
            d.line((cx + w2 + t, yy), (-r_o, yy), "PIPE")
        d.line((cx - w2 - t - 3 * d.th, cy), (x1 + 3 * d.th, cy), "CENTRELINE", "CENTER")
        d.line((0, cy - hw - ct - 3 * d.th), (0, cy + hw + ct + 3 * d.th), "CENTRELINE", "CENTER")
        ybd = cy - max(r_o, hw + ct) - 6 * d.th
        d.dim_h(-r_o, r_o, ybd, cy - r_o)
        d.dim_h(x0, x1, ybd, cy - hw - ct)
        d.title_block(0, ybd - 12 * d.th, "PLAN", f"SCALE 1:{self.scale:.0f}")

    # -- ring beam reinforcement -----------------------------------------------------------------
    def _ring(self, d, G):
        R = self.reinf
        c = R.cover
        r_i, r_o, y_s = G["r_i"], G["r_o"], G["y_s"]
        dv = R.long_dia
        lk = R.link.dia
        sch = self.sched
        # sections of the ring beam cut at both sides of the axis: x range [r_i, r_o] (full wall width)
        for sgn in (-1, 1):
            x_in, x_out = sorted((sgn * r_i, sgn * r_o))
            # link: open rectangle at cover, opening at the top (hooks)
            xa, xb = x_in + c + lk / 2, x_out - c - lk / 2
            ya, yb = y_s - R.depth + c + lk / 2, y_s - c - lk / 2
            hook = 6 * lk
            hl = hook
            if hl > (xb - xa) / 2 or hl < bend_centre_radius(lk, True):
                d.issues.err("LINK-HOOK", f"link hook leg {hl:.0f} does not fit / is shorter than bend tangent")
            else:
                d.bar_path([(xa + hl, yb), (xa, yb), (xa, ya), (xb, ya), (xb, yb), (xb - hl, yb)], lk, bend_centre_radius(lk, True))
            # longitudinal bars (circles): two rows, n/2 per face
            n_face = R.long_bars // 2
            xs = [xa + lk / 2 + dv / 2 + i * ((xb - xa) - lk - dv) / max(n_face - 1, 1) for i in range(n_face)] if n_face > 1 else [(xa + xb) / 2]
            for yy in (ya + lk / 2 + dv / 2, yb - lk / 2 - dv / 2):
                for xx in xs:
                    d.solid_bar(xx, yy, dv / 2)
        # leaders
        d.leader((r_o - c - dv, y_s - c - dv), [f"{R.long_bars} D{R.long_dia:.0f} RING", f"D{lk:.0f}-{R.link.spacing:.0f} LINKS"], "right", prefer_y=y_s + 800)
        # schedule: hoop bars along circumference at the mean bar radius, lap = tension anchorage (RECALLED)
        from kernel.rules import anchorage_length
        r_bar = (r_i + r_o) / 2
        circ = 2 * math.pi * r_bar
        lap = math.ceil(anchorage_length(dv, 30.0, 460.0) / 25) * 25
        lab = sch.add(dv, 0, "ring bar (lapped)", "ring beam long.", R.long_bars, circ + lap)
        link_len = 2 * ((R.width - 2 * c) + (R.depth - 2 * c)) + 2 * 10 * lk
        n_links = math.ceil(circ / R.link.spacing)
        lab2 = sch.add(lk, R.link.spacing, "link (open, hooked)", "ring beam links", n_links, link_len)
        d.bars.append(BarRec("RING-L", "ring beam longitudinal (circles)", f"y={y_s:.0f}", f"n={R.long_bars}", 0.0, lab))
        d.bars.append(BarRec("RING-LK", "ring beam links", f"y={y_s:.0f}", f"n={n_links}", bend_centre_radius(lk, True), lab2))
        d.issues.unv("LAP-LENGTH", "ring bar lap = tension anchorage length (RECALLED); no 1.4 factor; link hook length assumed 10 dia")
