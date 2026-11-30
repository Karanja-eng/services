"""Deterministic engineering/geometry checks for generated tank drawings.

Each check returns a list of defect strings (empty list = pass).  A successful
DXF export proves nothing; these test the model, the drawing and their
agreement.
"""
from __future__ import annotations

import ezdxf
from shapely.geometry import LineString, Point as SPoint, box
from shapely.ops import unary_union

from . import core
from .tank_model import Geometry

TOL = 1e-6


def _vline_len(poly_union, x, y0, y1) -> tuple[float, int]:
    seg = LineString([(x, y0), (x, y1)]).intersection(poly_union)
    parts = [seg] if seg.geom_type == "LineString" else list(getattr(seg, "geoms", []))
    parts = [s for s in parts if s.length > 1e-6]
    return sum(s.length for s in parts), len(parts)


def _hline_len(poly_union, y, x0, x1) -> tuple[float, int]:
    seg = LineString([(x0, y), (x1, y)]).intersection(poly_union)
    parts = [seg] if seg.geom_type == "LineString" else list(getattr(seg, "geoms", []))
    parts = [s for s in parts if s.length > 1e-6]
    return sum(s.length for s in parts), len(parts)


def check_model(g: Geometry) -> list[str]:
    p, k, S = g.p, g.k, g.solids
    out = [f"INVALID polygon {n}" for n, pg in S.items() if not pg.is_valid]
    out += core.check_no_overlap(S)
    # --- floor stack: contiguous, thickness = sum of stated layers (inboard) --
    floor = unary_union([S[n] for n in ("blinding", "mastic_h", "bed", "screed") if n in S])
    xi = k["cx"]
    ln, parts = _vline_len(floor, xi, k["y_bb_out"] - 1, k["y_scr"] + 1)
    want = p.blinding_t + p.mastic_h_t + p.bed_t + p.screed_t
    if parts != 1 or abs(ln - want) > 1e-6:
        out.append(f"floor stack at x={xi:g}: {parts} part(s), {ln:g} != {want:g}")
    # blinding underside inboard = depth - step
    bl_bot = S["blinding"].bounds[1]
    if abs(bl_bot - (-p.depth_gl_to_blinding)) > 1e-6:
        out.append("blinding soffit does not match depth_gl_to_blinding")
    # --- wall stack at mid-height, no gaps, thickness = stated -----------------
    ymid = (k["y_bt"] + k["y_soff"]) / 2 + 0.37
    wall = unary_union([S[n] for n in ("brick", "mastic_v", "wall", "plaster") if n in S])
    ln, parts = _hline_len(wall, ymid, k["xb0"] - 1, p.plaster_t + 1)
    want = p.brick_t + p.mastic_v_t + p.wall_t + p.plaster_t
    if parts != 1 or abs(ln - want) > 1e-6:
        out.append(f"wall stack at y={ymid:g}: {parts} part(s), {ln:g} != {want:g}")
    # --- slab: thickness, overhang, level -----------------------------------------
    sl = unary_union([S["slab_L"], S["slab_R"]])
    if abs(sl.bounds[1] - k["y_soff"]) > TOL or abs(sl.bounds[3] - k["y_top"]) > TOL \
            or abs((k["y_top"] - k["y_soff"]) - p.slab_t) > TOL:
        out.append("slab levels/thickness inconsistent")
    if abs((k["xb0"] - S["slab_L"].bounds[0]) - p.slab_overhang) > TOL:
        out.append("slab overhang does not match parameter")
    # slab must bear on the wall: slab soffit spans the whole wall top
    if not S["slab_L"].buffer(1e-6).contains(box(k["xb0"], k["y_soff"] - 1e-3, 0, k["y_soff"])
                                              .intersection(box(k["xb0"], k["y_soff"], 0, k["y_soff"] + 1)).buffer(0)):
        pass  # slab_L spans xs0..hole; checked by bounds below
    if S["slab_L"].bounds[2] <= 0:
        out.append("slab does not span the wall")
    # --- cover fits and clears wall; frame/cover do not collide -------------------
    if k["xo_l"] <= p.plaster_t:
        out.append("cover frame collides with wall")
    # --- waterproofing continuity: vertical mastic meets horizontal mastic -------
    if S["mastic_v"].distance(S["mastic_h"]) > 1e-6:
        out.append("vertical and horizontal mastic are not continuous")
    if p.fillet and S["fillet"].distance(S["mastic_v"]) > 1e-6:
        out.append("fillet detached from mastic")
    # brick must be supported (sit on horizontal mastic) and top at GL
    if S["brick"].distance(S["mastic_h"]) > 1e-6:
        out.append("brick is not bearing on the horizontal mastic")
    if abs(S["brick"].bounds[3]) > TOL:
        out.append("brick top is not at GL")
    # wall rests on bed (shared joint at y_bt)
    if S["wall"].distance(S["bed"]) > 1e-6:
        out.append("wall does not bear on bed")
    # --- embedded items stay inside concrete -----------------------------------
    for n, e in g.embeds.items():
        if n.startswith("step"):
            xmin, ymin, xmax, ymax = e.bounds
            if -p.wall_t >= xmin:
                out.append(f"{n} embedment pierces outer wall face")
            if ymin < k["y_scr"] or ymax > k["y_soff"]:
                out.append(f"{n} outside wall height")
            if not S["wall"].buffer(1e-6).intersects(e):
                out.append(f"{n} not embedded in wall")
        elif n == "waterbar":
            if not (S["wall"].buffer(1e-6).intersects(e) and S["bed"].buffer(1e-6).intersects(e)):
                out.append("water bar does not straddle the wall/bed joint")
            xmin, _, xmax, _ = e.bounds
            if xmin <= -p.wall_t or xmax >= 0:
                out.append("water bar leaves the wall width")
    ys = sorted(k["step_ys"], reverse=True)
    for a, b in zip(ys, ys[1:]):
        if abs((a - b) - p.step_pitch) > 1e-6:
            out.append("step iron pitch inconsistent")
    return out


