"""Leach trench, floating-drum digester and tubular-bag digester.

All numbers are drawing inputs.  Checks are geometric/hydraulic consistency;
capacity rules need user-supplied rates (no defaults invented).
Coordinates: x=0 on the centreline, y=0 at ground level (below ground negative).
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import List, Optional

from kernel.core import Drafter, Component, BarRec, arc_pts
from kernel.rules import Issues
from units.box import _subtract


# ============================================================ leach trench
@dataclass
class LeachTrench:
    name: str = "LEACH (DRAINAGE) TRENCH"
    scale: float = 10.0
    trench_w: float = 600.0
    depth: float = 900.0                 # GL to trench bottom
    gravel_below: float = 150.0          # gravel under pipe
    gravel_above: float = 50.0           # gravel over pipe crown
    pipe_dia: float = 100.0
    pipe_material: str = "PERFORATED PVC"
    length: float = 10000.0
    fall_ratio: float = 200.0            # 1 in N  (input; no default design value is asserted)
    geotextile: bool = True
    water_table_depth: Optional[float] = None
    min_soil_cover: float = 300.0        # DEFAULT UNVERIFIED
    min_gravel_side: float = 100.0       # DEFAULT UNVERIFIED  (half of (trench_w - pipe_dia))
    min_wt_clearance: float = 1000.0     # DEFAULT UNVERIFIED
    assumptions: List[str] = field(default_factory=list)

    def g(self):
        y_bot = -self.depth
        y_inv = y_bot + self.gravel_below
        y_crown = y_inv + self.pipe_dia
        y_gt = y_crown + self.gravel_above
        return dict(y_bot=y_bot, y_inv=y_inv, y_crown=y_crown, y_gt=y_gt, cover=-y_gt)

    def validate(self) -> Issues:
        I = Issues()
        for nm in ("trench_w", "depth", "pipe_dia", "gravel_below", "gravel_above", "length", "fall_ratio"):
            if getattr(self, nm) <= 0:
                I.err("DIM-NONPOS", f"{nm} must be > 0")
        if I.errors:
            return I
        G = self.g()
        if G["cover"] < self.min_soil_cover:
            I.err("COVER", f"soil cover {G['cover']:.0f} < {self.min_soil_cover:.0f} (DEFAULT UNVERIFIED)")
        side = (self.trench_w - self.pipe_dia) / 2
        if side < self.min_gravel_side:
            I.err("SIDE-GRAVEL", f"gravel beside pipe {side:.0f} < {self.min_gravel_side:.0f} (DEFAULT UNVERIFIED)")
        fall = self.length / self.fall_ratio
        if fall >= self.depth - G["cover"] - self.gravel_below:
            I.warn("FALL", f"fall along the trench {fall:.0f} large relative to depth: check inlet / outlet levels")
        if self.water_table_depth is not None and self.water_table_depth - self.depth < self.min_wt_clearance:
            I.err("WATER-TABLE", f"trench base {self.depth:.0f} leaves {self.water_table_depth - self.depth:.0f} to water table < {self.min_wt_clearance:.0f} (DEFAULT UNVERIFIED)")
        I.unv("LENGTH", "trench length must come from sizing with a site infiltration rate (sizing.leach_trench_length)")
        for a in self.assumptions:
            I.info("ASSUMPTION", a)
        return I

    def build(self, check=True) -> Drafter:
        I = self.validate()
        if check:
            I.raise_if_errors()
        d = Drafter(self.name, self.scale)
        d.issues.extend(I)
        G = self.g()
        hw = self.trench_w / 2
        ew = 10 * d.th
        # earth beside trench
        for sgn in (-1, 1):
            x0, x1 = sorted((sgn * hw, sgn * (hw + ew)))
            d.hatch([(x0, G["y_bot"] - 4 * d.th), (x1, G["y_bot"] - 4 * d.th), (x1, 0), (x0, 0)], "earth", name="EARTH")
            d.vertical_break(sgn * (hw + ew), G["y_bot"] - 4 * d.th, 0, 0.5 * d.th, "Earth")
            d.ground_line(*sorted((sgn * (hw + ew), sgn * hw)), 0)
        d.line((-hw, 0), (hw, 0), "GROUND")
        # backfill soil above gravel (hatch earth at lower density by using sand?) -> plain soil: earth hatch
        d.hatch([(-hw, G["y_gt"]), (hw, G["y_gt"]), (hw, 0), (-hw, 0)], "earth", name="BACKFILL")
        # gravel
        d.hatch([(-hw, G["y_bot"]), (hw, G["y_bot"]), (hw, G["y_gt"]), (-hw, G["y_gt"])], "fill", name="GRAVEL")
        d.add_component(Component("Gravel bed", -hw, hw, G["y_bot"], G["y_gt"], "gravel", "GRAVEL", "-", "section"), occupy=False)
        d.polyline([(-hw, 0), (-hw, G["y_bot"]), (hw, G["y_bot"]), (hw, 0)], "OUTLINE")
        if self.geotextile:
            d.line((-hw, G["y_gt"]), (hw, G["y_gt"]), "DPM", "DASHED")
        # pipe (circle) with clear bore
        cy = G["y_inv"] + self.pipe_dia / 2
        d.circle((0, cy), self.pipe_dia / 2, "PIPE")
        d.circle((0, cy), self.pipe_dia / 2 - 5, "PIPE")
        d.add_component(Component("Perforated pipe", -self.pipe_dia / 2, self.pipe_dia / 2, G["y_inv"], G["y_crown"], "PVC", "-", "-", "section"), occupy=False)
        xd = hw + ew + 6 * d.th
        d.dim_v(G["y_bot"], 0, xd, hw + ew)
        d.dim_v(G["y_gt"], 0, xd + 6 * d.th, hw + ew)
        d.dim_h(-hw, hw, 5 * d.th, 0)
        d.dim_v(G["y_bot"], G["y_inv"], -hw - ew - 6 * d.th, -hw - ew)
        d.leader((hw * 0.5, (G["y_gt"] + 0) / 2), [f"{G['cover']:.0f} SOIL BACKFILL"], "right")
        d.leader((hw * 0.6, (G["y_gt"] + G["y_crown"]) / 2 + 10), [f"{self.gravel_above:.0f} GRAVEL OVER PIPE"], "right")
        d.leader((hw * 0.5, (G["y_bot"] + G["y_inv"]) / 2), [f"{self.gravel_below:.0f} GRAVEL BELOW PIPE"], "right")
        d.leader((self.pipe_dia / 2 * 0.7, cy + self.pipe_dia / 2 * 0.7), [f"{self.pipe_dia:.0f}mm Ø {self.pipe_material}"], "right")
        if self.geotextile:
            d.leader((-hw * 0.6, G["y_gt"]), ["GEOTEXTILE / BUILDING PAPER"], "left")
        d.title_block(0, 14 * d.th, "TRENCH SECTION", f"SCALE 1:{self.scale:.0f}")
        # plan strip (compressed with break) - length shown by dimension only
        cy_p = G["y_bot"] - 24 * d.th
        L = min(self.length, 7 * self.trench_w)
        d.polyline([(-L / 2, cy_p - hw), (L / 2, cy_p - hw)], "OUTLINE")
        d.polyline([(-L / 2, cy_p + hw), (L / 2, cy_p + hw)], "OUTLINE")
        d.horizontal_break(-L / 2, L / 2, cy_p + hw, 0.0 + 0.15 * self.trench_w, "Trench plan edge") if False else None
        for yy in (cy_p - self.pipe_dia / 2, cy_p + self.pipe_dia / 2):
            d.line((-L / 2, yy), (L / 2, yy), "PIPE")
        d.line((-L / 2, cy_p), (L / 2, cy_p), "CENTRELINE", "CENTER")
        d.vertical_break(-L / 2, cy_p - hw, cy_p + hw, 0.15 * self.trench_w, "Trench plan end L")
        d.vertical_break(L / 2, cy_p - hw, cy_p + hw, 0.15 * self.trench_w, "Trench plan end R")
        d.add_component(Component("Plan: trench", -L / 2, L / 2, cy_p - hw, cy_p + hw, "gravel", "-", "both ends", "plan"))
        d.dim_h(-L / 2, L / 2, cy_p - hw - 5 * d.th, cy_p - hw, text=f"{self.length:.0f} (1 in {self.fall_ratio:.0f} FALL = {self.length/self.fall_ratio:.0f})") if False else None
        d.text(f"TOTAL LENGTH {self.length:.0f}   FALL 1 IN {self.fall_ratio:.0f} ({self.length / self.fall_ratio:.0f} OVER LENGTH)", (0, cy_p - hw - 4 * d.th), layer="DIM", align="center")
        d.title_block(0, cy_p - hw - 12 * d.th, "PLAN", f"SCALE 1:{self.scale:.0f} (LENGTH COMPRESSED)")
        ext = (-L / 2 - 14 * d.th, cy_p - hw - 18 * d.th, max(xd + 12 * d.th, L / 2 + 6 * d.th), 14 * d.th)
        d.finish(ext)
        self.extent = ext
        return d


# ======================================================== floating drum digester
@dataclass
class FloatingDrumDigester:
    name: str = "FLOATING DRUM BIODIGESTER"
    scale: float = 25.0
    dia: float = 2000.0                 # well internal diameter
    depth: float = 3000.0               # GL to floor (inside)
    wall_t: float = 230.0
    floor_t: float = 150.0
    base_gravel: float = 100.0
    curtain_t: float = 100.0            # central partition (curtain) wall
    curtain_top_below_slurry: float = 200.0
    guide_dia: float = 100.0
    drum_clear: float = 75.0            # radial clearance drum / wall (input)
    drum_h: float = 1200.0
    drum_dip: float = 300.0             # drum bottom below slurry level
    drum_t: float = 3.0                 # steel sheet (shown as a heavy line)
    slurry_below_gl: float = 300.0
    floor_to_curtain_gap: float = 0.0   # curtain rises from floor
    inlet_dia: float = 150.0
    inlet_above_floor: float = 600.0
    gas_pipe_dia: float = 25.0
    gas_pipe_h: float = 600.0
    assumptions: List[str] = field(default_factory=list)

    def g(self):
        r_i = self.dia / 2
        G = dict(r_i=r_i, r_o=r_i + self.wall_t)
        G["y_f"] = -self.depth
        G["y_fb"] = G["y_f"] - self.floor_t
        G["y_gb"] = G["y_fb"] - self.base_gravel
        G["y_sl"] = -self.slurry_below_gl
        G["y_db"] = G["y_sl"] - self.drum_dip
        G["y_dt"] = G["y_db"] + self.drum_h
        G["r_d"] = r_i - self.drum_clear
        G["y_ct"] = G["y_sl"] - self.curtain_top_below_slurry
        return G

    def validate(self) -> Issues:
        I = Issues()
        for nm in ("dia", "depth", "wall_t", "floor_t", "drum_h", "drum_dip", "curtain_t", "guide_dia"):
            if getattr(self, nm) <= 0:
                I.err("DIM-NONPOS", f"{nm} must be > 0")
        if I.errors:
            return I
        G = self.g()
        if self.drum_clear < 50:
            I.err("DRUM-CLEARANCE", f"radial clearance {self.drum_clear:.0f} < 50 (DEFAULT UNVERIFIED): drum may bind")
        if G["r_d"] <= self.guide_dia:
            I.err("DRUM-SIZE", "drum smaller than the guide pipe zone")
        if self.drum_dip < 100:
            I.err("DRUM-DIP", "drum dip below slurry < 100: no water seal (DEFAULT)")
        if G["y_db"] <= G["y_f"] + 300:
            I.err("DRUM-LEVEL", "drum bottom within 300 of the floor at its lowest position (DEFAULT)")
        if G["y_dt"] <= G["y_sl"]:
            I.err("DRUM-TOP", "drum top below slurry level")
        if G["y_ct"] <= G["y_f"] + 300:
            I.err("CURTAIN", "curtain wall too short")
        if G["y_f"] + self.inlet_above_floor + self.inlet_dia >= G["y_sl"]:
            I.err("INLET-LEVEL", "inlet crown above slurry level")
        if self.drum_dip + 0 > self.drum_h:
            I.err("DRUM-H", "drum dip exceeds drum height")
        V = math.pi * G["r_i"] ** 2 * (G["y_sl"] - G["y_f"]) / 1e9
        Vg = math.pi * G["r_d"] ** 2 * (G["y_dt"] - G["y_sl"] + self.drum_dip) / 1e9
        I.info("VOLUME", f"liquid {V:.2f} m3 (curtain volume not deducted); gas holder (drum internal) {Vg:.2f} m3")
        I.unv("DRUM-DESIGN", "drum gas pressure / guide frame design and sheet thickness not checked")
        for a in self.assumptions:
            I.info("ASSUMPTION", a)
        return I

    def build(self, check=True) -> Drafter:
        I = self.validate()
        if check:
            I.raise_if_errors()
        d = Drafter(self.name, self.scale)
        d.issues.extend(I)
        G = self.g()
        r_i, r_o, r_d = G["r_i"], G["r_o"], G["r_d"]
        ew = 10 * d.th
        # earth
        for sgn in (-1, 1):
            xa = sgn * r_o
            xs = sorted((xa, xa + sgn * ew))
            d.hatch([(xs[0], G["y_gb"]), (xs[1], G["y_gb"]), (xs[1], 0), (xs[0], 0)], "earth", name="EARTH")
            d.vertical_break(xa + sgn * ew, G["y_gb"], 0, 0.5 * d.th, "Earth")
            d.ground_line(*sorted((xa + sgn * ew, xa)), 0)
        # gravel + floor + walls (walls reach GL)
        d.hatch([(-r_o, G["y_gb"]), (r_o, G["y_gb"]), (r_o, G["y_fb"]), (-r_o, G["y_fb"])], "fill", name="GRAVEL")
        d.hatch([(-r_o, G["y_fb"]), (r_o, G["y_fb"]), (r_o, G["y_f"]), (-r_o, G["y_f"])], "rc", name="FLOOR")
        for sgn in (-1, 1):
            x0, x1 = sorted((sgn * r_i, sgn * r_o))
            holes = []
            if sgn == -1:
                holes = [(G["y_f"] + self.inlet_above_floor, G["y_f"] + self.inlet_above_floor + self.inlet_dia)]
            for (a, b) in _subtract(G["y_f"], 0.0, holes):
                d.hatch([(x0, a), (x1, a), (x1, b), (x0, b)], "masonry", name="WALL")
            d.line((sgn * r_i, G["y_f"]), (sgn * r_i, 0))
            d.line((sgn * r_o, G["y_fb"]), (sgn * r_o, 0))
            d.line((sgn * r_i, 0), (sgn * r_o, 0))
        d.add_component(Component("Well wall (masonry)", -r_o, r_o, G["y_f"], 0, "masonry", "ANSI31x2", "-", "section"), occupy=False)
        d.add_component(Component("Floor slab", -r_o, r_o, G["y_fb"], G["y_f"], "concrete", "ANSI31", "-", "section"), occupy=False)
        d.add_component(Component("Gravel base", -r_o, r_o, G["y_gb"], G["y_fb"], "gravel", "GRAVEL", "-", "section"), occupy=False)
        d.line((-r_o, G["y_fb"]), (r_o, G["y_fb"]))
        d.line((-r_o, G["y_gb"]), (r_o, G["y_gb"]))
        d.line((-r_i, G["y_f"]), (r_i, G["y_f"]))
        # curtain wall (centre)
        ct = self.curtain_t / 2
        d.hatch([(-ct, G["y_f"]), (ct, G["y_f"]), (ct, G["y_ct"]), (-ct, G["y_ct"])], "masonry", name="CURTAIN")
        d.polyline([(-ct, G["y_f"]), (-ct, G["y_ct"]), (ct, G["y_ct"]), (ct, G["y_f"])], "OUTLINE")
        d.add_component(Component("Curtain wall", -ct, ct, G["y_f"], G["y_ct"], "masonry", "ANSI31x2", "top open", "section"), occupy=False)
        # slurry
        d.line((-r_i, G["y_sl"]), (-ct * 0 - ct, G["y_sl"]), "WATERLINE", "DASHED")
        d.line((ct, G["y_sl"]), (r_i, G["y_sl"]), "WATERLINE", "DASHED")
        # guide pipe (through curtain axis, above the curtain)
        gd = self.guide_dia / 2
        y_gtop = G["y_dt"] + 300
        d.polyline([(-gd, G["y_ct"]), (-gd, y_gtop)], "PIPE")
        d.polyline([(gd, G["y_ct"]), (gd, y_gtop)], "PIPE")
        d.line((-gd, y_gtop), (gd, y_gtop), "PIPE")
        # drum (steel): heavy outline, lid with central guide sleeve
        w = max(self.drum_t, 0.35 * d.scale)
        lid = [(-r_d, G["y_db"]), (-r_d, G["y_dt"]), (r_d, G["y_dt"]), (r_d, G["y_db"])]
        d.add_component(Component("Steel drum", -r_d, r_d, G["y_db"], G["y_dt"], "steel", "heavy line", "-", "section"), occupy=False)

        def f():
            pl = d.msp.add_lwpolyline(lid, dxfattribs={"layer": "OUTLINE"})
            pl.dxf.const_width = w
        d.defer(1, f)
        d.line((-r_d, G["y_dt"]), (-gd - 40, G["y_dt"]))
        # gas pipe from drum top
        gp = self.gas_pipe_dia / 2
        xg = r_d * 0.6
        for s in (-gp, gp):
            d.line((xg + s, G["y_dt"]), (xg + s, G["y_dt"] + self.gas_pipe_h), "PIPE")
        # inlet (left) pipe through wall, outlet overflow (right) at slurry level
        yi = G["y_f"] + self.inlet_above_floor
        xe = -(r_o + 8 * d.th)
        for y in (yi, yi + self.inlet_dia):
            d.line((xe, y), (-r_i, y), "PIPE")
        d.vertical_break(xe, yi, yi + self.inlet_dia, 0.25 * self.inlet_dia, "Inlet pipe")
        xo = r_o + 8 * d.th
        for y in (G["y_sl"] - 100, G["y_sl"]):
            d.line((r_i, y), (xo, y), "PIPE")
        d.vertical_break(xo, G["y_sl"] - 100, G["y_sl"], 25, "Outlet pipe")
        d.line((0, G["y_gb"] - 3 * d.th), (0, y_gtop + 4 * d.th), "CENTRELINE", "CENTER")
        # dims
        xd = r_o + ew + 6 * d.th
        d.dim_v(G["y_f"], 0, xd, r_o + ew)
        d.dim_v(G["y_gb"], 0, xd + 6 * d.th, r_o + ew)
        d.dim_h(-r_i, r_i, G["y_gb"] - 5 * d.th, G["y_gb"])
        d.dim_h(-r_d, r_d, y_gtop + 5 * d.th, G["y_dt"])
        d.level_group(-r_i + 0.5 * d.th, [(G["y_sl"], f"SLURRY LEVEL {G['y_sl']:+.0f}"), (G["y_db"], f"DRUM BOTTOM {G['y_db']:+.0f}"),
                                          (G["y_f"], f"FLOOR {G['y_f']:+.0f}")], "right", length=2 * d.th)
        d.leader((r_o - self.wall_t / 2, G["y_f"] / 2), [f"{self.wall_t:.0f}mm MASONRY WALL"], "right")
        d.leader((r_d, (G["y_db"] + G["y_dt"]) / 2), [f"STEEL GAS DRUM {self.drum_t:.0f}mm SHEET", "(HEAVY LINE, NOT TO SCALE)"], "right")
        d.leader((0, (G["y_f"] + G["y_ct"]) / 2), [f"{self.curtain_t:.0f}mm CURTAIN WALL"], "left")
        d.leader((gd, y_gtop - 100), [f"{self.guide_dia:.0f}mm Ø GUIDE PIPE"], "left")
        d.leader((xg, G["y_dt"] + self.gas_pipe_h * 0.6), [f"{self.gas_pipe_dia:.0f}mm Ø GAS OUTLET"], "right")
        d.leader((xe + 4 * d.th, yi + self.inlet_dia), [f"{self.inlet_dia:.0f}mm Ø INLET"], "left")
        d.leader((xo - 4 * d.th, G["y_sl"]), ["OVERFLOW OUTLET"], "right")
        d.leader((r_i * 0.5, (G["y_fb"] + G["y_f"]) / 2), [f"{self.floor_t:.0f}mm CONCRETE FLOOR"], "right")
        d.title_block(0, y_gtop + 16 * d.th, "SECTION A-A", f"SCALE 1:{self.scale:.0f}")
        # plan
        cy = G["y_gb"] - 30 * d.th - r_o
        for r, lay, lt in ((r_o, "OUTLINE", None), (r_i, "OUTLINE", None), (r_d, "HIDDEN", "DASHED"), (gd, "PIPE", None)):
            d.circle((0, cy), r, lay, linetype=lt)
        d.add_component(Component("Plan: well", -r_o, r_o, cy - r_o, cy + r_o, "-", "-", "-", "plan"))
        d.line((-ct * 0 - r_i, cy), (r_i, cy), "HIDDEN", "DASHED") if False else None
        d.polyline([(-ct, cy - r_i), (ct, cy - r_i), (ct, cy + r_i), (-ct, cy + r_i)], "HIDDEN", True, "DASHED")
        d.line((-r_o - 3 * d.th, cy), (r_o + 3 * d.th, cy), "CENTRELINE", "CENTER")
        d.line((0, cy - r_o - 3 * d.th), (0, cy + r_o + 3 * d.th), "CENTRELINE", "CENTER")
        d.dim_h(-r_o, r_o, cy - r_o - 6 * d.th, cy - r_o)
        d.title_block(0, cy - r_o - 16 * d.th, "PLAN", f"SCALE 1:{self.scale:.0f}")
        ext = (-r_o - ew - 16 * d.th, cy - r_o - 22 * d.th, r_o + ew + 20 * d.th, y_gtop + 24 * d.th)
        d.finish(ext)
        self.extent = ext
        return d


# ============================================================ tubular bag digester
@dataclass
class TubularBagDigester:
    name: str = "TUBULAR BAG BIODIGESTER"
    scale: float = 20.0
    bag_dia: float = 1600.0             # inflated flat-width diameter (input)
    bag_len: float = 6000.0
    trench_depth: float = 1400.0        # below GL
    trench_bottom_w: float = 1800.0
    side_slope: float = 0.25            # horizontal run per unit depth (input)
    liquid_fraction: float = 0.75       # fraction of bag volume used for liquid (input)
    sand_bed: float = 50.0
    water_table_depth: Optional[float] = None
    assumptions: List[str] = field(default_factory=list)

    def validate(self) -> Issues:
        I = Issues()
        for nm in ("bag_dia", "bag_len", "trench_depth", "trench_bottom_w"):
            if getattr(self, nm) <= 0:
                I.err("DIM-NONPOS", f"{nm} must be > 0")
        if I.errors:
            return I
        if not 0.3 <= self.liquid_fraction <= 0.9:
            I.err("LIQUID-FRACTION", "liquid fraction outside 0.3-0.9 (DEFAULT UNVERIFIED sanity range)")
        if self.trench_bottom_w < 0.6 * self.bag_dia:
            I.err("TRENCH-W", "trench bottom narrower than 0.6 x bag dia")
        y_c = -self.trench_depth + self.sand_bed + self.bag_dia / 2
        half_at_centre = self.trench_bottom_w / 2 + self.side_slope * (y_c + self.trench_depth)
        if 2 * half_at_centre < self.bag_dia + 100:
            I.err("BAG-FIT", f"trench width {2*half_at_centre:.0f} at bag centre < bag dia + 100 clearance ({self.bag_dia + 100:.0f})")
        if self.trench_depth < 0.6 * self.bag_dia:
            I.warn("TRENCH-DEPTH", "trench shallower than 0.6 x bag dia: bag will sit proud of ground (DEFAULT UNVERIFIED)")
        if self.water_table_depth is not None and self.water_table_depth < self.trench_depth + 500:
            I.err("WATER-TABLE", "trench base within 500 of water table (DEFAULT UNVERIFIED)")
        V = math.pi * (self.bag_dia / 2) ** 2 * self.bag_len / 1e9
        I.info("VOLUME", f"bag volume {V:.2f} m3 (cylinder), liquid {V * self.liquid_fraction:.2f} m3, gas {V * (1 - self.liquid_fraction):.2f} m3")
        I.unv("BAG", "bag material, pressure rating and anchorage are not checked")
        for a in self.assumptions:
            I.info("ASSUMPTION", a)
        return I

    def build(self, check=True) -> Drafter:
        I = self.validate()
        if check:
            I.raise_if_errors()
        d = Drafter(self.name, self.scale)
        d.issues.extend(I)
        h = self.trench_depth
        wb = self.trench_bottom_w / 2
        wt = wb + self.side_slope * h
        ew = 10 * d.th
        r = self.bag_dia / 2
        cy = -h + self.sand_bed + r
        for sgn in (-1, 1):
            d.hatch([(sgn * wb, -h - 4 * d.th), (sgn * wt, 0), (sgn * (wt + ew), 0), (sgn * (wt + ew), -h - 4 * d.th)] if sgn > 0 else
                    [(-wb, -h - 4 * d.th), (-(wt + ew), -h - 4 * d.th), (-(wt + ew), 0), (-wt, 0)], "earth", name="EARTH")
            d.vertical_break(sgn * (wt + ew), -h - 4 * d.th, 0, 0.5 * d.th, "Earth")
            d.ground_line(*sorted((sgn * (wt + ew), sgn * wt)), 0)
        d.hatch([(-wb - 0, -h - 4 * d.th), (wb, -h - 4 * d.th), (wb, -h), (-wb, -h)], "earth", name="BELOW")
        d.polyline([(-wt, 0), (-wb, -h), (wb, -h), (wt, 0)], "OUTLINE")
        d.add_component(Component("Trench", -wt, wt, -h, 0, "earth", "ANSI31", "-", "section"), occupy=False)
        d.hatch([(-wb, -h), (wb, -h), (wb, -h + self.sand_bed), (-wb, -h + self.sand_bed)], "sand", name="SAND")
        d.circle((0, cy), r, "OUTLINE")
        # slurry level inside the bag (circular segment)
        V_l = self.liquid_fraction
        # solve segment height for area fraction
        lo, hi = 0.0, 2 * r
        for _ in range(60):
            mid = (lo + hi) / 2
            a = r * r * math.acos((r - mid) / r) - (r - mid) * math.sqrt(max(2 * r * mid - mid * mid, 0.0))
            if a / (math.pi * r * r) < V_l:
                lo = mid
            else:
                hi = mid
        hl = (lo + hi) / 2
        y_l = cy - r + hl
        half = math.sqrt(max(r * r - (y_l - cy) ** 2, 0.0))
        d.line((-half, y_l), (half, y_l), "WATERLINE", "DASHED")
        d.add_component(Component("Bag", -r, r, cy - r, cy + r, "polyethylene / PVC", "-", "-", "section"), occupy=False)
        d.line((0, -h - 3 * d.th), (0, cy + r + 4 * d.th), "CENTRELINE", "CENTER")
        xd = wt + ew + 6 * d.th
        d.dim_v(-h, 0, xd, wt + ew)
        d.dim_h(-wb, wb, -h - 9 * d.th, -h)
        d.dim_h(-wt, wt, max(5 * d.th, cy + r + 12 * d.th), 0)
        d.dim_h(-r, r, cy + r + 5 * d.th, cy + r)
        d.leader((r * 0.7, cy + r * 0.7), [f"BAG {self.bag_dia:.0f} DIA", f"{self.bag_len:.0f} LONG"], "right")
        d.leader((r * 0.5, (y_l + (cy - r)) / 2), [f"SLURRY ({100 * V_l:.0f}% OF VOLUME)"], "right")
        d.leader((r * 0.5, (y_l + cy + r) / 2), ["BIOGAS"], "right")
        d.leader((wb * 0.5, -h + self.sand_bed / 2), [f"{self.sand_bed:.0f} SAND BED"], "right")
        d.title_block(0, max(20 * d.th, cy + r + 22 * d.th), "TRANSVERSE SECTION", f"SCALE 1:{self.scale:.0f}")
        ext = (-wt - ew - 12 * d.th, -h - 16 * d.th, xd + 16 * d.th, cy + r + 34 * d.th)
        d.finish(ext)
        self.extent = ext
        return d
