"""
Vertical section cutter for the canonical BIM model.

Pure Python (no shapely / numpy) so it runs anywhere the API runs.

COORDINATES
  Model:   x, y (plan), z (up), all millimetres.
  Plane:   axis='x' -> plane x = offset_mm ; axis='y' -> plane y = offset_mm.
  View:    `direction` (+1 / -1) is the side of the plane the viewer looks
           towards (+1 = increasing x/y). Entities on the other side are dropped.
  Drawing: (u, v) = (horizontal, vertical), v = model z.
           Viewer looks along `direction`, z up, so
             axis='x' : u = -direction * y
             axis='y' : u = +direction * x
           (i.e. right-hand screen axis; no mirrored drawings.)

CANONICAL ENTITY SHAPE EXPECTED (all keys in mm)
  common : id, type ('wall'|'column'|'beam'|'slab'), storey?, material?
  plan   : footprint_mm [[x,y],...]            (any type, preferred)
           or wall  -> start_mm, end_mm, thickness_mm
           or beam  -> start_mm, end_mm, width_mm
           or column-> center_mm, width_mm, depth_mm?, rotation_deg?
  height : z_bottom_mm + z_top_mm
           or z_top_mm + depth_mm (beam) / thickness_mm (slab)
           or z_bottom_mm + height_mm (wall/column)
  wall   : wall_type (contains 'insulated' -> insulation hatch)
  beam   : rebar {bottom_count, top_count, dia_mm, cover_mm}  (optional)

Entities that do not match are NOT silently dropped: they are listed in
`skipped` with a reason in the result.

Boundary rule: an entity whose face lies exactly on the plane counts as cut
if its body lies on the viewing side, otherwise as behind (half-open rule,
so nothing is ever both cut and behind).
"""
from __future__ import annotations

import math
from typing import Any, Optional

Pt = tuple[float, float]

EPS = 1e-6

LW_CUT = 50      # 0.50 mm  - BS 8888 heavy line for cut elements
LW_BEYOND = 18   # 0.18 mm  - thin line for elements seen beyond the cut
LW_HATCH = 13    # 0.13 mm
LW_REBAR = 25

COLOR_CUT = 7
COLOR_BEYOND = 8
COLOR_COLUMN_FILL = 1          # spec: columns solid fill, colour 1
CONCRETE_HATCH = "ANSI31"      # spec: concrete slab hatch
INSULATION_HATCH = "ANSI37"    # DXF has no built-in "insulation"; ANSI37 (cross-hatch) is the closest stock pattern
HATCH_SCALE = 30.0             # model units are mm; 30 -> ~95 mm line spacing, legible at 1:50

SUPPORTED_TYPES = ("wall", "column", "beam", "slab")


# --------------------------------------------------------------------------- #
# input normalisation
# --------------------------------------------------------------------------- #
def _num(e: dict, key: str) -> Optional[float]:
    v = e.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    return float(v)


def _pt(v: Any) -> Optional[Pt]:
    try:
        return (float(v[0]), float(v[1]))
    except (TypeError, IndexError, ValueError, KeyError):
        return None


def _oriented_rect(a: Pt, b: Pt, width: float) -> Optional[list[Pt]]:
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy)
    if length < EPS or width < EPS:
        return None
    nx, ny = -dy / length * width / 2.0, dx / length * width / 2.0
    return [(a[0] + nx, a[1] + ny), (b[0] + nx, b[1] + ny),
            (b[0] - nx, b[1] - ny), (a[0] - nx, a[1] - ny)]


