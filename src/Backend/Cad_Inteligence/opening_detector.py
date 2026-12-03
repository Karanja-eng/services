"""Door / window / opening detection for Fundi Studio's drawing-intelligence layer.

Three strategies run in descending confidence and their results are merged, so
an opening seen by several strategies is reported once, with the extra
strategies recorded as corroborating evidence:

1. INSERT block matching      confidence 0.90
2. Door-swing ARC detection   confidence 0.75
3. Wall gap analysis          confidence 0.55

Conventions
-----------
* Entity coordinates are in drawing units and are converted to metres with the
  sheet's unit scale.  Wall-pair geometry is read from the same coordinate
  space as the sheet entities and converted the same way.  Room polygons
  (``ClassifiedRoom``) are already in metres.
* Wall gap analysis reads breaks in the wall *face* lines (parallel LINEs at
  +/- half the wall thickness).  A window symbol is drawn *between* the faces:
  three or more parallel lines, strictly inside the wall thickness, spanning
  the gap.
* Gaps wider than ``MAX_GAP_M`` are two separate walls, not an opening.
* Besides the listed keywords, ``WINDOW_FULL_HEIGHT`` blocks are recognised by
  a small extra keyword set, and ``classified_rooms`` is used to add
  "adjacent to <room>" evidence to each opening.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
import logging
import math
import re
import uuid
from typing import Any, Optional

from shapely.geometry import LineString, Point, Polygon
from shapely.validation import make_valid

from ._sheet_access import (
    Point2D,
    arc_params,
    block_name,
    entity_id,
    entity_kind,
    entity_position,
    get_attr,
    line_ends,
    rotation_deg,
    sheet_entities,
    sheet_scale,
    to_float,
    to_xy,
)
from .room_classifier import ClassifiedRoom

logger = logging.getLogger(__name__)

BLOCK_CONFIDENCE = 0.90
ARC_CONFIDENCE = 0.75
GAP_CONFIDENCE = 0.55
CORROBORATION_BONUS = 0.05
MAX_CONFIDENCE = 0.97

WALL_SNAP_M = 0.3          # max distance from an opening to its host wall
HINGE_TOL_M = 0.1          # arc centre to wall line endpoint
ARC_RADIUS_RANGE = (0.6, 1.2)
GAP_ARC_RADIUS_RANGE = (0.5, 1.3)
GAP_ARC_TOL_M = 0.25       # arc centre to jamb when judging a gap
ARC_SWEEP_RANGE = (45.0, 135.0)
ARC_ALIGN_COS = math.cos(math.radians(15.0))
ARC_PERP_COS = 0.5
PARALLEL_SIN = math.sin(math.radians(2.0))
MIN_GAP_M = 0.3
MAX_GAP_M = 6.0
MERGE_TOL_M = 0.02
LINE_CLUSTER_TOL_M = 0.015
WINDOW_LINE_COVER = 0.8
ADJACENT_ROOM_M = 0.3
DEFAULT_WALL_THICKNESS_M = 0.2


class OpeningType(str, Enum):
    DOOR_SINGLE = "door_single"
    DOOR_DOUBLE = "door_double"
    DOOR_SLIDING = "door_sliding"
    WINDOW = "window"
    WINDOW_FULL_HEIGHT = "window_full_height"
    OPENING_UNSPECIFIED = "opening"


@dataclass
class DetectedOpening:
    opening_id: str
    opening_type: OpeningType
    width_m: float
    height_m: float | None
    position: dict               # {"x": float, "y": float} in metres
    wall_id: str | None
    is_in_structural_wall: bool
    swing_direction: str | None  # "left", "right", None
    source_refs: list[str]
    confidence: float
    evidence: list[str]


STANDARD_WIDTHS_M: dict[OpeningType, float] = {
    OpeningType.DOOR_SINGLE: 0.9,
    OpeningType.DOOR_DOUBLE: 1.8,
    OpeningType.DOOR_SLIDING: 1.8,
    OpeningType.WINDOW: 1.2,
    OpeningType.WINDOW_FULL_HEIGHT: 1.2,
    OpeningType.OPENING_UNSPECIFIED: 1.2,
}


def _canon(name: str) -> str:
    return re.sub(r"[\s_]+", "-", name.upper().strip())


_BLOCK_KEYWORDS: dict[OpeningType, tuple[str, ...]] = {
    OpeningType.DOOR_SINGLE: ("DOOR", "DR", "SINGLE-DOOR", "DOOR-S", "SD"),
    OpeningType.DOOR_DOUBLE: ("DOUBLE-DOOR", "DD", "DOOR-D", "DOUBLE DOOR"),
    OpeningType.DOOR_SLIDING: ("SLIDING", "SLIDE", "DOOR-SL", "BIFOLD"),
    OpeningType.WINDOW: ("WINDOW", "WIN", "WDW", "CASEMENT", "SLIDING-WIN"),
    OpeningType.WINDOW_FULL_HEIGHT: (
        "WINDOW-FULL", "FULL-HEIGHT-WINDOW", "FH-WINDOW", "WIN-FH", "FLOOR-TO-CEILING"),
}
_BLOCK_LOOKUP: dict[str, OpeningType] = {
    _canon(keyword): opening_type
    for opening_type, keywords in _BLOCK_KEYWORDS.items()
    for keyword in keywords
}
_TRAILING_NUMBER = re.compile(r"[-]*(\d+(?:\.\d+)?)(MM|CM|M)?$")


def match_block_name(name: str) -> tuple[Optional[OpeningType], Optional[float]]:
    """Match an INSERT block name; returns (type, trailing size in metres or None).

    Case-insensitive; trailing digits (with optional mm/cm/m suffix) are
    stripped before lookup and, when plausible, read as the opening width.
    """
    canon = _canon(name)
    if not canon:
        return None, None
    stripped, size_m = canon, None
    while True:
        found = _TRAILING_NUMBER.search(stripped)
        if not found or found.start() == 0:
            break
        if size_m is None:
            size_m = _size_to_metres(float(found.group(1)), found.group(2))
        stripped = stripped[:found.start()].rstrip("-")
    opening_type = _BLOCK_LOOKUP.get(stripped) or _BLOCK_LOOKUP.get(canon)
    return opening_type, (size_m if opening_type else None)


def _size_to_metres(value: float, unit: Optional[str]) -> Optional[float]:
    if unit == "MM":
        metres = value / 1000.0
    elif unit == "CM":
        metres = value / 100.0
    elif unit == "M":
        metres = value
    elif 300.0 <= value <= 3000.0:
        metres = value / 1000.0
    elif 0.3 <= value <= 3.0:
        metres = value
    else:
        return None
    return metres if 0.3 <= metres <= 3.0 else None


# --------------------------------------------------------------------------- #
# Small vector helpers
# --------------------------------------------------------------------------- #

def _sub(a: Point2D, b: Point2D) -> Point2D:
    return (a[0] - b[0], a[1] - b[1])


def _dot(a: Point2D, b: Point2D) -> float:
    return a[0] * b[0] + a[1] * b[1]


def _unit(v: Point2D) -> Optional[Point2D]:
    n = math.hypot(v[0], v[1])
    return (v[0] / n, v[1] / n) if n > 1e-12 else None


def _mid(a: Point2D, b: Point2D) -> Point2D:
    return ((a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0)


def _scaled(p: Point2D, k: float) -> Point2D:
    return (p[0] * k, p[1] * k)


# --------------------------------------------------------------------------- #
# Sheet / wall preparation
# --------------------------------------------------------------------------- #

@dataclass
class _Insert:
    ref: str
    name: str
    pos: Point2D
    rotation: float
    entity: Any


@dataclass
class _Arc:
    ref: str
    centre: Point2D
    radius: float
    start: float
    end: float


@dataclass
class _Line:
    ref: str
    a: Point2D
    b: Point2D


@dataclass
class _Wall:
    wall_id: Optional[str]
    p0: Point2D
    p1: Point2D
    thickness: float
    is_structural: bool
    u: Point2D
    n: Point2D
    length: float
    footprint: Polygon
    endpoints: list[Point2D] = field(default_factory=list)

    def local(self, p: Point2D) -> Point2D:
        """(along-axis, across-axis) coordinates of ``p`` relative to p0."""
        d = _sub(p, self.p0)
        return (_dot(d, self.u), _dot(d, self.n))

    def world(self, s: float, o: float = 0.0) -> Point2D:
        return (self.p0[0] + self.u[0] * s + self.n[0] * o,
                self.p0[1] + self.u[1] * s + self.n[1] * o)


@dataclass
class _WallLine:
    line: _Line
    lo: float
    hi: float
    offset: float


def _prepare_sheet(raw_sheet: Any) -> tuple[list[_Insert], list[_Arc], list[_Line], float]:
    scale = sheet_scale(raw_sheet)
    inserts: list[_Insert] = []
    arcs: list[_Arc] = []
    lines: list[_Line] = []
    for index, entity in enumerate(sheet_entities(raw_sheet)):
        kind = entity_kind(entity)
        ref = entity_id(entity, f"entity-{index}")
        if kind == "INSERT":
            pos = entity_position(entity)
            if pos is not None:
                inserts.append(_Insert(ref, block_name(entity), _scaled(pos, scale),
                                       rotation_deg(entity), entity))
        elif kind == "ARC":
            params = arc_params(entity)
            if params is not None:
                centre, radius, a0, a1 = params
                arcs.append(_Arc(ref, _scaled(centre, scale), radius * scale, a0, a1))
        elif kind == "LINE":
            ends = line_ends(entity)
            if ends is not None and ends[0] != ends[1]:
                lines.append(_Line(ref, _scaled(ends[0], scale), _scaled(ends[1], scale)))
    return inserts, arcs, lines, scale


def _wall_axis(wall_pair: Any, scale: float) -> Optional[tuple[Point2D, Point2D, float]]:
    """Axis end points (metres) and thickness (metres) of one wall pair."""
    thickness = to_float(get_attr(wall_pair, "thickness", "thickness_m", "width"))
    start = to_xy(get_attr(wall_pair, "start", "start_point"))
    end = to_xy(get_attr(wall_pair, "end", "end_point"))
    if start is None or end is None:
        axis = get_attr(wall_pair, "centerline", "centreline", "axis")
        if axis is not None and len(axis) >= 2:
            start, end = to_xy(axis[0]), to_xy(axis[-1])
    if start is None or end is None:
        a, b = (line_ends_of(get_attr(wall_pair, "line_a", "face_a")),
                line_ends_of(get_attr(wall_pair, "line_b", "face_b")))
        if a is None or b is None:
            return None
        direction = _unit(_sub(a[1], a[0]))
        if direction is None:
            return None
        if _dot(_sub(b[1], b[0]), direction) < 0:
            b = (b[1], b[0])
        start, end = _mid(a[0], b[0]), _mid(a[1], b[1])
        if thickness is None:
            normal = (-direction[1], direction[0])
            thickness = abs(_dot(_sub(b[0], a[0]), normal)) * scale
            return _scaled(start, scale), _scaled(end, scale), thickness
    if start is None or end is None:
        return None
    thickness_m = thickness * scale if thickness is not None else DEFAULT_WALL_THICKNESS_M
    return _scaled(start, scale), _scaled(end, scale), thickness_m


def line_ends_of(obj: Any) -> Optional[tuple[Point2D, Point2D]]:
    if obj is None:
        return None
    if isinstance(obj, (list, tuple)) and len(obj) == 2 and to_xy(obj[0]) and to_xy(obj[1]):
        return to_xy(obj[0]), to_xy(obj[1])
    return line_ends(obj)


def _build_walls(wall_pairs: list, lines: list[_Line], scale: float) -> list[_Wall]:
    walls: list[_Wall] = []
    for index, wall_pair in enumerate(wall_pairs or []):
        axis = _wall_axis(wall_pair, scale)
        if axis is None:
            logger.warning("Wall pair %d has no usable geometry; skipped", index)
            continue
        p0, p1, thickness = axis
        u = _unit(_sub(p1, p0))
        if u is None:
            continue
        thickness = max(thickness, 0.05)
        n = (-u[1], u[0])
        length = math.dist(p0, p1)
        footprint = LineString([p0, p1]).buffer(thickness / 2.0, cap_style=2)
        wall_id = get_attr(wall_pair, "wall_id", "id", "pair_id")
        wall = _Wall(
            wall_id=str(wall_id) if wall_id is not None else f"wall-{index}",
            p0=p0, p1=p1, thickness=thickness,
            is_structural=bool(get_attr(wall_pair, "is_structural", default=False)),
            u=u, n=n, length=length, footprint=footprint,
        )
        wall.endpoints = [p0, p1,
                          wall.world(0.0, thickness / 2), wall.world(0.0, -thickness / 2),
                          wall.world(length, thickness / 2), wall.world(length, -thickness / 2)]
        walls.append(wall)
    for wall in walls:
        for wl in _wall_lines(wall, lines):
            for s in (wl.lo, wl.hi):
                wall.endpoints.append(wall.world(s, wl.offset))
                wall.endpoints.append(wall.world(s, 0.0))
    return walls


def _face_tol(wall: _Wall) -> float:
    return min(0.03, wall.thickness * 0.15)


def _wall_lines(wall: _Wall, lines: list[_Line]) -> list[_WallLine]:
    """Raw LINEs parallel to and lying inside the wall's thickness corridor."""
    half, tol = wall.thickness / 2.0, _face_tol(wall)
    found: list[_WallLine] = []
    for line in lines:
        d = _unit(_sub(line.b, line.a))
        if d is None or abs(d[0] * wall.u[1] - d[1] * wall.u[0]) > PARALLEL_SIN:
            continue
        s1, o1 = wall.local(line.a)
        s2, o2 = wall.local(line.b)
        if max(abs(o1), abs(o2)) > half + tol:
            continue
        lo, hi = sorted((s1, s2))
        if hi < -0.05 or lo > wall.length + 0.05:
            continue
        lo, hi = max(lo, 0.0), min(hi, wall.length)
        if hi - lo < 0.02:
            continue
        found.append(_WallLine(line, lo, hi, (o1 + o2) / 2.0))
    return found


