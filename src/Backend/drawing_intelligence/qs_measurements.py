"""
QS Measurements — extract room areas, perimeter lengths, wall lengths,
opening counts from a SpatialDocument.  NRM2 / CESMM3 measurement rules.
No AI / ML.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from .spatial import SpatialDocument, Room, Wall, Opening

# ---------------------------------------------------------------------------
# Data types
# ---------------------------------------------------------------------------

@dataclass
class RoomMeasurement:
    room_id: str
    label: str
    gross_floor_area_m2: float          # polygon area
    perimeter_m: float                  # sum of boundary edge lengths
    net_floor_area_m2: float            # gross minus openings (approximated)
    wall_lengths: dict[str, float]      # wall_id → length (m)
    opening_count: int
    measurement_basis: str = "NRM2"


@dataclass
class WallMeasurement:
    wall_id: str
    length_m: float
    thickness_m: float
    is_structural: bool
    face_area_m2: float                 # length × assumed_storey_height
    assumed_storey_height_m: float = 3.0


@dataclass
class QSMeasurementDocument:
    room_measurements: list[RoomMeasurement]
    wall_measurements: list[WallMeasurement]
    total_gfa_m2: float
    total_wall_length_m: float
    total_structural_wall_length_m: float
    metadata: dict[str, Any] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def _polygon_area(pts: list[tuple[float, float]]) -> float:
    """Shoelace formula."""
    n = len(pts)
    if n < 3:
        return 0.0
    area = 0.0
    for i in range(n):
        j = (i + 1) % n
        area += pts[i][0] * pts[j][1]
        area -= pts[j][0] * pts[i][1]
    return abs(area) / 2.0


def _polygon_perimeter(pts: list[tuple[float, float]]) -> float:
    n = len(pts)
    if n < 2:
        return 0.0
    total = 0.0
    for i in range(n):
        j = (i + 1) % n
        total += math.hypot(pts[j][0] - pts[i][0], pts[j][1] - pts[i][1])
    return total


def _wall_length(wall: Wall) -> float:
    return math.hypot(
        wall.end[0] - wall.start[0],
        wall.end[1] - wall.start[1],
    )


def _walls_inside_room(walls: list[Wall], room: Room,
                        tol: float = 0.5) -> list[Wall]:
    """Return walls whose midpoint lies inside (or very near) the room boundary."""
    if len(room.boundary) < 3:
        return []
    # Quick AABB filter then point-in-polygon
    xs = [p[0] for p in room.boundary]
    ys = [p[1] for p in room.boundary]
    xmin, xmax, ymin, ymax = min(xs), max(xs), min(ys), max(ys)
    result = []
    for w in walls:
        mx = (w.start[0] + w.end[0]) / 2
        my = (w.start[1] + w.end[1]) / 2
        if xmin - tol <= mx <= xmax + tol and ymin - tol <= my <= ymax + tol:
            result.append(w)
    return result


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def measure_from_spatial(spatial: SpatialDocument,
                          storey_height_m: float = 3.0) -> QSMeasurementDocument:
    """
    Derive NRM2-style measurements from a SpatialDocument.

    Measurement rules applied:
    - Gross Floor Area (GFA): polygon area of each room boundary (NRM2 2.1).
    - Net Internal Area: GFA minus wall plan area within room (approx.).
    - Wall length: wall centre-line length.
    - Wall face area: length × storey height (gross, excluding openings).
    - Structural walls billed separately from partitions.
    """
    warnings: list[str] = list(spatial.warnings)
    room_measurements: list[RoomMeasurement] = []
    total_gfa = 0.0

    for room in spatial.rooms:
        gfa = _polygon_area(room.boundary)
        perim = _polygon_perimeter(room.boundary)
        nearby_walls = _walls_inside_room(spatial.walls, room)
        wall_lengths = {w.id: round(_wall_length(w), 4) for w in nearby_walls}
        # Net area: subtract wall plan footprint (length × thickness)
        wall_footprint = sum(
            _wall_length(w) * w.thickness for w in nearby_walls
        )
        net_area = max(gfa - wall_footprint, 0.0)
        openings_in_room = [
            o for o in spatial.openings
            if o.on_wall_id in wall_lengths
        ]
        room_measurements.append(RoomMeasurement(
            room_id=room.id,
            label=room.label or room.id,
            gross_floor_area_m2=round(gfa, 4),
            perimeter_m=round(perim, 4),
            net_floor_area_m2=round(net_area, 4),
            wall_lengths=wall_lengths,
            opening_count=len(openings_in_room),
        ))
        total_gfa += gfa

    wall_measurements: list[WallMeasurement] = []
    for w in spatial.walls:
        L = _wall_length(w)
        wall_measurements.append(WallMeasurement(
            wall_id=w.id,
            length_m=round(L, 4),
            thickness_m=round(w.thickness, 4),
            is_structural=w.is_structural,
            face_area_m2=round(L * storey_height_m, 4),
            assumed_storey_height_m=storey_height_m,
        ))

    total_wall = sum(wm.length_m for wm in wall_measurements)
    total_struct = sum(wm.length_m for wm in wall_measurements if wm.is_structural)

    if not room_measurements:
        warnings.append("No rooms detected; GFA measurement is zero.")
    if not wall_measurements:
        warnings.append("No walls detected; wall length measurement is zero.")

    return QSMeasurementDocument(
        room_measurements=room_measurements,
        wall_measurements=wall_measurements,
        total_gfa_m2=round(total_gfa, 4),
        total_wall_length_m=round(total_wall, 4),
        total_structural_wall_length_m=round(total_struct, 4),
        metadata={
            "room_count": len(room_measurements),
            "wall_count": len(wall_measurements),
            "storey_height_assumed_m": storey_height_m,
            "measurement_standard": "NRM2",
        },
        warnings=warnings,
    )