def _footprint(e: dict) -> Optional[list[Pt]]:
    raw = e.get("footprint_mm")
    if raw:
        pts = [p for p in (_pt(q) for q in raw) if p is not None]
        if len(pts) >= 3:
            return pts
    t = str(e.get("type", "")).lower()
    if t in ("wall", "beam"):
        a, b = _pt(e.get("start_mm")), _pt(e.get("end_mm"))
        w = _num(e, "thickness_mm" if t == "wall" else "width_mm")
        if a and b and w:
            return _oriented_rect(a, b, w)
    if t == "column":
        c, w = _pt(e.get("center_mm")), _num(e, "width_mm")
        if c and w:
            d = _num(e, "depth_mm") or w
            rot = math.radians(_num(e, "rotation_deg") or 0.0)
            cs, sn = math.cos(rot), math.sin(rot)
            half = [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)]
            return [(c[0] + x * cs - y * sn, c[1] + x * sn + y * cs) for x, y in half]
    return None


def _z_range(e: dict) -> Optional[tuple[float, float]]:
    zb, zt = _num(e, "z_bottom_mm"), _num(e, "z_top_mm")
    if zb is not None and zt is not None:
        return (min(zb, zt), max(zb, zt))
    thick = _num(e, "depth_mm") or _num(e, "thickness_mm")
    if zt is not None and thick:
        return (zt - thick, zt)
    h = _num(e, "height_mm")
    if zb is not None and h:
        return (zb, zb + h)
    return None


# --------------------------------------------------------------------------- #
# frame: model -> (depth, along) -> drawing u
# --------------------------------------------------------------------------- #
class _Frame:
    def __init__(self, axis: str, offset: float, direction: int):
        if axis not in ("x", "y"):
            raise ValueError("cut_plane.axis must be 'x' or 'y'")
        if direction not in (1, -1):
            raise ValueError("cut_plane.direction must be 1 or -1")
        self.axis, self.offset, self.dir = axis, float(offset), direction
        self.u_sign = -direction if axis == "x" else direction

    def dp(self, pt: Pt) -> Pt:
        """(depth', along). depth' > 0 means 'beyond the plane, in view'."""
        if self.axis == "x":
            return (self.dir * (pt[0] - self.offset), pt[1])
        return (self.dir * (pt[1] - self.offset), pt[0])

    def u(self, along: float) -> float:
        return self.u_sign * along


# --------------------------------------------------------------------------- #
# geometry
# --------------------------------------------------------------------------- #
def _line_intervals(poly: list[Pt]) -> list[tuple[float, float]]:
    """Intervals of `along` where the line depth'=0 is inside the polygon (even-odd)."""
    xs: list[float] = []
    n = len(poly)
    for i in range(n):
        d1, p1 = poly[i]
        d2, p2 = poly[(i + 1) % n]
        if (d1 <= 0.0) != (d2 <= 0.0):
            t = (0.0 - d1) / (d2 - d1)
            xs.append(p1 + t * (p2 - p1))
    xs.sort()
    out: list[tuple[float, float]] = []
    for i in range(0, len(xs) - 1, 2):
        a, b = xs[i], xs[i + 1]
        if b - a <= EPS:
            continue
        if out and a - out[-1][1] <= EPS:
            out[-1] = (out[-1][0], b)
        else:
            out.append((a, b))
    return out


def _clip_beyond(poly: list[Pt]) -> list[Pt]:
    """Sutherland-Hodgman keep depth' >= 0. Only the along-extent of the result is used."""
    out: list[Pt] = []
    for i in range(len(poly)):
        cur, prev = poly[i], poly[i - 1]
        cin, pin = cur[0] >= 0.0, prev[0] >= 0.0
        if cin != pin:
            t = prev[0] / (prev[0] - cur[0])
            out.append((0.0, prev[1] + t * (cur[1] - prev[1])))
        if cin:
            out.append(cur)
    return out


def _clip_range(lo: float, hi: float, extent: Optional[tuple[float, float]]):
    if extent is None:
        return (lo, hi)
    lo, hi = max(lo, extent[0]), min(hi, extent[1])
    return (lo, hi) if hi - lo > EPS else None