def _nearest_wall(walls: list[_Wall], point: Point2D) -> Optional[_Wall]:
    best, best_d = None, WALL_SNAP_M
    target = Point(point)
    for wall in walls:
        distance = wall.footprint.distance(target)
        if distance <= best_d:
            best, best_d = wall, distance
    return best


# --------------------------------------------------------------------------- #
# Strategy 1: block inserts
# --------------------------------------------------------------------------- #

def _swing_from_rotation(rotation: float) -> Optional[str]:
    r = rotation % 360.0
    for target, label in ((0.0, "right"), (180.0, "left")):
        delta = abs(r - target)
        if min(delta, 360.0 - delta) <= 5.0:
            return label
    return None  # 90 = inward, 270 = outward: no left/right meaning


def _extents_width(insert: _Insert, raw_sheet: Any, scale: float) -> Optional[float]:
    box = get_attr(insert.entity, "block_extents", "extents", "bbox")
    if box is None:
        registry = get_attr(raw_sheet, "block_extents", "blocks")
        if registry is not None:
            entry = registry.get(insert.name) if isinstance(registry, dict) else None
            box = get_attr(entry, "extents", "bbox", "block_extents") if entry is not None else None
            box = box if box is not None else entry
    if box is None:
        return None
    try:
        if isinstance(box, dict) and "width" in box:
            w, h = float(box["width"]), float(box.get("height", 0.0))
        elif hasattr(box, "width") and hasattr(box, "height"):
            w, h = float(box.width), float(box.height)
        else:
            vals = [float(v) for v in box]
            if len(vals) == 4:
                w, h = vals[2] - vals[0], vals[3] - vals[1]
            elif len(vals) == 2:
                w, h = vals
            else:
                return None
    except (TypeError, ValueError, KeyError):
        return None
    sx = abs(to_float(get_attr(insert.entity, "x_scale", "xscale", "scale_x"), 1.0) or 1.0)
    sy = abs(to_float(get_attr(insert.entity, "y_scale", "yscale", "scale_y"), 1.0) or 1.0)
    width = max(abs(w) * sx, abs(h) * sy) * scale
    return width if width > 0 else None


