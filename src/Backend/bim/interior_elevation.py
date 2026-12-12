"""Interior elevation projection. Pure logic: no web or database imports.

Conventions (adapt the repository to match, or change here):
  * plan units are mm, +X = East, +Y = North
  * Room.polygon follows the INTERNAL finished faces, not wall centrelines
  * elevation coords: u = left-to-right as seen from inside the room, v = height above FFL
"""
from __future__ import annotations

import math
from typing import Literal, Optional, Protocol

from pydantic import BaseModel, Field

Face = Literal["N", "S", "E", "W"]
FinishType = Literal["tiles", "plaster_paint", "timber", "exposed_concrete", "wallpaper"]
Point = tuple[float, float]

SKIRTING_MM = 100.0
WALL_MATCH_TOL_MM = 50.0
EPS = 1.0

FACE_VECTORS: dict[str, Point] = {"N": (0, 1), "E": (1, 0), "S": (0, -1), "W": (-1, 0)}
FACE_NAMES = {"N": "NORTH", "E": "EAST", "S": "SOUTH", "W": "WEST"}
HATCHES: dict[str, Optional[str]] = {
    "tiles": "NET",
    "plaster_paint": None,
    "timber": "GRASS",
    "exposed_concrete": "ANSI31",
    "wallpaper": None,  # no pattern specified: text label only
}
FINISH_LABELS = {
    "tiles": "TILES",
    "plaster_paint": "PLASTER + PAINT",
    "timber": "TIMBER",
    "exposed_concrete": "EXPOSED CONCRETE",
    "wallpaper": "WALLPAPER",
}


class FaceFinish(BaseModel):
    finish_type: FinishType


class FinishSchedule(BaseModel):
    finish_type: Optional[FinishType] = None
    faces: dict[Face, FaceFinish] = Field(default_factory=dict)  # per-face override


class Room(BaseModel):
    id: str
    name: str
    storey_id: str
    polygon: list[Point]
    finish_type: Optional[FinishType] = None
    finish_schedule: Optional[FinishSchedule] = None
    ceiling_height_mm: Optional[float] = Field(None, gt=0)


class Wall(BaseModel):
    id: str
    storey_id: str
    start: Point
    end: Point
    thickness_mm: float = Field(gt=0)


class Opening(BaseModel):
    id: str
    wall_id: str
    kind: Literal["door", "window"]
    offset_mm: float  # wall start -> opening CENTRE, along the wall
    width_mm: float = Field(gt=0)
    height_mm: float = Field(gt=0)
    sill_mm: float = 0.0


class Storey(BaseModel):
    id: str
    height_mm: float = Field(gt=0)
    slab_thickness_mm: float = Field(0.0, ge=0)  # deducted to get the ceiling


class Project(BaseModel):
    rooms: list[Room]
    walls: list[Wall]
    openings: list[Opening] = Field(default_factory=list)
    storeys: list[Storey]


class ProjectRepository(Protocol):
    def load_project(self, project_id: str) -> Optional[Project]: ...


class InteriorElevationRequest(BaseModel):
    project_id: str
    room_id: str
    face_direction: Face


class Entity(BaseModel):
    type: Literal["line", "polyline", "hatch"]
    layer: str
    points: list[Point]
    closed: bool = False
    pattern: Optional[str] = None
    holes: list[list[Point]] = Field(default_factory=list)
    source_id: Optional[str] = None


class FinishAnnotation(BaseModel):
    text: str
    finish_type: FinishType
    hatch_pattern: Optional[str]
    anchor: Point
    text_position: Point


class ElevationOpening(BaseModel):
    id: str
    kind: Literal["door", "window"]
    u_mm: float
    sill_mm: float
    width_mm: float
    height_mm: float


class InteriorElevationResponse(BaseModel):
    entities: list[Entity]
    finish_annotations: list[FinishAnnotation]
    room_name: str
    face_label: str
    width_mm: float
    ceiling_height_mm: float
    openings: list[ElevationOpening]


class ElevationError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def _dot(a: Point, b: Point) -> float:
    return a[0] * b[0] + a[1] * b[1]


def _sub(a: Point, b: Point) -> Point:
    return (a[0] - b[0], a[1] - b[1])


