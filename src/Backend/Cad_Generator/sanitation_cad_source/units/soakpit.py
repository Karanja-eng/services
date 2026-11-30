"""Circular soak pit (soakaway): lined (honeycomb masonry) or aggregate-filled,
with RC cover slab (two-way bars, manhole opening) and inlet pipe.

Section is cut on a diameter; plan shows slab outline, opening, pit and
lining (hidden) and slab bars.  Origin: x=0 on pit axis, y=0 at ground level.
Coordinates: below ground negative.  The cover slab bearing is on the lining.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List, Optional

from kernel.core import Drafter, Component, BarRec, arc_pts
from kernel.rules import Issues, area_per_m, min_clear_spacing
from kernel.schedule import Schedule
from units.box import BarSpec, _layout_positions, _subtract


@dataclass
class SlabReinf:
    bars: BarSpec = field(default_factory=lambda: BarSpec(10, 150))   # both ways, each face = 1 layer each way
    cover: float = 40.0
    hagg: float = 20.0


@dataclass
class SoakPit:
    name: str = "SOAK PIT"
    scale: float = 20.0
    mode: str = "lined"               # "lined" | "filled"
    dia_int: float = 1500.0           # internal diameter of lining (lined) / excavation core (filled)
    depth: float = 2500.0             # base to underside of cover slab
    lining_t: float = 215.0           # masonry lining thickness (drawing input)
    honeycomb: bool = True            # open perpends in alternate courses
    course_h: float = 100.0           # brick course incl. joint (input)
    open_frac: float = 0.5            # fraction of alternate course left open
    surround_t: float = 150.0         # gravel surround thickness outside lining (0 = none)
    base_gravel: float = 150.0        # gravel under / in base
    slab_t: float = 150.0
    slab_bearing: float = 150.0       # bearing of slab on lining beyond lining outer? -> overhang past lining outer face
    opening_dia: float = 450.0
    soil_cover: float = 0.0           # soil above slab
    pipe_dia: float = 100.0
    pipe_drop: float = 300.0          # inlet invert below slab soffit? -> invert BELOW slab underside by this
    pipe_stub_out: float = 600.0
    has_inlet: bool = True            # False for latrine pits (no inlet pipe)
    opening_kind: str = "round"       # "round" access cover | "squat" rectangular squat hole
    opening_w: float = 0.0            # squat hole width across the section (plan Y); opening_dia is its length
    vent_dia: float = 0.0             # >0 adds a vent pipe through the slab (VIP latrine)
    vent_x: float = 0.0               # vent axis offset from pit axis (plan X, positive right)
    vent_h: float = 2000.0            # vent pipe height above slab top
    water_table_depth: Optional[float] = None   # below GL, positive number (mm)
    min_wt_clearance: float = 1000.0  # DEFAULT UNVERIFIED
    reinf: Optional[SlabReinf] = None
    assumptions: List[str] = field(default_factory=list)

    # -------------------------------------------------------------- geometry
    def g(self):
        r_i = self.dia_int / 2
        r_o = r_i + (self.lining_t if self.mode == "lined" else 0.0)
        r_ex = r_o + self.surround_t
        G = dict(r_i=r_i, r_o=r_o, r_ex=r_ex)
        G["y_st"] = -self.soil_cover                  # slab top
        G["y_sb"] = G["y_st"] - self.slab_t           # slab soffit
        G["y_bot"] = G["y_sb"] - self.depth           # pit base (top of base gravel)
        G["y_ex"] = G["y_bot"] - self.base_gravel     # excavation bottom
        G["r_s"] = r_o + self.slab_bearing            # slab radius
        G["y_inv"] = G["y_sb"] - self.pipe_drop
        return G

    def openings(self):
        """Plan bounding boxes (relative to the pit axis) of every slab opening."""
        if self.opening_kind == "squat":
            hx, hy = self.opening_dia / 2, self.opening_w / 2
        else:
            hx = hy = self.opening_dia / 2
        ops = [dict(name="opening", x0=-hx, x1=hx, y0=-hy, y1=hy, round=self.opening_kind == "round")]
        if self.vent_dia > 0:
            v = self.vent_dia / 2
            ops.append(dict(name="vent", x0=self.vent_x - v, x1=self.vent_x + v, y0=-v, y1=v, round=True))
        return ops

    # ------------------------------------------------------------ validation
    def validate(self) -> Issues:
        I = Issues()
        G = self.g()
        for nm in ("dia_int", "depth", "slab_t", "opening_dia", "pipe_dia", "course_h"):
            if getattr(self, nm) <= 0:
                I.err("DIM-NONPOS", f"{nm} must be > 0")
        for nm in ("base_gravel", "surround_t", "soil_cover"):
            if getattr(self, nm) < 0:
                I.err("DIM-NONPOS", f"{nm} must be >= 0")
        if I.errors:
            return I
        if self.mode not in ("lined", "filled"):
            I.err("MODE", "mode must be lined or filled")
        if self.mode == "lined" and self.lining_t < 100:
            I.err("LINING", "lining thickness < 100")
        if self.opening_kind not in ("round", "squat"):
            I.err("OPENING", "opening_kind must be round or squat")
        if self.opening_kind == "squat" and self.opening_w <= 0:
            I.err("OPENING", "squat hole needs opening_w > 0")
        if self.opening_dia > self.dia_int - 300:
            I.err("OPENING", "opening leaves < 150 ligament each side inside the pit")
        ops_ = self.openings()
        for k in range(len(ops_)):
            o = ops_[k]
            if max(abs(o["x0"]), abs(o["x1"]), abs(o["y0"]), abs(o["y1"])) > G["r_i"] - 100:
                I.err("OPENING-OUT", f"{o['name']} not within the pit plan (needs 100 inside the lining)")
            for o2 in ops_[k + 1:]:
                if not (o["x1"] + 100 <= o2["x0"] or o2["x1"] + 100 <= o["x0"] or o["y1"] + 100 <= o2["y0"] or o2["y1"] + 100 <= o["y0"]):
                    I.err("OPENING-CLASH", f"{o['name']} and {o2['name']} closer than 100 (DEFAULT)")
        if self.vent_dia > 0 and self.vent_h < 500:
            I.err("VENT", "vent pipe height above slab < 500")
        if G["r_s"] - G["r_o"] < 100:
            I.err("BEARING", "slab bearing on lining < 100 (DEFAULT limit)")
        if self.opening_dia > 2 * G["r_s"] - 2 * 300:
            I.err("OPENING", "opening too large for slab (needs 300 ligament, DEFAULT)")
        if self.has_inlet and (self.pipe_drop < 0 or self.pipe_drop + self.pipe_dia > self.depth - 300):
            I.err("PIPE-LEVEL", "inlet invert/crown outside the pit height (needs 300 above base)")
        if self.depth / self.dia_int > 3.0:
            I.warn("SLENDER", f"depth/diameter {self.depth/self.dia_int:.1f} > 3.0 (DEFAULT UNVERIFIED): deep narrow pit - check stability/construction")
        if self.mode == "lined" and self.honeycomb and not (0.1 <= self.open_frac <= 0.6):
            I.err("HONEYCOMB", "open_frac must be between 0.1 and 0.6 (DEFAULT) to keep the lining stable")
        if self.water_table_depth is not None:
            clear = self.water_table_depth - (-G["y_ex"])
            if clear < self.min_wt_clearance:
                I.err("WATER-TABLE", f"base {(-G['y_ex']):.0f} below GL leaves {clear:.0f} to water table < {self.min_wt_clearance:.0f} (DEFAULT UNVERIFIED)")
        else:
            I.info("WATER-TABLE", "water_table_depth not supplied: separation check skipped")
        I.unv("SETBACKS", "setback distances to boreholes / foundations / boundaries are NOT checked (no source)")
        I.unv("INFILTRATION", "capacity comes from sizing.soakpit_sizing with a user-supplied infiltration rate")
        if self.reinf:
            R = self.reinf
            if R.bars.spacing - R.bars.dia < min_clear_spacing(R.bars.dia, R.hagg):
                I.err("BAR-SPACING", "slab bar clear spacing too small")
            if self.slab_t < 2 * R.cover + 2 * R.bars.dia + 10:
                I.err("CLASH", f"slab {self.slab_t:.0f} too thin for cover {R.cover:.0f} and two crossed layers")
            span = self.dia_int + 2 * (G["r_o"] - G["r_i"])
            if span / self.slab_t > 20:
                I.warn("SLAB-SLENDER", f"span/depth {span/self.slab_t:.1f} > 20 (DEFAULT UNVERIFIED rule of thumb)")
            ph = area_per_m(R.bars.dia, R.bars.spacing) / (1000 * self.slab_t)
            if ph < 0.0013:
                I.warn("MIN-STEEL", f"{ph*100:.3f}% < 0.13% (RECALLED BS 8110)")
            I.unv("SLAB-DESIGN", "slab loading (soil, traffic, live) NOT checked; bars are a template")
        for a in self.assumptions:
            I.info("ASSUMPTION", a)
        return I

    # -------------------------------------------------------------- build
    def build(self, check=True) -> Drafter:
        I = self.validate()
        if check:
            I.raise_if_errors()
        d = Drafter(self.name, self.scale)
        d.issues.extend(I)
        G = self.g()
        self.sched = Schedule()
        self._section(d, G)
        plan_cy = G["y_ex"] - 24 * d.th - G["r_s"]
        self._plan(d, G, plan_cy)
        if self.reinf:
            self._bars(d, G, plan_cy)
        ew = max(10 * d.th, self.pipe_stub_out + 4 * d.th)
        ext = (-G["r_ex"] - ew - 8 * d.th, plan_cy - G["r_s"] - 16 * d.th,
               G["r_ex"] + ew + 14 * d.th, 14 * d.th + (self.vent_h if self.vent_dia > 0 else 0))
        if self.reinf:
            self.sched.draw(d, ext[2] + 40 * d.th, ext[1] + 40 * d.th)
        d.finish(ext)
        self.extent = ext
        return d

    # -- section --------------------------------------------------------------
    def _section(self, d: Drafter, G):
        r_i, r_o, r_ex, r_s = G["r_i"], G["r_o"], G["r_ex"], G["r_s"]
        y_st, y_sb, y_bot, y_ex = G["y_st"], G["y_sb"], G["y_bot"], G["y_ex"]
        reinforced = self.reinf is not None
        op = self.opening_dia / 2
        # excavation boundary / earth either side
        ew = max(10 * d.th, self.pipe_stub_out + 4 * d.th)
        for sgn in (-1, 1):
            xa = sgn * (r_ex if self.surround_t > 0 else r_o)
            d.hatch([(xa, y_ex), (xa + sgn * ew, y_ex), (xa + sgn * ew, 0), (xa, 0)], "earth", name="EARTH")
            d.vertical_break(xa + sgn * ew, y_ex, 0, 0.5 * d.th, "Earth")
            d.ground_line(*sorted((xa + sgn * ew, sgn * r_s)), 0)
        d.components.append(Component("Excavation", -r_ex, r_ex, y_ex, 0, "earth", "ANSI31", "vertical @ edge", "section"))
        # base gravel
        if self.base_gravel > 0:
            d.hatch([(-r_ex, y_ex), (r_ex, y_ex), (r_ex, y_bot), (-r_ex, y_bot)], "fill", name="BASEGRAVEL")
            d.add_component(Component("Base gravel", -r_ex, r_ex, y_ex, y_bot, "gravel", "GRAVEL", "-", "section"), occupy=False)
        # surround gravel
        if self.surround_t > 0:
            for sgn in (-1, 1):
                x0, x1 = sorted((sgn * r_o, sgn * r_ex))
                d.hatch([(x0, y_bot), (x1, y_bot), (x1, y_sb), (x0, y_sb)], "fill", name="SURROUND")
                d.add_component(Component("Gravel surround", x0, x1, y_bot, y_sb, "gravel", "GRAVEL", "-", "section"), occupy=False)
            d.line((-r_ex, y_ex), (-r_ex, y_sb))
            d.line((r_ex, y_ex), (r_ex, y_sb))
        d.line((-r_ex, y_ex), (r_ex, y_ex))
        # lining (lined) or aggregate fill (filled)
        if self.mode == "lined":
            n = int((y_sb - y_bot) // self.course_h)
            hc = (y_sb - y_bot) / n
            for sgn in (-1, 1):
                x0, x1 = sorted((sgn * r_i, sgn * r_o))
                for k in range(n):
                    ya, yb = y_bot + k * hc, y_bot + (k + 1) * hc
                    if self.honeycomb and k % 2 == 1:
                        # open perpend at this course in the section plane: draw only the two bounding joints
                        w = (x1 - x0)
                        d.line((x0, ya), (x1, ya), "HIDDEN", "DASHED")
                        d.line((x0, yb), (x1, yb), "HIDDEN", "DASHED")
                    else:
                        d.hatch([(x0, ya), (x1, ya), (x1, yb), (x0, yb)], "masonry", name=f"LINE{k}")
                d.line((sgn * r_i, y_bot), (sgn * r_i, y_sb))
                d.line((sgn * r_o, y_bot), (sgn * r_o, y_sb))
                d.add_component(Component("Masonry lining", x0, x1, y_bot, y_sb, "masonry", "ANSI31x2",
                                              "honeycomb" if self.honeycomb else "solid", "section"), occupy=False)
            d.line((-r_o, y_bot), (-r_i, y_bot))
            d.line((r_o, y_bot), (r_i, y_bot))
        else:
            d.hatch([(-r_i, y_bot), (r_i, y_bot), (r_i, y_sb), (-r_i, y_sb)], "fill", name="FILL")
            d.add_component(Component("Aggregate fill", -r_i, r_i, y_bot, y_sb, "gravel", "GRAVEL", "-", "section"), occupy=False)
        # cover slab with openings (section cut on the pit diameter through y=0)
        ops = [o for o in self.openings() if o["y0"] <= 0 <= o["y1"]]
        d.add_component(Component("RC cover slab", -r_s, r_s, y_sb, y_st, "RC", "none (bars)" if reinforced else "ANSI31", "-", "section"), occupy=False)
        segs = _subtract(-r_s, r_s, [(o["x0"], o["x1"]) for o in ops])
        if reinforced:
            d.reinforced.append("RC")
        else:
            for a_, b_ in segs:
                d.hatch([(a_, y_sb), (b_, y_sb), (b_, y_st), (a_, y_st)], "rc", name="SLAB")
        d.line((-r_s, y_sb), (-r_s, y_st))
        d.line((r_s, y_sb), (r_s, y_st))
        for a_, b_ in segs:
            d.line((a_, y_st), (b_, y_st))
            d.line((a_, y_sb), (b_, y_sb))
        for o in ops:
            d.line((o["x0"], y_sb), (o["x0"], y_st))
            d.line((o["x1"], y_sb), (o["x1"], y_st))
        main = self.openings()[0]
        if self.opening_kind == "round":
            d.rect(main["x0"], y_st, main["x1"], y_st + 12)
            d.add_component(Component("Cover + frame", main["x0"], main["x1"], y_st, y_st + 12, "cast iron/precast", "-", "-", "section"))
        if self.vent_dia > 0:
            v = self.vent_dia / 2
            for s in (-1, 1):
                d.line((self.vent_x + s * v, y_sb - 150), (self.vent_x + s * v, y_st + self.vent_h), "PIPE")
            top = y_st + self.vent_h
            d.line((self.vent_x - v, top), (self.vent_x + v, top), "PIPE")
            d.polyline([(self.vent_x - v, top - 60), (self.vent_x - v / 2, top - 120), (self.vent_x, top - 60), (self.vent_x + v / 2, top - 120), (self.vent_x + v, top - 60)], "PIPE")
            d.add_component(Component("Vent pipe", self.vent_x - v, self.vent_x + v, y_sb - 150, top, "uPVC", "-", "-", "section"), occupy=False)
        # soil above slab if any
        if self.soil_cover > 0:
            d.hatch([(-r_s, y_st), (r_s, y_st), (r_s, 0), (-r_s, 0)], "earth", name="COVERSOIL")
        # centre line
        d.line((0, y_ex - 3 * d.th), (0, 6 * d.th), "CENTRELINE", "CENTER")
        # inlet pipe on left
        yi, yc = G["y_inv"], G["y_inv"] + self.pipe_dia
        xe = -(r_ex + self.pipe_stub_out)
        if self.has_inlet:
            for y in (yi, yc):
                d.line((xe, y), (-r_i, y), "PIPE")
            d.vertical_break(xe, yi, yc, 0.25 * self.pipe_dia, "Inlet pipe")
        # dimensions
        xd = r_ex + ew + 6 * d.th
        if self.base_gravel > 0:
            d.dim_v(y_ex, y_bot, xd, r_ex + ew)
        d.dim_v(y_bot, y_sb, xd, r_ex + ew)
        d.dim_v(y_sb, y_st, xd, r_ex + ew)
        d.dim_v(y_ex, y_st, xd + 6 * d.th, r_ex + ew)
        dy = 5 * d.th
        xs = [-r_s, -r_o, -r_i, r_i, r_o, r_s] if self.mode == "lined" else [-r_s, -r_i, r_i, r_s]
        d.dim_chain_h(xs, y_st + dy, y_st)
        for o in self.openings():
            if o["y0"] <= 0 <= o["y1"]:
                d.dim_h(o["x0"], o["x1"], y_st + (9.5 if o["name"] == "opening" else 13.5) * d.th, y_st)
        d.dim_h(-r_ex, r_ex, y_ex - 5 * d.th, y_ex)
        # leaders
        d.leader((r_s * 0.8, (y_st + y_sb) / 2), [f"{self.slab_t:.0f}mm R.C. SLAB", "COVER"], "right")
        if self.opening_kind == "round":
            d.leader((op * 0.9, y_st + 12), [f"{self.opening_dia:.0f} DIA ACCESS", "COVER & FRAME"], "right", prefer_y=y_st + 12 * d.th)
        else:
            d.leader((op * 0.9, y_st), [f"SQUAT HOLE {self.opening_dia:.0f} x {self.opening_w:.0f}"], "right", prefer_y=y_st + 12 * d.th)
        if self.vent_dia > 0:
            d.leader((self.vent_x + self.vent_dia / 2, y_st + self.vent_h * 0.6), [f"{self.vent_dia:.0f}mm \u00d8 VENT PIPE", "WITH FLY SCREEN"], "right", prefer_y=y_st + 30 * d.th)
        if self.mode == "lined":
            d.leader((r_o - self.lining_t / 2, (y_sb + y_bot) / 2),
                     [f"{self.lining_t:.0f}mm {'HONEYCOMB ' if self.honeycomb else ''}MASONRY", "LINING"], "right")
        else:
            d.leader((r_i * 0.5, (y_sb + y_bot) / 2), ["AGGREGATE FILL", "(CLEAN STONE)"], "right")
        if self.surround_t > 0:
            d.leader((r_ex - self.surround_t / 2, (y_bot + y_sb) / 2 - 500), [f"{self.surround_t:.0f}mm GRAVEL SURROUND"], "right")
        if self.base_gravel > 0:
            d.leader((r_ex * 0.5, (y_ex + y_bot) / 2), [f"{self.base_gravel:.0f}mm GRAVEL BASE"], "right")
        if self.has_inlet:
            d.leader((-r_ex - self.pipe_stub_out * 0.5, yc), [f"{self.pipe_dia:.0f}mm \u00d8 INLET PIPE"], "left")
        d.title_block(0, y_st + 20 * d.th, "SECTION A-A", f"SCALE 1:{self.scale:.0f}")

    # -- plan ---------------------------------------------------------------------
    def _plan(self, d: Drafter, G, cy):
        r_i, r_o, r_s, r_ex = G["r_i"], G["r_o"], G["r_s"], G["r_ex"]
        op = self.opening_dia / 2
        self._pcy = cy
        d.components.append(Component("Plan: slab", -r_s, r_s, cy - r_s, cy + r_s, "RC", "-", "-", "plan"))
        for r, lay, lt in ((r_s, "OUTLINE", None), (r_o, "HIDDEN", "DASHED"),
                           (r_i, "HIDDEN", "DASHED"), (r_ex, "HIDDEN", "DASHED")):
            d.circle((0, cy), r, lay, linetype=lt)
        for o in self.openings():
            if o["round"]:
                d.circle(((o["x0"] + o["x1"]) / 2, cy + (o["y0"] + o["y1"]) / 2), (o["x1"] - o["x0"]) / 2, "OUTLINE")
                if o["name"] == "opening":
                    d.line((o["x0"], cy + o["y0"]), (o["x1"], cy + o["y1"]))
                    d.line((o["x0"], cy + o["y1"]), (o["x1"], cy + o["y0"]))
            else:
                d.rect(o["x0"], cy + o["y0"], o["x1"], cy + o["y1"])
        yc = cy
        xe = -(r_ex + self.pipe_stub_out)
        if self.has_inlet:
            for yy in (yc - self.pipe_dia / 2, yc + self.pipe_dia / 2):
                d.line((xe, yy), (-r_s, yy), "PIPE")
            d.vertical_break(xe, yc - self.pipe_dia / 2, yc + self.pipe_dia / 2, 0.25 * self.pipe_dia, "Pipe plan")
            d.line((xe, yc), (-r_i, yc), "CENTRELINE", "CENTER")
        d.line((0, cy - r_ex - 3 * d.th), (0, cy + r_ex + 3 * d.th), "CENTRELINE", "CENTER")
        d.line((-r_ex - 3 * d.th, cy), (r_ex + 3 * d.th, cy), "CENTRELINE", "CENTER")
        d.dim_h(-r_s, r_s, cy - r_ex - 6 * d.th, cy - r_ex)
        d.title_block(0, cy - r_ex - 16 * d.th, "PLAN", f"SCALE 1:{self.scale:.0f}")

    # -- reinforcement ---------------------------------------------------------------
    def _bars(self, d: Drafter, G, cy):
        R = self.reinf
        c, db = R.cover, R.bars.dia
        r_s = G["r_s"]
        op = self.opening_dia / 2
        y_bot_layer = G["y_sb"] + c + db / 2          # layer A (in plane in the section)
        y_top_layer = G["y_st"] - c - db / 2          # layer A top? keep a single mesh per face
        y_bot_B = y_bot_layer + db                    # layer B circles above A
        y_top_B = y_top_layer - db
        # chord length of a circular slab at offset u from the axis
        def half_chord(u, r):
            return math.sqrt(max(r * r - u * u, 0.0))
        reach = r_s - c
        ops = self.openings()

        def cuts_row(u):
            """x-intervals removed from a bar running along X at plan offset u."""
            return [(o["x0"] - c, o["x1"] + c) for o in ops if o["y0"] - db <= u <= o["y1"] + db]

        def cuts_col(u):
            """y-intervals removed from a bar running along Y at plan offset u."""
            return [(o["y0"] - c, o["y1"] + c) for o in ops if o["x0"] - db <= u <= o["x1"] + db]

        def clipped(u, cuts):
            h = half_chord(u, r_s - c)
            return _subtract(-h, h, cuts)

        # in-plane bars on the diameter (u=0) in the section
        for yy in (y_bot_layer, y_top_layer):
            for a_, b_ in clipped(0.0, cuts_row(0.0)):
                d.bar_path([(a_, yy), (b_, yy)], db, 0)
        # circles for the other direction (bars along Y), absent inside opening x-ranges
        xs = _layout_positions(-r_s, r_s, R.bars.spacing, db, c)
        keep = [x for x in xs if not any(o["x0"] - c - db <= x <= o["x1"] + c + db for o in ops if o["y0"] <= 0 <= o["y1"])]
        for x in keep:
            d.solid_bar(x, y_bot_B, db / 2)
            d.solid_bar(x, y_top_B, db / 2)
        for o in ops:
            if o["y0"] <= 0 <= o["y1"]:
                for x in (o["x0"] - c - db / 2, o["x1"] + c + db / 2):
                    d.solid_bar(x, y_bot_B, db / 2)
                    d.solid_bar(x, y_top_B, db / 2)
        # schedule: every bar developed as the chord pieces that survive the openings
        offs = xs
        chords = []
        for u in offs:
            for direction in ("X", "Y"):
                cuts = cuts_row(u) if direction == "X" else cuts_col(u)
                for a_, b_ in clipped(u, cuts):
                    chords.append(b_ - a_)
        from units.box import _group
        for lay in ("bottom", "top"):
            for ln, cnt in sorted(_group(chords).items()):
                self.sched.add(db, R.bars.spacing, "straight (chord)", f"slab {lay}", cnt, ln)
        d.bars.append(BarRec("SLAB-X", "slab bars in plane (section)", f"y={y_bot_layer:.0f}/{y_top_layer:.0f}", "interrupted at openings", 0.0, f"D{db:.0f}-{R.bars.spacing:.0f}"))
        d.bars.append(BarRec("SLAB-Y", "slab bars (circles)", f"y={y_bot_B:.0f}/{y_top_B:.0f}", f"n={len(keep)}+trimmers", 0.0, f"D{db:.0f}-{R.bars.spacing:.0f}"))
        d.leader((-reach * 0.7, y_top_layer), [f"D{db:.0f}-{R.bars.spacing:.0f} T&B EACH WAY"], "left")
        # plan bars (bottom mesh shown), both directions
        for u in offs:
            h = half_chord(u, r_s - c)
            for a_, b_ in clipped(u, cuts_col(u)):
                d.bar_path([(u, cy + a_), (u, cy + b_)], db, 0)
            for a_, b_ in clipped(u, cuts_row(u)):
                d.bar_path([(a_, cy + u), (b_, cy + u)], db, 0)
        d.reinforced.append("RC")