def _detect_blocks(inserts: list[_Insert], walls: list[_Wall], raw_sheet: Any,
                   scale: float) -> list[DetectedOpening]:
    found: list[DetectedOpening] = []
    for insert in inserts:
        opening_type, name_size = match_block_name(insert.name)
        if opening_type is None:
            continue
        evidence = [f'INSERT block "{insert.name}" matches {opening_type.value}']
        width = _extents_width(insert, raw_sheet, scale)
        if width is not None:
            evidence.append(f"width {width:.3f} m from block extents")
        elif name_size is not None:
            width = name_size
            evidence.append(f"width {width:.3f} m read from block name")
        else:
            width = STANDARD_WIDTHS_M[opening_type]
            evidence.append(f"width {width:.2f} m is the standard default")
        wall = _nearest_wall(walls, insert.pos)
        if wall is not None:
            evidence.append(f"host wall {wall.wall_id} within {WALL_SNAP_M} m")
        else:
            evidence.append(f"no host wall within {WALL_SNAP_M} m")
        swing = _swing_from_rotation(insert.rotation) if opening_type is OpeningType.DOOR_SINGLE else None
        if swing:
            evidence.append(f"rotation {insert.rotation % 360:.0f} deg -> swing {swing}")
        found.append(_make(opening_type, width, insert.pos, wall, swing,
                           [insert.ref], BLOCK_CONFIDENCE, evidence))
    return found