def _rect(u0: float, v0: float, u1: float, v1: float) -> list[Point]:
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def _subtract(span: Point, cuts: list[Point]) -> list[Point]:
    """Parts of `span` not covered by any of `cuts`."""
    out = [span]
    for c0, c1 in cuts:
        nxt: list[Point] = []
        for a, b in out:
            if c1 <= a or c0 >= b:
                nxt.append((a, b))
                continue
            if c0 > a:
                nxt.append((a, c0))
            if c1 < b:
                nxt.append((c1, b))
        out = nxt
    return [(a, b) for a, b in out if b - a > EPS]


def face_edges(polygon: list[Point], face: str) -> list[tuple[Point, Point]]:
    """Edges whose outward normal points within 45 degrees of `face`.
    The range is half-open, so a diagonal edge belongs to exactly one face."""
    pts = list(polygon)
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    if len(pts) < 3:
        raise ElevationError(422, "Room polygon needs at least 3 points")
    pairs = list(zip(pts, pts[1:] + pts[:1]))
    area2 = sum(a[0] * b[1] - b[0] * a[1] for a, b in pairs)
    if abs(area2) < EPS:
        raise ElevationError(422, "Room polygon has zero area")
    sign = 1 if area2 > 0 else -1  # CCW = +1
    fx, fy = FACE_VECTORS[face]
    target = math.atan2(fy, fx)
    result = []
    for a, b in pairs:
        dx, dy = _sub(b, a)
        if math.hypot(dx, dy) <= EPS:
            continue
        normal = math.atan2(-dx * sign, dy * sign)
        diff = math.degrees(math.remainder(normal - target, math.tau))
        if -45 - 1e-6 <= diff < 45 - 1e-6:
            result.append((a, b))
    return result


def _segments(polygon: list[Point], face: str):
    """Visible (u0, u1, edge) pieces in absolute u. Where edges overlap, the one
    met first when looking toward the face hides the ones behind it."""
    view = FACE_VECTORS[face]
    right = (view[1], -view[0])
    edges = sorted(face_edges(polygon, face),
                   key=lambda e: _dot(view, e[0]) + _dot(view, e[1]))
    taken: list[Point] = []
    segs = []
    for a, b in edges:
        span = tuple(sorted((_dot(right, a), _dot(right, b))))
        for piece in _subtract(span, taken):
            segs.append((piece[0], piece[1], (a, b)))
        taken.append(span)
    return sorted(segs, key=lambda s: s[0]), right


def _wall_matches(wall: Wall, edge: tuple[Point, Point]) -> bool:
    a, b = edge
    length = math.dist(a, b)
    t = ((b[0] - a[0]) / length, (b[1] - a[1]) / length)
    n = (-t[1], t[0])
    reach = wall.thickness_mm / 2 + WALL_MATCH_TOL_MM
    ends = (_sub(wall.start, a), _sub(wall.end, a))
    if any(abs(_dot(p, n)) > reach for p in ends):
        return False
    lo, hi = sorted(_dot(p, t) for p in ends)
    return min(hi, length) - max(lo, 0) > EPS


def _openings(project: Project, storey_id: str, segs, right: Point,
              origin: float, height: float) -> list[ElevationOpening]:
    walls = {w.id: w for w in project.walls if w.storey_id == storey_id}
    found: dict[str, ElevationOpening] = {}
    for o in project.openings:
        wall = walls.get(o.wall_id)
        if wall is None:
            continue
        length = math.dist(wall.start, wall.end)
        if length <= EPS:
            continue
        t = ((wall.end[0] - wall.start[0]) / length, (wall.end[1] - wall.start[1]) / length)
        ends = [
            _dot(right, (wall.start[0] + t[0] * d, wall.start[1] + t[1] * d))
            for d in (o.offset_mm - o.width_mm / 2, o.offset_mm + o.width_mm / 2)
        ]
        lo, hi = sorted(ends)
        v0, v1 = max(o.sill_mm, 0.0), min(o.sill_mm + o.height_mm, height)
        for s0, s1, edge in segs:
            u0, u1 = max(lo, s0), min(hi, s1)
            if u1 - u0 <= EPS or v1 - v0 <= EPS or not _wall_matches(wall, edge):
                continue
            prev = found.get(o.id)
            if prev:  # same opening across two collinear polygon edges
                u0, u1 = min(u0, prev.u_mm + origin), max(u1, prev.u_mm + origin + prev.width_mm)
            found[o.id] = ElevationOpening(id=o.id, kind=o.kind, u_mm=u0 - origin,
                                           sill_mm=v0, width_mm=u1 - u0, height_mm=v1 - v0)
    return sorted(found.values(), key=lambda x: x.u_mm)