def _subtract(lo: float, hi: float, holes: list[tuple[float, float]]) -> list[tuple[float, float]]:
    pieces, cur = [], lo
    for a, b in sorted(holes):
        if b <= cur:
            continue
        if a > cur:
            pieces.append((cur, min(a, hi)))
        cur = max(cur, b)
        if cur >= hi:
            break
    if cur < hi:
        pieces.append((cur, hi))
    return [(a, b) for a, b in pieces if b - a > EPS]


# --------------------------------------------------------------------------- #
# DXF entity dict builders
# --------------------------------------------------------------------------- #
def _r(v: float) -> float:
    return round(v, 3)


def _rect(u0: float, u1: float, v0: float, v1: float) -> list[Pt]:
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def _poly_ent(layer, pts, color, lw, src, closed=True) -> dict:
    return {"type": "LWPOLYLINE", "layer": layer, "color": color, "lineweight": lw,
            "closed": closed, "vertices": [[_r(x), _r(y)] for x, y in pts], "source_id": src}


def _hatch_ent(layer, pts, pattern, color, src, solid=False) -> dict:
    return {"type": "HATCH", "layer": layer, "color": color, "lineweight": LW_HATCH,
            "pattern_name": "SOLID" if solid else pattern, "solid_fill": solid,
            "pattern_scale": HATCH_SCALE, "pattern_angle": 0,
            "paths": [[[_r(x), _r(y)] for x, y in pts]], "source_id": src}


def _circle_ent(layer, c: Pt, radius, src) -> dict:
    return {"type": "CIRCLE", "layer": layer, "color": COLOR_CUT, "lineweight": LW_REBAR,
            "center": [_r(c[0]), _r(c[1])], "radius": _r(radius), "source_id": src}


def _rebar_circles(layer, u0, u1, zb, zt, rebar: dict, src) -> list[dict]:
    dia = float(rebar.get("dia_mm", 16))
    cover = float(rebar.get("cover_mm", 30))
    r = dia / 2.0
    lo_u, hi_u = u0 + cover + r, u1 - cover - r
    lo_z, hi_z = zb + cover + r, zt - cover - r
    if hi_u < lo_u - EPS or hi_z < lo_z - EPS:
        return []
    out = []
    for count, z in ((int(rebar.get("bottom_count", 0)), lo_z), (int(rebar.get("top_count", 0)), hi_z)):
        if count <= 0:
            continue
        for i in range(count):
            u = (lo_u + hi_u) / 2.0 if count == 1 else lo_u + (hi_u - lo_u) * i / (count - 1)
            out.append(_circle_ent(layer, (u, z), r, src))
    return out


def _beam_is_perpendicular(e: dict, frame: _Frame, tol_cos: float = 0.966) -> bool:
    """True if the beam runs within ~15 degrees of the plane normal (so the cut is a true cross-section)."""
    a, b = _pt(e.get("start_mm")), _pt(e.get("end_mm"))
    if not (a and b):
        return True  # footprint-only beam: cannot tell, trust the caller
    dx, dy = b[0] - a[0], b[1] - a[1]
    length = math.hypot(dx, dy)
    if length < EPS:
        return False
    return abs((dx if frame.axis == "x" else dy)) / length >= tol_cos