# --------------------------------------------------------------------------- #
# Strategy 2: door-swing arcs
# --------------------------------------------------------------------------- #

@dataclass
class _ArcDoor:
    arc: _Arc
    wall: _Wall
    hinge: Point2D
    closed_dir: Point2D
    closed_end: Point2D
    swing: Optional[str]
    side: float


def _analyse_arc(arc: _Arc, wall: _Wall, require_hinge: bool = True) -> Optional[_ArcDoor]:
    sweep = (arc.end - arc.start) % 360.0
    if not ARC_SWEEP_RANGE[0] <= sweep <= ARC_SWEEP_RANGE[1]:
        return None
    dirs = [(math.cos(math.radians(a)), math.sin(math.radians(a))) for a in (arc.start, arc.end)]
    closed = next((i for i in (0, 1)
                   if abs(_dot(dirs[i], wall.u)) >= ARC_ALIGN_COS
                   and abs(_dot(dirs[1 - i], wall.u)) <= ARC_PERP_COS), None)
    if closed is None:
        return None
    hinge = arc.centre
    if wall.footprint.distance(Point(hinge)) > WALL_SNAP_M:
        return None
    if require_hinge and not any(math.dist(hinge, p) <= HINGE_TOL_M for p in wall.endpoints):
        return None
    closed_dir, open_dir = dirs[closed], dirs[1 - closed]
    closed_end = (hinge[0] + arc.radius * closed_dir[0], hinge[1] + arc.radius * closed_dir[1])
    if wall.footprint.distance(Point(closed_end)) > WALL_SNAP_M:
        return None
    side = _dot(open_dir, wall.n)
    if abs(side) < 1e-9:
        return None
    facing = (wall.n[0] * -side, wall.n[1] * -side)       # viewer on the swing side, facing the wall
    left = (-facing[1], facing[0])
    swing = "left" if _dot(closed_dir, left) < 0 else "right"
    return _ArcDoor(arc, wall, hinge, closed_dir, closed_end, swing, side)