def _anchor(segs, origin: float, openings, height: float) -> Point:
    """A point on solid wall: middle of the widest run with no opening."""
    cuts = [(o.u_mm, o.u_mm + o.width_mm) for o in openings]
    free = [p for s0, s1, _ in segs for p in _subtract((s0 - origin, s1 - origin), cuts)]
    if free:
        a, b = max(free, key=lambda p: p[1] - p[0])
        return ((a + b) / 2, height * 0.6)
    # openings span the whole width: use the strip above the first one
    o = openings[0]
    return (o.u_mm + o.width_mm / 2, (o.sill_mm + o.height_mm + height) / 2)


def resolve_finish(room: Room, face: str) -> Optional[str]:
    schedule = room.finish_schedule
    if schedule:
        if face in schedule.faces:
            return schedule.faces[face].finish_type
        if schedule.finish_type:
            return schedule.finish_type
    return room.finish_type


def build_interior_elevation(project: Project, room_id: str, face: Face) -> InteriorElevationResponse:
    room = next((r for r in project.rooms if r.id == room_id), None)
    if room is None:
        raise ElevationError(404, f"Room '{room_id}' not found")
    storey = next((s for s in project.storeys if s.id == room.storey_id), None)
    if storey is None:
        raise ElevationError(422, f"Storey '{room.storey_id}' not found")
    height = room.ceiling_height_mm or storey.height_mm - storey.slab_thickness_mm
    if height <= SKIRTING_MM:
        raise ElevationError(422, "Ceiling height must exceed the skirting height")

    segs, right = _segments(room.polygon, face)
    if not segs:
        raise ElevationError(422, f"Room has no wall facing {face}")
    origin = segs[0][0]
    width = max(s[1] for s in segs) - origin
    openings = _openings(project, room.storey_id, segs, right, origin, height)

    entities: list[Entity] = []

    def line(layer: str, a: Point, b: Point):
        entities.append(Entity(type="line", layer=layer, points=[a, b]))

    finish = resolve_finish(room, face)
    pattern = HATCHES.get(finish) if finish else None
    low = [(o.u_mm, o.u_mm + o.width_mm) for o in openings if o.sill_mm < SKIRTING_MM]

    for i, (s0, s1, _) in enumerate(segs):
        u0, u1 = s0 - origin, s1 - origin
        line("A-FLOR", (u0, 0), (u1, 0))
        line("A-CLNG", (u0, height), (u1, height))
        # end of face, and a step line wherever the wall changes depth
        if i == 0 or u0 - (segs[i - 1][1] - origin) > EPS:
            line("A-WALL", (u0, 0), (u0, height))
        line("A-WALL", (u1, 0), (u1, height))
        for a, b in _subtract((u0, u1), low):
            line("A-SKRT", (a, SKIRTING_MM), (b, SKIRTING_MM))
        if pattern:
            # holes are clipped to this piece's hatch area
            holes = []
            for o in openings:
                a, b = max(o.u_mm, u0), min(o.u_mm + o.width_mm, u1)
                c, d = max(o.sill_mm, SKIRTING_MM), o.sill_mm + o.height_mm
                if b - a > EPS and d - c > EPS:
                    holes.append(_rect(a, c, b, d))
            entities.append(Entity(type="hatch", layer="A-FNSH", pattern=pattern, closed=True,
                                   points=_rect(u0, SKIRTING_MM, u1, height), holes=holes))

    for o in openings:
        entities.append(Entity(
            type="polyline", closed=True, source_id=o.id,
            layer="A-DOOR" if o.kind == "door" else "A-GLAZ",
            points=_rect(o.u_mm, o.sill_mm, o.u_mm + o.width_mm, o.sill_mm + o.height_mm)))

    annotations = []
    if finish:
        anchor = _anchor(segs, origin, openings, height)
        annotations.append(FinishAnnotation(
            text=FINISH_LABELS[finish], finish_type=finish, hatch_pattern=pattern,
            anchor=anchor, text_position=(anchor[0] + 300, height + 350)))

    return InteriorElevationResponse(
        entities=entities, finish_annotations=annotations, room_name=room.name,
        face_label=f"{FACE_NAMES[face]} FACE", width_mm=width,
        ceiling_height_mm=height, openings=openings)