# --------------------------------------------------------------------------- #
# main entry
# --------------------------------------------------------------------------- #
def cut_section(entities: list[dict], cut_plane: dict, section_id: str) -> dict:
    frame = _Frame(cut_plane["axis"], cut_plane["offset_mm"], int(cut_plane.get("direction", 1)))
    raw_ext = cut_plane.get("extent_mm")
    extent: Optional[tuple[float, float]] = None
    if raw_ext is not None:
        if len(raw_ext) != 2:
            raise ValueError("cut_plane.extent_mm must have exactly 2 numbers")
        extent = (min(raw_ext), max(raw_ext))

    layer = f"SECTION_CUT_{section_id}"
    cut_out: list[dict] = []
    elev_out: list[dict] = []
    skipped: list[dict] = []
    warnings: list[str] = []

    for e in entities:
        eid = e.get("id")
        t = str(e.get("type", "")).lower()
        if t not in SUPPORTED_TYPES:
            skipped.append({"id": eid, "reason": f"unsupported type '{t}'"})
            continue
        fp = _footprint(e)
        if fp is None:
            skipped.append({"id": eid, "reason": "no usable plan footprint"})
            continue
        zr = _z_range(e)
        if zr is None or zr[1] - zr[0] <= EPS:
            skipped.append({"id": eid, "reason": "no usable z range"})
            continue
        zb, zt = zr
        poly = [frame.dp(p) for p in fp]

        # ---- cut -------------------------------------------------------- #
        cut_u: list[tuple[float, float]] = []
        for a, b in _line_intervals(poly):
            rng = _clip_range(a, b, extent)
            if rng is None:
                continue
            u0, u1 = sorted((frame.u(rng[0]), frame.u(rng[1])))
            cut_u.append((u0, u1))
            cut_out.extend(_emit_cut(e, t, frame, layer, u0, u1, zb, zt, eid, warnings))

        # ---- beyond ----------------------------------------------------- #
        clipped = _clip_beyond(poly)
        if clipped and max(p[0] for p in clipped) > EPS:
            alongs = [p[1] for p in clipped]
            rng = _clip_range(min(alongs), max(alongs), extent)
            if rng is not None:
                u0, u1 = sorted((frame.u(rng[0]), frame.u(rng[1])))
                for g0, g1 in _subtract(u0, u1, cut_u):
                    elev_out.append(_poly_ent(layer, _rect(g0, g1, zb, zt), COLOR_BEYOND, LW_BEYOND, eid))

    verts = [v for ent in cut_out + elev_out if ent["type"] == "LWPOLYLINE" for v in ent["vertices"]]
    bounds = None
    if verts:
        bounds = {"min_u": min(v[0] for v in verts), "min_v": min(v[1] for v in verts),
                  "max_u": max(v[0] for v in verts), "max_v": max(v[1] for v in verts)}
    return {"cut_entities": cut_out, "elevation_entities": elev_out, "bounds": bounds,
            "skipped": skipped, "warnings": warnings,
            "meta": {"section_id": section_id, "layer": layer,
                     "cut_count": len(cut_out), "elevation_count": len(elev_out)}}


def _emit_cut(e, t, frame, layer, u0, u1, zb, zt, eid, warnings) -> list[dict]:
    pts = _rect(u0, u1, zb, zt)
    out: list[dict] = []
    if t == "wall":
        out.append(_poly_ent(layer, pts, COLOR_CUT, LW_CUT, eid))
        if "insulated" in str(e.get("wall_type", "")).lower():
            out.append(_hatch_ent(layer, pts, INSULATION_HATCH, COLOR_CUT, eid))
    elif t == "column":
        out.append(_hatch_ent(layer, pts, "SOLID", COLOR_COLUMN_FILL, eid, solid=True))
        out.append(_poly_ent(layer, pts, COLOR_CUT, LW_CUT, eid))
    elif t == "beam":
        out.append(_poly_ent(layer, pts, COLOR_CUT, LW_CUT, eid))
        rebar = e.get("rebar")
        if isinstance(rebar, dict):
            if _beam_is_perpendicular(e, frame):
                out.extend(_rebar_circles(layer, u0, u1, zb, zt, rebar, eid))
            else:
                warnings.append(f"beam {eid}: cut is oblique to the beam axis, rebar circles omitted")
    elif t == "slab":
        out.append(_poly_ent(layer, pts, COLOR_CUT, LW_CUT, eid))
        material = str(e.get("material", "concrete")).lower()
        if "concrete" in material:
            out.append(_hatch_ent(layer, pts, CONCRETE_HATCH, COLOR_CUT, eid))
    return out
