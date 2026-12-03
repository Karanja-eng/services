"""Door / window / opening detection for ARCHITECTURAL sheets.

All geometry is in MILLIMETRES (rooms from ``classify_rooms`` already are).

Doors
-----
An ARC with radius 600-1200 mm whose centre is the hinge, plus a LINE (the open
leaf) from the hinge to one arc end point. The *other* arc end point is the
closed-leaf position, so the wall segment runs hinge -> closed point
(``wall_segment.start`` is the arc centre / hinge). ``width_mm`` = arc radius.

``swing_direction`` is the rotation of the leaf from closed to open about the
hinge: "CCW" or "CW". The door's ``host_room_id`` is the room on the swing side
(the room it opens into); ``adjacent_room_id`` is the room across the wall.

Windows / openings
------------------
Collinear LINE pairs on WINDOW (resp. OPENING) layers; the gap between the
nearest endpoints is the aperture. A third collinear segment inside the gap
blocks the pairing. For windows/openings host = nearest room (non-EXTERNAL
preferred), adjacent = nearest room on the opposite side of the wall.

Room assignment uses the distance between the wall segment and the room
boundary (default tolerance 150 mm, inclusive).
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from enum import StrEnum
from typing import Any, Sequence

from pydantic import BaseModel, ConfigDict, Field
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import nearest_points
from shapely.strtree import STRtree

from .room_classifier import NormEntity, Room, layer_matches, normalize_entities

Pt = tuple[float, float]

__all__ = [
    "Aperture",
    "ApertureDetectorConfig",
    "ApertureType",
    "LineSegment",
    "detect_apertures",
]

_EPS = 1e-6


class ApertureType(StrEnum):
    DOOR = "DOOR"
    WINDOW = "WINDOW"
    OPENING = "OPENING"


class LineSegment(BaseModel):
    start: tuple[float, float]
    end: tuple[float, float]

    @property
    def length(self) -> float:
        return math.hypot(self.end[0] - self.start[0], self.end[1] - self.start[1])

    @property
    def midpoint(self) -> tuple[float, float]:
        return ((self.start[0] + self.end[0]) / 2.0, (self.start[1] + self.end[1]) / 2.0)


class Aperture(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    aperture_type: ApertureType
    width_mm: float = Field(gt=0.0)
    height_mm: float | None = None
    wall_segment: LineSegment
    host_room_id: str | None = None
    adjacent_room_id: str | None = None
    swing_direction: str | None = None
    layer: str | None = None


class ApertureDetectorConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    unit_scale_to_mm: float | None = None

    door_radius_mm: tuple[float, float] = (600.0, 1200.0)
    door_sweep_deg: tuple[float, float] = (60.0, 120.0)
    endpoint_tol_mm: float = 25.0
    endpoint_tol_ratio: float = 0.03
    leaf_length_tol_ratio: float = 0.10

    window_gap_mm: tuple[float, float] = (600.0, 2400.0)
    opening_gap_mm: tuple[float, float] = (600.0, 3000.0)
    collinear_angle_tol_deg: float = 1.0
    collinear_offset_tol_mm: float = 10.0

    room_tolerance_mm: float = 150.0
    side_probe_mm: float = 10.0
    exclude_site_boundary_rooms: bool = True

    default_door_height_mm: float | None = None
    default_window_height_mm: float | None = None

    window_layer_patterns: tuple[str, ...] = (
        r"WINDOW", r"GLAZ", r"(^|[-_ ])WIN([-_ ]|$)",
    )
    opening_layer_patterns: tuple[str, ...] = (
        r"OPENING", r"VOID", r"ARCHWAY", r"(^|[-_ ])OPEN([-_ ]|$)",
    )
    door_exclude_layer_patterns: tuple[str, ...] = (
        r"STAIR", r"FURN", r"PLUMB", r"SANIT", r"EQUIP", r"SITE", r"ROAD", r"LANDSC",
        r"DIM", r"TEXT", r"ANNO", r"HATCH", r"GRID", r"TITLE", r"BORDER", r"XREF",
    )


# --------------------------------------------------------------------------- #
# Geometry helpers
# --------------------------------------------------------------------------- #
def _dist(a: Pt, b: Pt) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _r3(p: Pt) -> Pt:
    return (round(p[0], 3), round(p[1], 3))


def _segments(ents: Sequence[NormEntity]) -> list[tuple[Pt, Pt, str]]:
    out: list[tuple[Pt, Pt, str]] = []
    for e in ents:
        if e.kind == "LINE" and len(e.points) == 2:
            out.append((e.points[0], e.points[1], e.layer))
        elif e.kind == "POLYLINE" and not e.closed and len(e.points) == 2:
            out.append((e.points[0], e.points[1], e.layer))
    return out


# --------------------------------------------------------------------------- #
# Doors
# --------------------------------------------------------------------------- #
@dataclass
class _Door:
    hinge: Pt
    closed: Pt
    radius: float
    swing: str
    swing_side: int  # +1 = left of hinge->closed direction, -1 = right
    layer: str


def _match_leaf(
    arc: NormEntity, segs: Sequence[tuple[Pt, Pt, str]], cfg: ApertureDetectorConfig
) -> tuple[Pt, Pt] | None:
    """Return (open_tip, closed_tip) if a leaf line is attached to the arc."""
    c = arc.center
    assert c is not None
    r = arc.radius
    tol = max(cfg.endpoint_tol_mm, cfg.endpoint_tol_ratio * r)
    sa, ea = math.radians(arc.start_angle), math.radians(arc.end_angle)
    ps = (c[0] + r * math.cos(sa), c[1] + r * math.sin(sa))
    pe = (c[0] + r * math.cos(ea), c[1] + r * math.sin(ea))

    best: tuple[float, float, float, bool] | None = None
    for p0, p1, _layer in segs:
        for a, b in ((p0, p1), (p1, p0)):
            da = _dist(a, c)
            if da > tol:
                continue
            length = _dist(a, b)
            if abs(length - r) > cfg.leaf_length_tol_ratio * r:
                continue
            ds, de = _dist(b, ps), _dist(b, pe)
            d = min(ds, de)
            if d > tol:
                continue
            cand = (round(da + d + abs(length - r), 6), round(b[0], 3), round(b[1], 3), ds <= de)
            if best is None or cand[:3] < best[:3]:
                best = cand
    if best is None:
        return None
    tip_is_start = best[3]
    return (ps, pe) if tip_is_start else (pe, ps)


def _detect_doors(ents: Sequence[NormEntity], cfg: ApertureDetectorConfig) -> list[_Door]:
    segs = [
        s for s in _segments(ents)
        if not layer_matches(s[2], cfg.door_exclude_layer_patterns)
    ]
    rmin, rmax = cfg.door_radius_mm
    smin, smax = cfg.door_sweep_deg
    seen_arcs: set[tuple[float, ...]] = set()
    doors: list[_Door] = []
    for e in ents:
        if e.kind != "ARC" or e.center is None:
            continue
        if layer_matches(e.layer, cfg.door_exclude_layer_patterns):
            continue
        if not (rmin - _EPS <= e.radius <= rmax + _EPS):
            continue
        sweep = (e.end_angle - e.start_angle) % 360.0
        if not (smin - _EPS <= sweep <= smax + _EPS):
            continue
        key = (
            round(e.center[0], 1), round(e.center[1], 1), round(e.radius, 1),
            round(e.start_angle % 360.0, 1), round(e.end_angle % 360.0, 1),
        )
        if key in seen_arcs:
            continue
        seen_arcs.add(key)

        tips = _match_leaf(e, segs, cfg)
        if tips is None:
            continue
        open_tip, closed_tip = tips
        hinge = e.center
        dx, dy = closed_tip[0] - hinge[0], closed_tip[1] - hinge[1]
        tx, ty = open_tip[0] - hinge[0], open_tip[1] - hinge[1]
        cross = dx * ty - dy * tx
        if abs(cross) < _EPS:
            continue
        doors.append(
            _Door(
                hinge=hinge, closed=closed_tip, radius=e.radius,
                swing="CCW" if cross > 0 else "CW",
                swing_side=1 if cross > 0 else -1,
                layer=e.layer,
            )
        )
    doors.sort(key=lambda d: (round(d.hinge[0]), round(d.hinge[1]), round(d.radius)))
    return doors


# --------------------------------------------------------------------------- #
# Collinear gaps (windows / openings)
# --------------------------------------------------------------------------- #
@dataclass
class _Gap:
    start: Pt
    end: Pt
    width: float
    layer: str


def _collinear_gaps(
    segs: Sequence[tuple[Pt, Pt, str]],
    gap_range: tuple[float, float],
    cfg: ApertureDetectorConfig,
) -> list[_Gap]:
    lo, hi = gap_range
    sin_tol = math.sin(math.radians(cfg.collinear_angle_tol_deg))
    off_tol = cfg.collinear_offset_tol_mm

    uniq: list[tuple[Pt, Pt, str]] = []
    seen: set[tuple[float, ...]] = set()
    for a, b, layer in segs:
        if _dist(a, b) <= _EPS:
            continue
        k = tuple(round(v, 1) for v in (*sorted([a, b])[0], *sorted([a, b])[1]))
        if k in seen:
            continue
        seen.add(k)
        uniq.append((a, b, layer))

    gaps: list[_Gap] = []
    gap_keys: set[tuple[float, ...]] = set()
    n = len(uniq)
    for i in range(n):
        a0, a1, layer_i = uniq[i]
        length_i = _dist(a0, a1)
        ux, uy = (a1[0] - a0[0]) / length_i, (a1[1] - a0[1]) / length_i

        def proj(p: Pt) -> float:
            return (p[0] - a0[0]) * ux + (p[1] - a0[1]) * uy

        def off(p: Pt) -> float:
            return abs(-(p[0] - a0[0]) * uy + (p[1] - a0[1]) * ux)

        def collinear(s: tuple[Pt, Pt, str]) -> bool:
            b0, b1, _ = s
            lb = _dist(b0, b1)
            vx, vy = (b1[0] - b0[0]) / lb, (b1[1] - b0[1]) / lb
            return abs(ux * vy - uy * vx) <= sin_tol and off(b0) <= off_tol and off(b1) <= off_tol

        ia = sorted(((proj(a0), a0), (proj(a1), a1)), key=lambda t: t[0])
        for j in range(i + 1, n):
            if not collinear(uniq[j]):
                continue
            b0, b1, _ = uniq[j]
            ib = sorted(((proj(b0), b0), (proj(b1), b1)), key=lambda t: t[0])
            if ib[0][0] >= ia[1][0]:
                g_lo, g_hi = ia[1], ib[0]
            elif ia[0][0] >= ib[1][0]:
                g_lo, g_hi = ib[1], ia[0]
            else:
                continue  # overlapping
            width = g_hi[0] - g_lo[0]
            if not (lo - _EPS <= width <= hi + _EPS):
                continue
            blocked = False
            for k in range(n):
                if k in (i, j) or not collinear(uniq[k]):
                    continue
                k0, k1, _ = uniq[k]
                kmin, kmax = sorted((proj(k0), proj(k1)))
                if kmin < g_hi[0] - 1.0 and kmax > g_lo[0] + 1.0:
                    blocked = True
                    break
            if blocked:
                continue
            key = tuple(round(v, 1) for v in (*g_lo[1], *g_hi[1]))
            if key in gap_keys:
                continue
            gap_keys.add(key)
            gaps.append(_Gap(start=g_lo[1], end=g_hi[1], width=width, layer=layer_i))
    gaps.sort(key=lambda g: (round((g.start[0] + g.end[0]) / 2), round((g.start[1] + g.end[1]) / 2)))
    return gaps


# --------------------------------------------------------------------------- #
# Room assignment
# --------------------------------------------------------------------------- #
@dataclass
class _Cand:
    dist: float
    side: int
    idx: int


class _RoomIndex:
    def __init__(self, rooms: Sequence[Room], cfg: ApertureDetectorConfig) -> None:
        self.cfg = cfg
        self.rooms: list[Room] = []
        self.polys: list[Polygon] = []
        for r in rooms:
            if cfg.exclude_site_boundary_rooms and "SITE_BOUNDARY" in r.flags:
                continue
            if len(r.polygon) < 3:
                continue
            try:
                p = Polygon(r.polygon)
            except ValueError:
                continue
            if not p.is_valid:
                p = p.buffer(0)
            if p.geom_type == "MultiPolygon":
                p = max(p.geoms, key=lambda g: g.area)
            if p.geom_type != "Polygon" or p.is_empty:
                continue
            self.rooms.append(r)
            self.polys.append(p)
        self.tree = STRtree([p.exterior for p in self.polys]) if self.polys else None

    def _side(self, poly: Polygon, q: Point, nx: float, ny: float) -> int:
        eps = self.cfg.side_probe_mm
        inl = poly.contains(Point(q.x + nx * eps, q.y + ny * eps))
        inr = poly.contains(Point(q.x - nx * eps, q.y - ny * eps))
        if inl and not inr:
            return 1
        if inr and not inl:
            return -1
        rp = poly.representative_point()
        return 1 if (rp.x - q.x) * nx + (rp.y - q.y) * ny >= 0 else -1

    def assign(
        self, a: Pt, b: Pt, swing_side: int | None = None
    ) -> tuple[str | None, str | None]:
        if self.tree is None:
            return None, None
        length = _dist(a, b)
        if length <= _EPS:
            return None, None
        nx, ny = -(b[1] - a[1]) / length, (b[0] - a[0]) / length
        line = LineString([a, b])
        tol = self.cfg.room_tolerance_mm

        cands: list[_Cand] = []
        for raw_idx in self.tree.query(line.buffer(tol)):
            idx = int(raw_idx)
            poly = self.polys[idx]
            d = poly.exterior.distance(line)
            if d > tol + 1e-9:
                continue
            _, q_ring = nearest_points(line, poly.exterior)
            cands.append(_Cand(d, self._side(poly, q_ring, nx, ny), idx))
        if not cands:
            return None, None

        def key(c: _Cand) -> tuple:
            room = self.rooms[c.idx]
            external = room.room_type.value == "EXTERNAL"
            return (external, round(c.dist, 3), room.area_m2, room.id)

        def door_key(c: _Cand) -> tuple:
            room = self.rooms[c.idx]
            return (round(c.dist, 3), room.area_m2, room.id)

        if swing_side is not None:
            on_swing = [c for c in cands if c.side == swing_side]
            other = [c for c in cands if c.side != swing_side]
            if on_swing:
                host = min(on_swing, key=door_key)
                adj = min(other, key=door_key) if other else None
            else:
                host = min(other, key=door_key)
                adj = None
        else:
            host = min(cands, key=key)
            opp = [c for c in cands if c.side != host.side]
            adj = min(opp, key=key) if opp else None

        return self.rooms[host.idx].id, (self.rooms[adj.idx].id if adj else None)


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #
def detect_apertures(
    drawing: Any,
    rooms: Sequence[Room],
    config: ApertureDetectorConfig | None = None,
) -> list[Aperture]:
    """Detect doors, windows and openings and link them to rooms."""
    cfg = config or ApertureDetectorConfig()
    ents = normalize_entities(drawing, cfg.unit_scale_to_mm)
    index = _RoomIndex(rooms, cfg)

    storeys = {r.storey_id for r in rooms}
    prefix = f"{next(iter(storeys))}:" if len(storeys) == 1 else ""

    out: list[Aperture] = []

    for n, d in enumerate(_detect_doors(ents, cfg), start=1):
        host, adj = index.assign(d.hinge, d.closed, swing_side=d.swing_side)
        out.append(
            Aperture(
                id=f"{prefix}D-{n:03d}",
                aperture_type=ApertureType.DOOR,
                width_mm=round(d.radius, 3),
                height_mm=cfg.default_door_height_mm,
                wall_segment=LineSegment(start=_r3(d.hinge), end=_r3(d.closed)),
                host_room_id=host,
                adjacent_room_id=adj,
                swing_direction=d.swing,
                layer=d.layer,
            )
        )

    segs = _segments(ents)
    window_segs = [s for s in segs if layer_matches(s[2], cfg.window_layer_patterns)]
    opening_segs = [
        s for s in segs
        if layer_matches(s[2], cfg.opening_layer_patterns)
        and not layer_matches(s[2], cfg.window_layer_patterns)
    ]

    for n, g in enumerate(_collinear_gaps(window_segs, cfg.window_gap_mm, cfg), start=1):
        host, adj = index.assign(g.start, g.end)
        out.append(
            Aperture(
                id=f"{prefix}W-{n:03d}",
                aperture_type=ApertureType.WINDOW,
                width_mm=round(g.width, 3),
                height_mm=cfg.default_window_height_mm,
                wall_segment=LineSegment(start=_r3(g.start), end=_r3(g.end)),
                host_room_id=host,
                adjacent_room_id=adj,
                swing_direction=None,
                layer=g.layer,
            )
        )

    for n, g in enumerate(_collinear_gaps(opening_segs, cfg.opening_gap_mm, cfg), start=1):
        host, adj = index.assign(g.start, g.end)
        out.append(
            Aperture(
                id=f"{prefix}O-{n:03d}",
                aperture_type=ApertureType.OPENING,
                width_mm=round(g.width, 3),
                height_mm=None,
                wall_segment=LineSegment(start=_r3(g.start), end=_r3(g.end)),
                host_room_id=host,
                adjacent_room_id=adj,
                swing_direction=None,
                layer=g.layer,
            )
        )

    return out