def _detect_arcs(arcs: list[_Arc], walls: list[_Wall]) -> list[DetectedOpening]:
    doors: list[_ArcDoor] = []
    for arc in arcs:
        if not ARC_RADIUS_RANGE[0] <= arc.radius <= ARC_RADIUS_RANGE[1]:
            continue
        wall = _nearest_wall(walls, arc.centre)
        if wall is None:
            continue
        door = _analyse_arc(arc, wall)
        if door is not None:
            doors.append(door)

    used: set[int] = set()
    found: list[DetectedOpening] = []
    pairs: list[tuple[float, int, int]] = []
    for i in range(len(doors)):
        for j in range(i + 1, len(doors)):
            a, b = doors[i], doors[j]
            if a.wall is not b.wall:
                continue
            ra, rb = a.arc.radius, b.arc.radius
            if abs(ra - rb) > 0.1 * max(ra, rb):
                continue
            span = math.dist(a.hinge, b.hinge)
            error = abs(span - (ra + rb))
            if error > 0.25:
                continue
            toward_b, toward_a = _sub(b.hinge, a.hinge), _sub(a.hinge, b.hinge)
            if _dot(a.closed_dir, toward_b) <= 0 or _dot(b.closed_dir, toward_a) <= 0:
                continue
            if a.side * b.side <= 0:      # both leaves must swing to the same side
                continue
            pairs.append((error, i, j))
    for error, i, j in sorted(pairs):
        if i in used or j in used:
            continue
        used.update((i, j))
        a, b = doors[i], doors[j]
        width = math.dist(a.hinge, b.hinge)
        found.append(_make(
            OpeningType.DOOR_DOUBLE, width, _mid(a.hinge, b.hinge), a.wall, None,
            [a.arc.ref, b.arc.ref], ARC_CONFIDENCE,
            [f"two symmetric arcs (r = {a.arc.radius:.2f} m / {b.arc.radius:.2f} m) with hinges "
             f"{width:.2f} m apart on wall {a.wall.wall_id}"]))
    for index, door in enumerate(doors):
        if index in used:
            continue
        found.append(_make(
            OpeningType.DOOR_SINGLE, door.arc.radius, _mid(door.hinge, door.closed_end),
            door.wall, door.swing, [door.arc.ref], ARC_CONFIDENCE,
            [f"door-swing arc r = {door.arc.radius:.2f} m, centre within {HINGE_TOL_M} m of a "
             f"wall line endpoint on wall {door.wall.wall_id}", f"swing {door.swing}"]))
    return found


