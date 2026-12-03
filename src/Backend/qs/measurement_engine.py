"""Spatial measurement engine for SMM7/CSMM quantity takeoff from FundiPulseResult."""

from __future__ import annotations

import math
from typing import Any

from cad_intelligence.spatial.aperture_detector import Aperture
from cad_intelligence.spatial.room_classifier import Room, RoomType


class MeasurementEngine:
    """Computes net wall, floor, roof, and substructure quantities from spatial models."""

    def _edge_key(self, a: tuple[float, float], b: tuple[float, float]) -> tuple[tuple[float, float], tuple[float, float]] | None:
        ra = (round(a[0] / 1000.0, 3), round(a[1] / 1000.0, 3))
        rb = (round(b[0] / 1000.0, 3), round(b[1] / 1000.0, 3))
        if ra == rb:
            return None
        return (ra, rb) if ra <= rb else (rb, ra)

    def _split_perimeters(self, rooms: list[Room]) -> tuple[float, float]:
        """Return (external_perimeter_m, internal_perimeter_m) without double-counting shared walls."""
        counts: dict[Any, int] = {}
        lengths: dict[Any, float] = {}
        for room in rooms:
            pts = list(room.polygon)
            if len(pts) < 3:
                continue
            for i in range(len(pts)):
                a, b = pts[i], pts[(i + 1) % len(pts)]
                key = self._edge_key(a, b)
                if key is None:
                    continue
                counts[key] = counts.get(key, 0) + 1
                lengths[key] = math.hypot((b[0] - a[0]) / 1000.0, (b[1] - a[1]) / 1000.0)
        ext = sum(lengths[k] for k, c in counts.items() if c == 1)
        internal = sum(lengths[k] for k, c in counts.items() if c >= 2)
        return ext, internal

    def external_wall_area(
        self,
        rooms: list[Room],
        apertures: list[Aperture],
        storey_height: float = 3.0,
    ) -> float:
        ext_perim, _ = self._split_perimeters(rooms)
        gross = ext_perim * storey_height
        deduct = 0.0
        for ap in apertures:
            w = float(ap.width_mm) / 1000.0
            h = float(ap.height_mm) / 1000.0 if ap.height_mm else 2.1
            area = w * h
            if area > 0.5:
                deduct += area
        return round(max(0.0, gross - deduct), 2)

    def internal_wall_area(
        self,
        rooms: list[Room],
        storey_height: float = 3.0,
        apertures: list[Aperture] | None = None,
    ) -> float:
        _, internal_perim = self._split_perimeters(rooms)
        gross = internal_perim * storey_height
        deduct = 0.0
        for ap in apertures or []:
            if ap.host_room_id and ap.adjacent_room_id:
                w = float(ap.width_mm) / 1000.0
                h = float(ap.height_mm) / 1000.0 if ap.height_mm else 2.1
                if w * h > 0.5:
                    deduct += w * h
        return round(max(0.0, gross - deduct), 2)

    def floor_area_by_type(self, rooms: list[Room]) -> dict[RoomType, float]:
        totals: dict[RoomType, float] = {}
        for r in rooms:
            rt = r.room_type if isinstance(r.room_type, RoomType) else RoomType(str(r.room_type))
            totals[rt] = round(totals.get(rt, 0.0) + float(r.area_m2), 2)
        return totals

    def roof_area(self, rooms: list[Room], pitch_factor: float = 1.15) -> float:
        footprint = sum(float(r.area_m2) for r in rooms)
        return round(footprint * pitch_factor, 2)

    def excavation_volume(self, rooms: list[Room], depth_m: float = 1.5) -> float:
        footprint = sum(float(r.area_m2) for r in rooms)
        return round(footprint * depth_m, 2)

    def concrete_volume_substructure(self, rooms: list[Room]) -> dict[str, float]:
        ext_perim, _ = self._split_perimeters(rooms)
        footprint = sum(float(r.area_m2) for r in rooms)
        strip_footing = round(ext_perim * 0.6 * 0.3, 2)
        ground_beam = round(ext_perim * 0.3 * 0.4, 2)
        blinding = round(footprint * 0.05, 2)
        return {
            "strip_footing_m3": strip_footing,
            "ground_beam_m3": ground_beam,
            "blinding_m3": blinding,
            "total_m3": round(strip_footing + ground_beam + blinding, 2),
        }
