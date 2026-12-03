"""Room classification for Fundi Studio's drawing-intelligence layer.

Turns closed room polygons (``RoomBoundary`` objects from spatial.py) into
``ClassifiedRoom`` records carrying a room type, a confidence, the evidence
behind it, quantity-surveying outputs and structural hints.

Strategy, strongest signal first:

1. Label text keyword match           confidence 0.90
2. Aspect ratio (> 4:1 -> corridor)   confidence 0.60
3. Area band                          confidence 0.50
   The area band is also recorded as supporting / contradicting evidence for
   rooms typed by (1) or (2).

Areas and perimeters always come from Shapely.  When a boundary has no label of
its own, TEXT / MTEXT entities of ``raw_sheet`` that sit inside the polygon are
used as its label.

Notes
-----
* ``SERVER_ROOM`` has no entry in the original keyword map, so a small one is
  added here (SERVER, COMMS ROOM, DATA ROOM, IT ROOM).
* The area table leaves 60-100 m2 undefined; it is treated like > 100 m2.
* "External void" rooms (``requires_structural_slab = False``) are identified
  by label: VOID, OPEN TO BELOW, EXTERNAL, COURTYARD, LIGHTWELL.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
import logging
import math
import re
import uuid
from typing import Any, Optional

from shapely.geometry import Point, Polygon
from shapely.validation import make_valid

from ._sheet_access import (
    entity_kind,
    entity_position,
    get_attr,
    sheet_entities,
    sheet_scale,
    text_of,
    to_xy,
)

logger = logging.getLogger(__name__)

LABEL_CONFIDENCE = 0.90
LABEL_TIE_CONFIDENCE = 0.70
ASPECT_CONFIDENCE = 0.60
AREA_CONFIDENCE = 0.50
CORRIDOR_ASPECT_RATIO = 4.0


class RoomType(str, Enum):
    BEDROOM = "bedroom"
    LIVING_ROOM = "living_room"
    KITCHEN = "kitchen"
    BATHROOM = "bathroom"
    WC = "wc"
    CORRIDOR = "corridor"
    STAIRCASE = "staircase"
    STORE = "store"
    OFFICE = "office"
    MEETING_ROOM = "meeting_room"
    RECEPTION = "reception"
    SERVER_ROOM = "server_room"
    LOBBY = "lobby"
    LIFT_SHAFT = "lift_shaft"
    PLANT_ROOM = "plant_room"
    ELECTRICAL_ROOM = "electrical_room"
    UNKNOWN = "unknown"


@dataclass
class ClassifiedRoom:
    room_id: str
    boundary_polygon: list[tuple[float, float]]  # metres, closed
    area_m2: float
    perimeter_m: float
    label_text: str | None
    room_type: RoomType
    type_confidence: float
    evidence: list[str]
    # QS outputs
    floor_area_m2: float
    ceiling_area_m2: float
    wall_perimeter_m: float
    # Structural hints
    is_wet_room: bool
    requires_structural_slab: bool


KEYWORD_MAP: dict[RoomType, tuple[str, ...]] = {
    RoomType.BEDROOM: ("BED", "BEDROOM", "BR ", "MASTER", "GUEST", "DORM"),
    RoomType.LIVING_ROOM: ("LIVING", "LOUNGE", "SITTING", "FAMILY", "DRAWING ROOM"),
    RoomType.KITCHEN: ("KIT", "KITCHEN", "KITCHENETTE", "KITCHEN/DINING"),
    RoomType.BATHROOM: ("BATH", "BATHROOM", "EN-SUITE", "ENSUITE", "SHOWER ROOM"),
    RoomType.WC: ("WC", " WC", "TOILET", "CLOAKROOM", "CLOAK", "W/C", "RESTROOM"),
    RoomType.CORRIDOR: ("CORRIDOR", "PASSAGE", "PASSAGEWAY", "HALL", "HALLWAY", "LANDING"),
    RoomType.STAIRCASE: ("STAIR", "STAIRS", "STAIRCASE", "STAIRWELL", "STAIRCASE VOID"),
    RoomType.STORE: ("STORE", "STORAGE", "UTILITY", "LINEN", "CUPBOARD", "PANTRY"),
    RoomType.OFFICE: ("OFFICE", "WORKSTATION", "WORK AREA", "OPEN PLAN", "OPEN OFFICE"),
    RoomType.MEETING_ROOM: ("MEETING", "CONFERENCE", "BOARDROOM", "SEMINAR"),
    RoomType.RECEPTION: ("RECEPTION", "WAITING", "FOYER DESK"),
    RoomType.LOBBY: ("LOBBY", "FOYER", "ENTRANCE HALL", "ATRIUM", "ENTRANCE"),
    RoomType.LIFT_SHAFT: ("LIFT", "ELEVATOR", "LIFT SHAFT", "LIFT WELL"),
    RoomType.PLANT_ROOM: ("PLANT", "BOILER", "MECHANICAL", "RISER", "GENERATOR"),
    RoomType.ELECTRICAL_ROOM: ("ELECTRICAL", "ELEC ROOM", "SUBSTATION", "METER ROOM", "DB ROOM"),
    RoomType.SERVER_ROOM: ("SERVER", "COMMS ROOM", "DATA ROOM", " IT ROOM"),
}

# Words that merely qualify a room ("GUEST WC", "MASTER BATH", "ENTRANCE HALL")
# score below any real room noun, so the noun decides the type.
_WEAK_KEYWORDS = frozenset({"MASTER", "GUEST", "FAMILY", "ENTRANCE", "HALL", "UTILITY"})

_WET_ROOMS = frozenset({RoomType.BATHROOM, RoomType.WC, RoomType.KITCHEN, RoomType.PLANT_ROOM})

_VOID_PATTERN = re.compile(
    r"\bVOID\b|OPEN TO BELOW|\bEXTERNAL\b|\bCOURTYARD\b|LIGHT ?WELL")

_AREA_BANDS: tuple[tuple[float, float, tuple[RoomType, ...]], ...] = (
    (0.0, 2.0, (RoomType.WC, RoomType.STORE)),
    (2.0, 5.0, (RoomType.BATHROOM, RoomType.STORE)),
    (5.0, 8.0, (RoomType.BEDROOM, RoomType.STORE)),
    (8.0, 20.0, (RoomType.BEDROOM, RoomType.OFFICE)),
    (20.0, 60.0, (RoomType.LIVING_ROOM, RoomType.OFFICE)),
    (60.0, math.inf, (RoomType.LOBBY, RoomType.OFFICE)),
)


# --------------------------------------------------------------------------- #
# Label matching
# --------------------------------------------------------------------------- #

def _keyword_hit(keyword: str, label: str, padded: str) -> bool:
    core = keyword.strip()
    if len(core) <= 2:  # "WC", "BR": must not sit inside a longer word
        return re.search(rf"(?<![A-Z]){re.escape(core)}(?![A-Z])", label) is not None
    if keyword != core:  # explicit leading/trailing space in the keyword
        return keyword in padded
    return core in label


def match_label(label: str | None) -> tuple[Optional[RoomType], float, list[str]]:
    """Match ``label`` against the keyword map.

    Returns (room_type | None, confidence, evidence).  The keyword with the
    highest specificity wins; a tie between different room types lowers the
    confidence.
    """
    if not label or not label.strip():
        return None, 0.0, []
    norm = re.sub(r"\s+", " ", label.upper()).strip()
    padded = f" {norm} "
    hits: list[tuple[int, RoomType, str]] = []
    for room_type, keywords in KEYWORD_MAP.items():
        for keyword in keywords:
            if _keyword_hit(keyword, norm, padded):
                core = keyword.strip()
                score = 1 if core in _WEAK_KEYWORDS else len(core)
                hits.append((score, room_type, core))
    if not hits:
        return None, 0.0, []
    best = max(score for score, _, _ in hits)
    top = [(t, k) for score, t, k in hits if score == best]
    winners = {t for t, _ in top}
    room_type, keyword = top[0]
    evidence = [f'label "{label}" matched keyword "{keyword}" -> {room_type.value}']
    if len(winners) > 1:
        others = sorted(t.value for t in winners if t is not room_type)
        evidence.append(f"label also matched {', '.join(others)}; kept {room_type.value}")
        return room_type, LABEL_TIE_CONFIDENCE, evidence
    return room_type, LABEL_CONFIDENCE, evidence


# --------------------------------------------------------------------------- #
# Geometry helpers
# --------------------------------------------------------------------------- #

def _boundary_points(boundary: Any) -> list[tuple[float, float]]:
    raw = get_attr(boundary, "polygon", "boundary_polygon", "boundary",
                   "vertices", "points", "coords", "exterior")
    if raw is None:
        return []
    if isinstance(raw, Polygon):
        raw = list(raw.exterior.coords)
    elif hasattr(raw, "exterior"):
        raw = list(raw.exterior.coords)
    points = [p for p in (to_xy(p) for p in raw) if p is not None]
    return points


def _build_polygon(points: list[tuple[float, float]]) -> Optional[Polygon]:
    if len(points) > 1 and points[0] == points[-1]:
        points = points[:-1]
    if len(points) < 3:
        return None
    polygon = Polygon(points)
    return polygon if not polygon.is_empty else None


def _oriented_sides(polygon: Polygon) -> tuple[float, float]:
    """(longest, shortest) side of the minimum rotated bounding rectangle."""
    rect = polygon.minimum_rotated_rectangle
    if not isinstance(rect, Polygon) or rect.is_empty:
        minx, miny, maxx, maxy = polygon.bounds
        sides = (maxx - minx, maxy - miny)
    else:
        c = list(rect.exterior.coords)
        sides = (math.dist(c[0], c[1]), math.dist(c[1], c[2]))
    return max(sides), min(sides)


def _area_candidates(area: float) -> tuple[RoomType, ...]:
    for lo, hi, types in _AREA_BANDS:
        if lo <= area < hi:
            return types
    return ()


def _sheet_labels(raw_sheet: Any) -> list[tuple[Point, str]]:
    """TEXT / MTEXT / ATTRIB entities of the sheet as (point-in-metres, text)."""
    if raw_sheet is None:
        return []
    scale = sheet_scale(raw_sheet)
    labels: list[tuple[Point, str]] = []
    for entity in sheet_entities(raw_sheet):
        if entity_kind(entity) not in {"TEXT", "MTEXT", "ATTRIB"}:
            continue
        position, text = entity_position(entity), text_of(entity)
        if position is None or not text:
            continue
        labels.append((Point(position[0] * scale, position[1] * scale), text))
    return labels


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #

def classify_rooms(room_boundaries: list, raw_sheet) -> list[ClassifiedRoom]:
    """Classify every room boundary; degenerate polygons are skipped with a warning."""
    sheet_labels = _sheet_labels(raw_sheet)
    results: list[ClassifiedRoom] = []

    for index, boundary in enumerate(room_boundaries or []):
        points = _boundary_points(boundary)
        polygon = _build_polygon(points)
        room_id = str(get_attr(boundary, "room_id", "id", "boundary_id")
                      or f"room-{uuid.uuid4().hex[:8]}")
        if polygon is None:
            logger.warning("Skipping room %s (index %d): fewer than 3 distinct vertices",
                           room_id, index)
            continue

        evidence: list[str] = []
        geometry = polygon if polygon.is_valid else make_valid(polygon)
        if not polygon.is_valid:
            evidence.append("polygon was self-intersecting; area taken from repaired geometry")
        floor_area = float(geometry.area)
        perimeter = float(polygon.length)
        if floor_area <= 0.0:
            logger.warning("Skipping room %s: zero area", room_id)
            continue

        declared_area = get_attr(boundary, "area_m2", "area")
        if declared_area is not None:
            try:
                if abs(float(declared_area) - floor_area) > 0.01 * max(floor_area, 1e-9):
                    evidence.append(
                        f"declared area {float(declared_area):.2f} m2 differs from "
                        f"Shapely area {floor_area:.2f} m2; Shapely value used")
            except (TypeError, ValueError):
                pass

        label = get_attr(boundary, "label_text", "label", "name")
        label = str(label).strip() if label not in (None, "") else None
        if label is None and sheet_labels:
            inside = [text for pt, text in sheet_labels if geometry.contains(pt)]
            if inside:
                label = " ".join(inside)
                evidence.append(f'label "{label}" taken from drawing text inside the room')

        room_type, confidence, label_evidence = match_label(label)
        evidence.extend(label_evidence)
        if label and room_type is None:
            evidence.append(f'label "{label}" did not match any room keyword')

        # Supporting signals (computed for every room, decisive only as fallback)
        longest, shortest = _oriented_sides(polygon)
        aspect = longest / shortest if shortest > 1e-9 else math.inf
        corridor_like = aspect > CORRIDOR_ASPECT_RATIO
        candidates = _area_candidates(floor_area)

        if room_type is None and corridor_like:
            room_type, confidence = RoomType.CORRIDOR, ASPECT_CONFIDENCE
            evidence.append(
                f"aspect ratio {aspect:.1f}:1 (> {CORRIDOR_ASPECT_RATIO:.0f}:1) -> corridor")
        elif room_type is not None and corridor_like and room_type is not RoomType.CORRIDOR:
            evidence.append(f"aspect ratio {aspect:.1f}:1 is corridor-like; label takes precedence")
        elif room_type is RoomType.CORRIDOR and corridor_like:
            evidence.append(f"aspect ratio {aspect:.1f}:1 supports corridor")

        if room_type is None:
            if candidates:
                room_type, confidence = candidates[0], AREA_CONFIDENCE
                evidence.append(
                    f"area {floor_area:.2f} m2 suggests "
                    f"{' or '.join(t.value for t in candidates)}; chose {room_type.value}")
            else:
                room_type, confidence = RoomType.UNKNOWN, 0.0
                evidence.append("no label, aspect ratio or area signal")
        elif candidates and room_type is not RoomType.UNKNOWN:
            if room_type in candidates:
                evidence.append(f"area {floor_area:.2f} m2 is consistent with {room_type.value}")
            else:
                evidence.append(
                    f"area {floor_area:.2f} m2 is unusual for {room_type.value} "
                    f"(typical: {', '.join(t.value for t in candidates)})")

        is_void = bool(label and _VOID_PATTERN.search(label.upper()))
        if is_void:
            evidence.append("label marks an external void / opening; no structural slab required")

        coords = [(float(x), float(y)) for x, y in polygon.exterior.coords]
        results.append(ClassifiedRoom(
            room_id=room_id,
            boundary_polygon=coords,
            area_m2=floor_area,
            perimeter_m=perimeter,
            label_text=label,
            room_type=room_type,
            type_confidence=confidence,
            evidence=evidence,
            floor_area_m2=floor_area,
            ceiling_area_m2=floor_area,
            wall_perimeter_m=perimeter,
            is_wet_room=room_type in _WET_ROOMS,
            requires_structural_slab=not is_void,
        ))
    return results