# --------------------------------------------------------------------------- #
# Strategy 3: wall gap analysis
# --------------------------------------------------------------------------- #

def _merge_intervals(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    merged: list[tuple[float, float]] = []
    for lo, hi in sorted(intervals):
        if merged and lo <= merged[-1][1] + MERGE_TOL_M:
            merged[-1] = (merged[-1][0], max(merged[-1][1], hi))
        else:
            merged.append((lo, hi))
    return merged


def _interior_gaps(intervals: list[tuple[float, float]]) -> list[tuple[float, float]]:
    merged = _merge_intervals(intervals)
    return [(a[1], b[0]) for a, b in zip(merged, merged[1:]) if b[0] - a[1] > MERGE_TOL_M]


def _intersect(gaps_a: list[tuple[float, float]],
               gaps_b: list[tuple[float, float]]) -> list[tuple[float, float]]:
    out = []
    for a0, a1 in gaps_a:
        for b0, b1 in gaps_b:
            lo, hi = max(a0, b0), min(a1, b1)
            if hi - lo > MERGE_TOL_M:
                out.append((lo, hi))
    return out


def _wall_gaps(wall: _Wall, wall_lines: list[_WallLine]) -> list[tuple[float, float]]:
    half, tol = wall.thickness / 2.0, _face_tol(wall)
    faces = {+1: [], -1: []}
    for wl in wall_lines:
        if wl.offset >= half - tol:
            faces[+1].append((wl.lo, wl.hi))
        elif wl.offset <= -(half - tol):
            faces[-1].append((wl.lo, wl.hi))
    per_face = [_interior_gaps(iv) if iv else None for iv in faces.values() if iv]
    if not per_face:
        return []
    gaps = per_face[0]
    for other in per_face[1:]:
        gaps = _intersect(gaps, other)
    return [g for g in gaps if MIN_GAP_M <= g[1] - g[0] <= MAX_GAP_M]


def _window_lines(wall: _Wall, wall_lines: list[_WallLine],
                  gap: tuple[float, float]) -> list[_WallLine]:
    """Interior parallel lines spanning the gap, one per distinct offset (>= 3 -> window)."""
    half, tol = wall.thickness / 2.0, _face_tol(wall)
    width = gap[1] - gap[0]
    spanning = []
    for wl in wall_lines:
        if abs(wl.offset) >= half - tol:
            continue
        overlap = min(wl.hi, gap[1]) - max(wl.lo, gap[0])
        if overlap >= WINDOW_LINE_COVER * width:
            spanning.append(wl)
    spanning.sort(key=lambda wl: wl.offset)
    distinct: list[_WallLine] = []
    for wl in spanning:
        if not distinct or wl.offset - distinct[-1].offset > LINE_CLUSTER_TOL_M:
            distinct.append(wl)
    return distinct


def _detect_gaps(walls: list[_Wall], arcs: list[_Arc], lines: list[_Line]) -> list[DetectedOpening]:
    found: list[DetectedOpening] = []
    for wall in walls:
        wall_lines = _wall_lines(wall, lines)
        half = wall.thickness / 2.0
        for lo, hi in _wall_gaps(wall, wall_lines):
            width = hi - lo
            jambs_lo = [wall.world(lo, o) for o in (0.0, half, -half)]
            jambs_hi = [wall.world(hi, o) for o in (0.0, half, -half)]
            near_lo, near_hi = [], []
            for arc in arcs:
                if not GAP_ARC_RADIUS_RANGE[0] <= arc.radius <= GAP_ARC_RADIUS_RANGE[1]:
                    continue
                if any(math.dist(arc.centre, p) <= GAP_ARC_TOL_M for p in jambs_lo):
                    near_lo.append(arc)
                elif any(math.dist(arc.centre, p) <= GAP_ARC_TOL_M for p in jambs_hi):
                    near_hi.append(arc)
            near = near_lo + near_hi
            window_lines = _window_lines(wall, wall_lines, (lo, hi))

            refs = [wl.line.ref for wl in wall_lines
                    if (abs(wl.hi - lo) <= MERGE_TOL_M or abs(wl.lo - hi) <= MERGE_TOL_M)]
            evidence = [f"wall {wall.wall_id} face lines break for {width:.2f} m"]
            swing = None
            if len(window_lines) >= 3 and width <= 3.0:
                opening_type = OpeningType.WINDOW
                evidence.append(f"{len(window_lines)} parallel lines across the gap")
                refs += [wl.line.ref for wl in window_lines]
            elif width < 0.6:
                opening_type = OpeningType.WINDOW
                evidence.append("narrow gap (0.3-0.6 m): window or louvre")
            elif width <= 1.0:
                if near:
                    opening_type = OpeningType.DOOR_SINGLE
                    evidence.append("door-swing arc beside the gap")
                    refs += [a.ref for a in near]
                    analysed = _analyse_arc(near[0], wall, require_hinge=False)
                    swing = analysed.swing if analysed else None
                else:
                    opening_type = OpeningType.OPENING_UNSPECIFIED
                    evidence.append("0.6-1.0 m gap without swing arc or window lines")
            elif width <= 2.0:
                if near_lo and near_hi:
                    opening_type = OpeningType.DOOR_DOUBLE
                    evidence.append("door-swing arcs at both jambs")
                    refs += [a.ref for a in near]
                elif near:
                    opening_type = (OpeningType.DOOR_SINGLE if width <= 1.3
                                    else OpeningType.OPENING_UNSPECIFIED)
                    evidence.append("single door-swing arc beside the gap")
                    refs += [a.ref for a in near]
                elif width >= 1.6:
                    opening_type = OpeningType.DOOR_DOUBLE
                    evidence.append("1.6-2.0 m gap without arc: probable double door")
                else:
                    opening_type = OpeningType.OPENING_UNSPECIFIED
                    evidence.append("1.0-1.6 m gap without arc")
            else:
                opening_type = OpeningType.OPENING_UNSPECIFIED
                evidence.append(f"{width:.2f} m gap is too wide for a standard door")
            found.append(_make(opening_type, round(width, 3), wall.world((lo + hi) / 2.0),
                               wall, swing, sorted(set(refs)), GAP_CONFIDENCE, evidence))
    return found


# --------------------------------------------------------------------------- #
# Assembly
# --------------------------------------------------------------------------- #

def _make(opening_type: OpeningType, width: float, position: Point2D, wall: Optional[_Wall],
          swing: Optional[str], refs: list[str], confidence: float,
          evidence: list[str]) -> DetectedOpening:
    return DetectedOpening(
        opening_id=f"opening-{uuid.uuid4().hex[:8]}",
        opening_type=opening_type,
        width_m=round(float(width), 4),
        height_m=None,
        position={"x": round(position[0], 4), "y": round(position[1], 4)},
        wall_id=wall.wall_id if wall is not None else None,
        is_in_structural_wall=bool(wall.is_structural) if wall is not None else False,
        swing_direction=swing,
        source_refs=list(refs),
        confidence=confidence,
        evidence=list(evidence),
    )


def _family(opening_type: OpeningType) -> str:
    if opening_type.value.startswith("door"):
        return "door"
    if opening_type.value.startswith("window"):
        return "window"
    return "any"


def _compatible(a: OpeningType, b: OpeningType) -> bool:
    fa, fb = _family(a), _family(b)
    return fa == fb or "any" in (fa, fb)


def _merge_into(accepted: list[DetectedOpening], candidate: DetectedOpening, label: str) -> None:
    """Add ``candidate`` or fold it into an accepted opening at the same place."""
    cx, cy = candidate.position["x"], candidate.position["y"]
    for existing in accepted:
        if existing.wall_id != candidate.wall_id and None not in (existing.wall_id, candidate.wall_id):
            continue
        reach = 0.5 * max(existing.width_m, candidate.width_m) + 0.2
        if math.hypot(existing.position["x"] - cx, existing.position["y"] - cy) > reach:
            continue
        if not _compatible(existing.opening_type, candidate.opening_type):
            logger.debug("Dropping %s candidate that conflicts with %s",
                         candidate.opening_type.value, existing.opening_type.value)
            return
        existing.evidence.append(
            f"{label} agrees: {candidate.opening_type.value}, width {candidate.width_m:.2f} m")
        existing.confidence = min(MAX_CONFIDENCE, round(existing.confidence + CORROBORATION_BONUS, 4))
        existing.source_refs = sorted(set(existing.source_refs) | set(candidate.source_refs))
        if existing.swing_direction is None and candidate.swing_direction is not None:
            existing.swing_direction = candidate.swing_direction
        if existing.opening_type is OpeningType.OPENING_UNSPECIFIED and _family(candidate.opening_type) != "any":
            existing.opening_type = candidate.opening_type
        return
    accepted.append(candidate)


def _room_polygons(classified_rooms: list[ClassifiedRoom]) -> list[tuple[str, str, Polygon]]:
    out = []
    for room in classified_rooms or []:
        pts = [p for p in (to_xy(p) for p in (get_attr(room, "boundary_polygon") or [])) if p]
        if len(pts) >= 4 or (len(pts) == 3 and pts[0] != pts[-1]):
            poly = Polygon(pts)
            poly = poly if poly.is_valid else make_valid(poly)
            if not poly.is_empty:
                room_type = get_attr(room, "room_type")
                out.append((str(get_attr(room, "room_id", default="?")),
                            str(getattr(room_type, "value", room_type)), poly))
    return out


def detect_openings(raw_sheet,
                    wall_pairs: list,
                    classified_rooms: list[ClassifiedRoom]) -> list[DetectedOpening]:
    """Detect doors, windows and unspecified openings on one sheet."""
    inserts, arcs, lines, scale = _prepare_sheet(raw_sheet)
    walls = _build_walls(wall_pairs, lines, scale)

    accepted: list[DetectedOpening] = []
    for opening in _detect_blocks(inserts, walls, raw_sheet, scale):
        _merge_into(accepted, opening, "block insert")
    for opening in _detect_arcs(arcs, walls):
        _merge_into(accepted, opening, "door-swing arc")
    for opening in _detect_gaps(walls, arcs, lines):
        _merge_into(accepted, opening, "wall gap analysis")

    rooms = _room_polygons(classified_rooms)
    if rooms:
        for opening in accepted:
            spot = Point(opening.position["x"], opening.position["y"])
            near = [f"{rid} ({rtype})" for rid, rtype, poly in rooms
                    if poly.distance(spot) <= ADJACENT_ROOM_M]
            if near:
                opening.evidence.append("adjacent to room " + ", ".join(near[:3]))
    return accepted