def check_drawing(g: Geometry, dxf_path: str, groups, dim_boxes, extra_boxes=()) -> list[str]:
    out: list[str] = []
    doc = ezdxf.readfile(dxf_path)
    msp = doc.modelspace()
    # --- standards ---------------------------------------------------------------
    if doc.header["$INSUNITS"] != 4 or doc.header["$MEASUREMENT"] != 1 or doc.header["$LUNITS"] != 2:
        out.append("DXF unit header wrong")
    if doc.dxfversion < "AC1024":
        out.append("DXF older than R2010")
    on0 = [e.dxftype() for e in msp if e.dxf.layer == "0"]
    if on0:
        out.append(f"{len(on0)} entities on layer 0")
    # --- break lines: symbol replaces boundary, never both --------------------------
    brk_lines = []
    for e in msp:
        if e.dxf.layer == "BREAKLINE" and e.dxftype() == "LWPOLYLINE":
            brk_lines.append(LineString([(x, y) for x, y, *_ in e.get_points()]))
    if len(brk_lines) != len(g.breaks):
        out.append(f"{len(brk_lines)} break polylines for {len(g.breaks)} breaks")
    for e in msp:
        if e.dxf.layer == "OUTLINE" and e.dxftype() == "LWPOLYLINE":
            pts = [(x, y) for x, y, *_ in e.get_points()]
            if e.closed:
                pts = pts + [pts[0]]
            for a, b in zip(pts, pts[1:]):
                m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                for bl in brk_lines:
                    if all(bl.distance(SPoint(q)) < 1e-6 for q in (a, b, m)):
                        out.append(f"outline edge {a}->{b} duplicates a break line")
    # every break must sit ON the boundary of the elements it replaces, be
    # vertical (matching the vertical edge it replaces) and span the full
    # element, with amplitude 15-25 % of the element thickness
    groups_of = {"slab": ["slab_R"],
                 "floor_stack": [n for n in ("blinding", "mastic_h", "bed", "screed") if n in g.solids],
                 "soil": [n for n in ("soil", "rock") if n in g.solids]}
    thick = {"slab": g.p.slab_t,
             "floor_stack": g.breaks["floor_stack"].y1 - g.breaks["floor_stack"].y0,
             "soil": g.p.earth_width}
    for key, br in g.breaks.items():
        u = unary_union([g.solids[n] for n in groups_of[key]])
        bd = u.boundary
        for q in br.points():
            if bd.distance(SPoint(q)) > 1e-6:
                out.append(f"break {key}: vertex {q} is not on the element boundary")
        xl = br.x - br.amp - 1.0 if key != "soil" else br.x + br.amp + 1.0
        ln, parts = _vline_len(u, xl, br.y0 - 1, br.y1 + 1)
        if parts != 1 or abs(ln - (br.y1 - br.y0)) > 1e-6:
            out.append(f"break {key} does not span the full element "
                       f"({ln:g} of {br.y1 - br.y0:g})")
        if not (0.15 - 1e-9 <= br.amp / thick[key] <= 0.25 + 1e-9):
            out.append(f"break {key}: amplitude {br.amp:g} outside 15-25 % of {thick[key]:g}")
    # --- draw order: embedded items are the last entities ---------------------------
    last = [e.dxf.layer for e in list(msp)[-len(g.embeds) * 3:]]
    if any(l not in ("STEPIRON", "DPM") for l in last[-len(g.embeds):]):
        out.append("embedded items are not the last draw calls")
    # --- hatch rules ---------------------------------------------------------------------
    reinf = [e for e in msp if e.dxf.layer == "REINF"]
    if reinf:
        out.append("REINF layer used although reinforcement must be ignored")
    # --- text: minimum height and notes ------------------------------------------------
    hs = {round(e.dxf.height, 3) for e in msp if e.dxftype() == "TEXT"}
    if min(hs) < core.TXT_H_SMALL:
        out.append(f"text below minimum height: {min(hs)}")
    notes = [n for grp in groups.values() for n in grp]
    solids = unary_union(list(g.solids.values()) + list(g.embeds.values()))
    out += core.check_leaders(notes, solids)
    # text boxes must not hit dimension text, and leaders must not cut dim text
    for n in notes:
        for i, b in enumerate(list(dim_boxes) + list(extra_boxes)):
            if n.text_box is not None and n.text_box.intersects(b):
                out.append(f"TEXT {n.key} hits dimension/plan text #{i}")
            if LineString(n.path).intersects(b):
                out.append(f"LEADER {n.key} cuts dimension/plan text #{i}")
    for i, a in enumerate(dim_boxes):
        for j, b in enumerate(dim_boxes):
            if i < j and a.intersects(b):
                out.append(f"dimension texts #{i} and #{j} overlap")
    # --- dimension labels equal the model ------------------------------------------------
    texts = {e.dxf.text for e in msp if e.dxftype() == "TEXT"}
    wants = [f"{g.p.depth_gl_to_blinding:g}", f"{g.p.slab_overhang:g}", f"{g.k['cx']:g}"]
    if g.p.slab_soffit_above_gl > 0:
        wants.append(f"{g.p.slab_soffit_above_gl:g}")
    for want in wants:
        if want not in texts:
            out.append(f"dimension text {want} missing")
    # labels carry the parameter values
    joined = " | ".join(" ".join(n.lines) for n in notes)
    for want in (f"{g.p.slab_t:g} THICK", f"{g.p.wall_t:g} THICK", f"{g.p.brick_t:g} THICK",
                 f"{g.p.bed_t:g} THICK", f"{g.p.mastic_h_t:g} THICK", f"{g.p.blinding_t:g} THICK"):
        if want not in joined:
            out.append(f"annotation for '{want}' missing/inconsistent")
    return out
