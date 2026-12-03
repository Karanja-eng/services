"""QS feed: bridge between drawing intelligence and the QS engine.

Turns spatial data (wall pairs, classified rooms, openings, MEP entities)
into NRM2-coded QSMeasurement rows so the BOQ is pre-populated without
manual dimension entry.

The upstream modules (room_classifier, opening_detector, mep_classifier,
storey_detector, spatial) are read through duck typing: attributes are looked
up by name, enums are compared by name, and dict-shaped objects also work.
Their classes are imported for type checking only, so this module has no
import-time dependency on them.
"""

from __future__ import annotations

import logging
import math
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import TYPE_CHECKING, Any, Optional

from shapely.geometry import LineString, Point
from shapely.geometry.base import BaseGeometry

if TYPE_CHECKING:  # pragma: no cover - typing only
    from .mep_classifier import MEPEntity
    from .opening_detector import DetectedOpening
    from .room_classifier import ClassifiedRoom
    from .storey_detector import DetectedStorey

logger = logging.getLogger(__name__)

AUTO_NOTE = "Auto-measured from drawing — verify before submission"
DEFAULT_WALL_HEIGHT_M = 3.0
DEFAULT_OPENING_HEIGHT_M = 2.1
WALL_SNAP_TOLERANCE_M = 0.5
_EPS = 1e-9
_LINEAR_TYPES = ("LineString", "MultiLineString", "LinearRing")
_WALL_GEOM_ATTRS = (
    "centreline",
    "centerline",
    "center_line",
    "centre_line",
    "geometry",
    "line",
)


# ---------------------------------------------------------------------------
# Data model
# ---------------------------------------------------------------------------


@dataclass
class QSDeduction:
    description: str
    quantity: float
    unit: str


@dataclass
class QSMeasurement:
    id: str
    item_code: str  # NRM2 reference e.g. "F10.1.1"
    description: str
    quantity: float  # gross quantity
    unit: str  # "m", "m2", "m3", "nr", "kg"
    deductions: list[QSDeduction]
    net_quantity: float  # quantity after deductions
    source_object_ids: list[str]  # canonical or spatial object IDs
    source_doc_id: str
    storey: Optional[str]
    room_id: Optional[str]
    measurement_basis: str  # "gross", "net", "deducted"
    confidence: float
    notes: Optional[str]


@dataclass
class QSFeedResult:
    project_id: str
    source_doc_id: str
    measurements: list[QSMeasurement]
    summary: dict
    warnings: list[str]
    generated_at: str

    def to_dict(self) -> dict:
        """Plain-dict form, safe for json.dumps."""
        return asdict(self)


# ---------------------------------------------------------------------------
# Duck-typing helpers
# ---------------------------------------------------------------------------


def _get(obj: Any, *names: str, default: Any = None) -> Any:
    """First non-None attribute (or dict key) among `names`."""
    for name in names:
        if isinstance(obj, dict):
            value = obj.get(name)
        else:
            value = getattr(obj, name, None)
        if value is not None:
            return value
    return default


def _norm(value: Any) -> str:
    """Normalise an enum / string to UPPER_SNAKE (enum name, last dotted part)."""
    if value is None:
        return ""
    if isinstance(value, Enum):
        value = value.name
    text = str(value).strip().split(".")[-1]
    return text.upper().replace(" ", "_").replace("-", "_")


def _num(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


_ID_ATTRS = {
    "wall": ("id", "wall_id", "object_id", "uid"),
    "opening": ("id", "opening_id", "object_id", "uid"),
    "room": ("id", "room_id", "object_id", "uid"),
    "mep": ("id", "entity_id", "object_id", "uid"),
}


def _obj_id(obj: Any, prefix: str, index: int) -> str:
    """Object's own id, or a positional fallback like 'wall-0'."""
    value = _get(obj, *_ID_ATTRS[prefix])
    return str(value) if value is not None else f"{prefix}-{index}"


def _warn(warnings: Optional[list[str]], message: str) -> None:
    logger.warning(message)
    if warnings is not None and message not in warnings:
        warnings.append(message)


def _storey_name(storey: Optional["DetectedStorey"]) -> Optional[str]:
    if storey is None:
        return None
    name = _get(storey, "name")
    return str(name) if name is not None else None


def _storey_height(storey: Optional["DetectedStorey"]) -> tuple[float, bool]:
    """(height_m, was_defaulted)."""
    height = _num(_get(storey, "height_m")) if storey is not None else None
    if height is None or height <= 0:
        return DEFAULT_WALL_HEIGHT_M, True
    return height, False


# ---------------------------------------------------------------------------
# Measurement construction (enforces the output invariants)
# ---------------------------------------------------------------------------


def _apply_deductions(
    gross: float, deductions: list[QSDeduction]
) -> tuple[list[QSDeduction], float, bool]:
    """Apply deductions without ever letting them exceed the gross quantity."""
    remaining = gross
    kept: list[QSDeduction] = []
    clamped = False
    for deduction in deductions:
        amount = min(deduction.quantity, remaining)
        if amount < deduction.quantity - _EPS:
            clamped = True
        if amount <= 0:
            continue
        kept.append(QSDeduction(deduction.description, round(amount, 4), deduction.unit))
        remaining -= amount
    return kept, max(remaining, 0.0), clamped


def _make(
    *,
    item_code: str,
    description: str,
    quantity: float,
    unit: str,
    source_doc_id: str,
    source_object_ids: list[str],
    storey: Optional[str],
    room_id: Optional[str] = None,
    deductions: Optional[list[QSDeduction]] = None,
    basis: Optional[str] = None,
    confidence: float = 0.85,
    extra_note: Optional[str] = None,
    warnings: Optional[list[str]] = None,
) -> QSMeasurement:
    if not item_code:
        raise ValueError("item_code must never be empty")
    gross = round(float(quantity), 4)
    kept, net, clamped = _apply_deductions(gross, deductions or [])
    if clamped:
        _warn(
            warnings,
            f"Deductions exceeded gross quantity for '{description}'; capped at gross.",
        )
    net = round(min(net, gross), 4)
    if basis is None:
        basis = "deducted" if kept else "gross"
    notes = f"{extra_note}. {AUTO_NOTE}" if extra_note else AUTO_NOTE
    return QSMeasurement(
        id=str(uuid.uuid4()),
        item_code=item_code,
        description=description,
        quantity=gross,
        unit=unit,
        deductions=kept,
        net_quantity=net,
        source_object_ids=list(dict.fromkeys(source_object_ids)),
        source_doc_id=source_doc_id,
        storey=storey,
        room_id=room_id,
        measurement_basis=basis,
        confidence=round(max(0.0, min(1.0, confidence)), 2),
        notes=notes,
    )


# ---------------------------------------------------------------------------
# Wall helpers
# ---------------------------------------------------------------------------


def _wall_geometry(wall_pair: Any) -> Optional[BaseGeometry]:
    """Centreline geometry of a wall pair (LineString or coordinate sequence)."""
    for name in _WALL_GEOM_ATTRS:
        raw = _get(wall_pair, name)
        if raw is None:
            continue
        if isinstance(raw, BaseGeometry):
            if not raw.is_empty and raw.geom_type in _LINEAR_TYPES:
                return raw
            continue
        try:
            geom = LineString([tuple(point) for point in raw])
        except Exception:  # noqa: BLE001 - any malformed input means "not a line"
            continue
        if not geom.is_empty:
            return geom
    return None


def _wall_length(wall_pair: Any) -> Optional[float]:
    geom = _wall_geometry(wall_pair)
    length = _num(geom.length) if geom is not None else _num(_get(wall_pair, "length_m"))
    if length is None or length <= 0:
        return None
    return length


@dataclass
class _WallClass:
    structural: bool
    external: bool
    external_known: bool
    reinforced: bool


def _classify_wall(wall_pair: Any) -> _WallClass:
    wall_type = _norm(_get(wall_pair, "wall_type", "classification", "kind"))

    structural_flag = _get(wall_pair, "is_structural")
    if structural_flag is not None:
        structural = bool(structural_flag)
    else:
        structural = "STRUCTURAL" in wall_type and "NON" not in wall_type

    external_flag = _get(wall_pair, "is_external", "is_exterior")
    if external_flag is not None:
        external, known = bool(external_flag), True
    elif wall_type:
        external, known = ("EXTERNAL" in wall_type or "EXTERIOR" in wall_type), True
    else:
        external, known = False, False

    material_tokens = set(_norm(_get(wall_pair, "material")).split("_"))
    reinforced = bool(_get(wall_pair, "is_rc", default=False)) or bool(
        material_tokens & {"RC", "CONCRETE", "REINFORCED"}
    )
    return _WallClass(structural, external, known, reinforced)


def _opening_width(opening: Any) -> Optional[float]:
    width = _num(_get(opening, "width_m"))
    return width if width is not None and width > 0 else None


def _opening_height(opening: Any) -> tuple[float, bool]:
    """(height_m, was_defaulted)."""
    height = _num(_get(opening, "height_m"))
    if height is None or height <= 0:
        return DEFAULT_OPENING_HEIGHT_M, True
    return height, False


def _opening_point(opening: Any) -> Optional[Point]:
    raw = _get(opening, "position", "location", "centre", "center", "centroid", "point")
    if isinstance(raw, BaseGeometry):
        return raw.centroid if not raw.is_empty else None
    if raw is not None:
        try:
            coords = list(raw)
            x, y = _num(coords[0]), _num(coords[1])
            if x is not None and y is not None:
                return Point(x, y)
        except Exception:  # noqa: BLE001
            pass
    x = _num(_get(opening, "x", "center_x", "centre_x"))
    y = _num(_get(opening, "y", "center_y", "centre_y"))
    if x is not None and y is not None:
        return Point(x, y)
    return None


def _assign_openings(
    wall_pairs: list, openings: list, warnings: Optional[list[str]]
) -> dict[int, list[tuple[int, Any]]]:
    """Assign each opening to at most one wall.

    Preference order: explicit host wall id on the opening, then the nearest
    wall centreline within WALL_SNAP_TOLERANCE_M of the opening position.
    """
    assignment: dict[int, list[tuple[int, Any]]] = {}
    if not wall_pairs or not openings:
        return assignment

    id_to_index = {_obj_id(wp, "wall", i): i for i, wp in enumerate(wall_pairs)}
    geometries = [_wall_geometry(wp) for wp in wall_pairs]
    unmatched = 0
    invalid = 0

    for o_index, opening in enumerate(openings):
        if _opening_width(opening) is None:
            invalid += 1
            continue
        index: Optional[int] = None
        host = _get(opening, "wall_id", "host_wall_id", "wall_pair_id", "host_id")
        if host is not None:
            index = id_to_index.get(str(host))
        if index is None:
            point = _opening_point(opening)
            if point is not None:
                best = WALL_SNAP_TOLERANCE_M
                for i, geom in enumerate(geometries):
                    if geom is None:
                        continue
                    distance = geom.distance(point)
                    if distance <= best:
                        best, index = distance, i
        if index is None:
            unmatched += 1
        else:
            assignment.setdefault(index, []).append((o_index, opening))

    if invalid:
        _warn(warnings, f"{invalid} opening(s) have no valid width and were ignored for wall deductions.")
    if unmatched:
        _warn(
            warnings,
            f"{unmatched} opening(s) could not be matched to a wall and were not deducted from wall areas.",
        )
    return assignment


# ---------------------------------------------------------------------------
# FUNCTION 1: walls
# ---------------------------------------------------------------------------


def extract_wall_measurements(
    wall_pairs: list,
    classified_rooms: list["ClassifiedRoom"],
    openings: list["DetectedOpening"],
    storey: Optional["DetectedStorey"],
    source_doc_id: str,
    warnings: Optional[list[str]] = None,
) -> list[QSMeasurement]:
    """Wall face areas (net of openings), RC reinforcement and lintels.

    `classified_rooms` is accepted for interface symmetry with the other
    extractors; walls are not room-specific so it does not change the result.
    """
    measurements: list[QSMeasurement] = []
    if not wall_pairs:
        return measurements

    height, height_defaulted = _storey_height(storey)
    if height_defaulted:
        _warn(
            warnings,
            f"No storey height available; walls measured at default {DEFAULT_WALL_HEIGHT_M:.1f}m.",
        )
    storey_name = _storey_name(storey)
    assignment = _assign_openings(wall_pairs, openings or [], warnings)

    for index, wall_pair in enumerate(wall_pairs):
        length = _wall_length(wall_pair)
        wall_id = _obj_id(wall_pair, "wall", index)
        if length is None:
            _warn(warnings, f"Wall '{wall_id}' has no usable centreline length and was skipped.")
            continue

        wall_class = _classify_wall(wall_pair)
        gross_area = length * height

        deductions: list[QSDeduction] = []
        opening_ids: list[str] = []
        height_guessed = False
        for o_index, opening in assignment.get(index, []):
            width = _opening_width(opening)
            if width is None:  # already filtered; defensive
                continue
            o_height, guessed = _opening_height(opening)
            height_guessed = height_guessed or guessed
            kind = _norm(_get(opening, "opening_type")) or "OPENING"
            deductions.append(
                QSDeduction(
                    description=f"{kind.replace('_', ' ').title()} {width * 1000:.0f}mm",
                    quantity=width * o_height,
                    unit="m2",
                )
            )
            opening_ids.append(_obj_id(opening, "opening", o_index))

        if wall_class.structural and wall_class.external:
            code, label = "F10.1.1", "Brick/block walling, external"
        elif wall_class.structural:
            code, label = "F10.2.1", "Brick/block walling, internal structural"
        else:
            code, label = "F10.3.1", "Brick/block partition walling"

        extras: list[str] = []
        if wall_class.structural and not wall_class.external_known:
            extras.append("External/internal status not in source data; measured as internal")
        if height_guessed:
            extras.append(f"Opening height defaulted to {DEFAULT_OPENING_HEIGHT_M:.1f}m")
        confidence = 0.85
        if height_defaulted:
            confidence -= 0.1
        if height_guessed:
            confidence -= 0.1
        if wall_class.structural and not wall_class.external_known:
            confidence -= 0.1

        source_ids = [wall_id] + opening_ids
        wall_measurement = _make(
            item_code=code,
            description=f"{label}, {length:.2f}m long x {height:.2f}m high",
            quantity=gross_area,
            unit="m2",
            deductions=deductions,
            source_doc_id=source_doc_id,
            source_object_ids=source_ids,
            storey=storey_name,
            confidence=confidence,
            extra_note="; ".join(extras) if extras else None,
            warnings=warnings,
        )
        measurements.append(wall_measurement)

        if wall_class.structural and wall_class.reinforced and wall_measurement.net_quantity > 0:
            measurements.append(
                _make(
                    item_code="F30.1.1",
                    description="Reinforcement to masonry (RC wall), measured on net wall face area",
                    quantity=wall_measurement.net_quantity,
                    unit="m2",
                    source_doc_id=source_doc_id,
                    source_object_ids=source_ids,
                    storey=storey_name,
                    basis="net",
                    confidence=confidence - 0.05,
                    warnings=warnings,
                )
            )

        if wall_class.structural:
            for o_index, opening in assignment.get(index, []):
                width = _opening_width(opening)
                if width is None:
                    continue
                measurements.append(
                    _make(
                        item_code="G20.1.1",
                        description="Lintel",
                        quantity=1,
                        unit="nr",
                        source_doc_id=source_doc_id,
                        source_object_ids=[wall_id, _obj_id(opening, "opening", o_index)],
                        storey=storey_name,
                        basis="net",
                        confidence=0.8,
                        extra_note=f"Lintel for {width * 1000:.0f}mm opening",
                        warnings=warnings,
                    )
                )
    return measurements


# ---------------------------------------------------------------------------
# FUNCTION 2: floors, ceilings, wall finishes
# ---------------------------------------------------------------------------

_FLOOR_FINISH_BY_TYPE: dict[str, tuple[str, str]] = {
    "BEDROOM": ("M10.1", "Carpet/timber floor finishes"),
    "LIVING_ROOM": ("M10.1", "Carpet/timber floor finishes"),
    "KITCHEN": ("M10.2", "Ceramic tile floor finishes"),
    "WC": ("M10.2", "Ceramic tile floor finishes"),
    "BATHROOM": ("M10.2", "Ceramic tile floor finishes"),
    "OFFICE": ("M10.3", "Vinyl/carpet tile floor finishes"),
    "CORRIDOR": ("M10.3", "Vinyl/carpet tile floor finishes"),
}
_FLOOR_FINISH_OTHER = ("M10.9", "Floor finishes, unspecified")


def _room_openings(room: Any, room_id: str, openings: list) -> list[Any]:
    """Openings assigned to a room: on the room itself, or by room reference."""
    found: list[Any] = []
    seen: set[int] = set()

    def add(opening: Any) -> None:
        if id(opening) not in seen:
            seen.add(id(opening))
            found.append(opening)

    for opening in _get(room, "openings", default=[]) or []:
        add(opening)

    opening_ids = {str(v) for v in (_get(room, "opening_ids", default=[]) or [])}
    for index, opening in enumerate(openings):
        if opening_ids and _obj_id(opening, "opening", index) in opening_ids:
            add(opening)
            continue
        refs: list[Any] = []
        single = _get(opening, "room_id")
        if single is not None:
            refs.append(single)
        for name in ("room_ids", "connected_room_ids", "adjacent_room_ids"):
            refs.extend(_get(opening, name, default=[]) or [])
        if room_id in {str(r) for r in refs}:
            add(opening)
    return [o for o in found if _opening_width(o) is not None]


def extract_floor_areas(
    classified_rooms: list["ClassifiedRoom"],
    storey: Optional["DetectedStorey"],
    source_doc_id: str,
    openings: Optional[list["DetectedOpening"]] = None,
    warnings: Optional[list[str]] = None,
) -> list[QSMeasurement]:
    """Floor slab, floor finish, ceiling finish and wall finish per room.

    `openings` is an optional extra: openings can also be attached to the room
    objects themselves. Either way, openings assigned to a room are deducted
    from that room's wall finish.
    """
    measurements: list[QSMeasurement] = []
    if not classified_rooms:
        return measurements

    height, height_defaulted = _storey_height(storey)
    if height_defaulted:
        _warn(
            warnings,
            f"No storey height available; wall finishes measured at default {DEFAULT_WALL_HEIGHT_M:.1f}m.",
        )
    storey_name = _storey_name(storey)
    all_openings = list(openings or [])
    global_index = {id(o): i for i, o in enumerate(all_openings)}

    for index, room in enumerate(classified_rooms):
        room_id = _obj_id(room, "room", index)
        room_type = _norm(_get(room, "room_type"))
        room_label = room_type.replace("_", " ").title() if room_type else "Room"

        floor_area = _num(_get(room, "floor_area_m2", "area_m2"))
        if floor_area is None or floor_area <= 0:
            _warn(warnings, f"Room '{room_id}' has no usable area; floor and ceiling items skipped.")
        else:
            measurements.append(
                _make(
                    item_code="E10.4.1",
                    description=f"In-situ RC floor slab — {room_label}",
                    quantity=floor_area,
                    unit="m2",
                    source_doc_id=source_doc_id,
                    source_object_ids=[room_id],
                    storey=storey_name,
                    room_id=room_id,
                    basis="net",
                    confidence=0.85,
                    warnings=warnings,
                )
            )
            code, label = _FLOOR_FINISH_BY_TYPE.get(room_type, _FLOOR_FINISH_OTHER)
            measurements.append(
                _make(
                    item_code=code,
                    description=f"{label} — {room_label}",
                    quantity=floor_area,
                    unit="m2",
                    source_doc_id=source_doc_id,
                    source_object_ids=[room_id],
                    storey=storey_name,
                    room_id=room_id,
                    basis="net",
                    confidence=0.85 if room_type in _FLOOR_FINISH_BY_TYPE else 0.6,
                    warnings=warnings,
                )
            )
            ceiling_area = _num(_get(room, "ceiling_area_m2"))
            if ceiling_area is None or ceiling_area <= 0:
                ceiling_area = floor_area
            measurements.append(
                _make(
                    item_code="M30.1",
                    description=f"Plasterboard ceiling — {room_label}",
                    quantity=ceiling_area,
                    unit="m2",
                    source_doc_id=source_doc_id,
                    source_object_ids=[room_id],
                    storey=storey_name,
                    room_id=room_id,
                    basis="net",
                    confidence=0.85,
                    warnings=warnings,
                )
            )

        perimeter = _num(_get(room, "wall_perimeter_m", "perimeter_m"))
        if perimeter is None or perimeter <= 0:
            _warn(warnings, f"Room '{room_id}' has no usable perimeter; wall finish skipped.")
            continue

        deductions: list[QSDeduction] = []
        opening_ids: list[str] = []
        height_guessed = False
        for local_index, opening in enumerate(_room_openings(room, room_id, all_openings)):
            o_index = global_index.get(id(opening), local_index)
            width = _opening_width(opening)
            if width is None:
                continue
            o_height, guessed = _opening_height(opening)
            height_guessed = height_guessed or guessed
            kind = _norm(_get(opening, "opening_type")) or "OPENING"
            deductions.append(
                QSDeduction(
                    description=f"{kind.replace('_', ' ').title()} {width * 1000:.0f}mm",
                    quantity=width * o_height,
                    unit="m2",
                )
            )
            opening_ids.append(_obj_id(opening, "opening", o_index))

        confidence = 0.8 - (0.1 if height_defaulted else 0.0) - (0.05 if height_guessed else 0.0)
        measurements.append(
            _make(
                item_code="M20.1",
                description=f"Plaster and paint to walls — {room_label}",
                quantity=perimeter * height,
                unit="m2",
                deductions=deductions,
                source_doc_id=source_doc_id,
                source_object_ids=[room_id] + opening_ids,
                storey=storey_name,
                room_id=room_id,
                confidence=confidence,
                extra_note=(
                    f"Opening height defaulted to {DEFAULT_OPENING_HEIGHT_M:.1f}m"
                    if height_guessed
                    else None
                ),
                warnings=warnings,
            )
        )
    return measurements


# ---------------------------------------------------------------------------
# FUNCTION 3: opening schedule
# ---------------------------------------------------------------------------


def _opening_group(opening: Any) -> Optional[tuple[str, str]]:
    """(NRM2 code, description) for an opening, or None if unclassifiable."""
    kind = _norm(_get(opening, "opening_type"))
    width = _opening_width(opening)
    if width is None or not kind:
        return None
    if "WINDOW" in kind:
        if width < 1.0 - _EPS:
            return "L10.1.1", "Window <1000mm"
        if width <= 1.5 + _EPS:
            return "L10.1.2", "Window 1000-1500mm"
        return "L10.1.3", "Window >1500mm"
    if kind.startswith("DOOR"):
        if "DOUBLE" in kind:
            return "L20.2.1", "Double door"
        if "SLIDING" in kind:
            return "L20.3.1", "Sliding door"
        if width <= 1.0 + _EPS:
            return "L20.1.1", "Single door 900mm"
        return "L20.1.2", "Single door 1050mm+"
    return None


def extract_opening_schedule(
    openings: list["DetectedOpening"],
    source_doc_id: str,
    warnings: Optional[list[str]] = None,
) -> list[QSMeasurement]:
    """Door and window counts grouped by type and width bracket."""
    groups: dict[str, tuple[str, list[str]]] = {}
    skipped = 0
    for index, opening in enumerate(openings or []):
        group = _opening_group(opening)
        if group is None:
            skipped += 1
            continue
        code, description = group
        groups.setdefault(code, (description, []))[1].append(_obj_id(opening, "opening", index))
    if skipped:
        _warn(
            warnings,
            f"{skipped} opening(s) had an unrecognised type or no valid width and were left out of the schedule.",
        )

    measurements: list[QSMeasurement] = []
    for code in sorted(groups):
        description, ids = groups[code]
        measurements.append(
            _make(
                item_code=code,
                description=description,
                quantity=len(ids),
                unit="nr",
                source_doc_id=source_doc_id,
                source_object_ids=ids,
                storey=None,
                basis="net",
                confidence=0.9,
                warnings=warnings,
            )
        )
    return measurements


# ---------------------------------------------------------------------------
# FUNCTION 4: MEP schedule
# ---------------------------------------------------------------------------

_MEP_COUNT_ITEMS: dict[str, tuple[str, str]] = {
    "LIGHT_FITTING": ("V20.1", "Light fittings"),
    "SOCKET_OUTLET": ("V21.1", "Socket outlets"),
    "DISTRIBUTION_BOARD": ("V40.1", "Distribution boards"),
    "CONSUMER_UNIT": ("V40.2", "Consumer units"),
    "WC_PAN": ("R10.1", "WC pans"),
    "WASH_BASIN": ("R10.2", "Wash basins"),
    "BATH": ("R10.3", "Baths"),
    "SHOWER": ("R10.4", "Showers"),
    "SINK": ("R10.5", "Sinks"),
    "URINAL": ("R10.6", "Urinals"),
    "WATER_HEATER": ("R10.7", "Water heaters"),
    "SPRINKLER_HEAD": ("P30.1", "Sprinkler heads"),
    "SMOKE_DETECTOR": ("P30.2", "Smoke detectors"),
    "CALL_POINT": ("P30.3", "Manual call points"),
}
_MEP_LENGTH_ITEMS: dict[str, tuple[str, str]] = {
    "SOIL_PIPE": ("R11.1", "Soil pipe"),
    "WASTE_PIPE": ("R11.2", "Waste pipe"),
    "COLD_WATER_PIPE": ("Y10.1", "Cold water pipe"),
    "HOT_WATER_PIPE": ("Y10.2", "Hot water pipe"),
}


def extract_mep_schedule(
    mep_entities: list["MEPEntity"],
    source_doc_id: str,
    warnings: Optional[list[str]] = None,
) -> list[QSMeasurement]:
    """Fixture counts and pipe-run lengths grouped by MEP type.

    Light fittings are further split by room type when entities carry one.
    """
    count_groups: dict[tuple[str, str], list[tuple[float, str]]] = {}
    length_groups: dict[str, list[tuple[float, str]]] = {}
    unknown = 0
    bad_length = 0

    for index, entity in enumerate(mep_entities or []):
        mep_type = _norm(_get(entity, "mep_type"))
        entity_id = _obj_id(entity, "mep", index)
        if mep_type in _MEP_LENGTH_ITEMS:
            length = _num(_get(entity, "length_m"))
            if length is None or length <= 0:
                bad_length += 1
                continue
            length_groups.setdefault(mep_type, []).append((length, entity_id))
        elif mep_type in _MEP_COUNT_ITEMS:
            count = _num(_get(entity, "count"))
            if count is None:
                count = 1.0
            if count <= 0:
                continue
            room_type = _norm(_get(entity, "room_type")) if mep_type == "LIGHT_FITTING" else ""
            count_groups.setdefault((mep_type, room_type), []).append((count, entity_id))
        else:
            unknown += 1

    if unknown:
        _warn(warnings, f"{unknown} MEP entit(ies) had an unrecognised type and were left out of the schedule.")
    if bad_length:
        _warn(warnings, f"{bad_length} pipe entit(ies) had no usable length and were left out of the schedule.")

    measurements: list[QSMeasurement] = []
    for (mep_type, room_type), rows in sorted(count_groups.items()):
        code, label = _MEP_COUNT_ITEMS[mep_type]
        description = label
        if room_type:
            description = f"{label} — {room_type.replace('_', ' ').title()}"
        measurements.append(
            _make(
                item_code=code,
                description=description,
                quantity=sum(count for count, _ in rows),
                unit="nr",
                source_doc_id=source_doc_id,
                source_object_ids=[entity_id for _, entity_id in rows],
                storey=None,
                basis="net",
                confidence=0.85,
                warnings=warnings,
            )
        )
    for mep_type, rows in sorted(length_groups.items()):
        code, label = _MEP_LENGTH_ITEMS[mep_type]
        measurements.append(
            _make(
                item_code=code,
                description=f"{label}, total run length",
                quantity=sum(length for length, _ in rows),
                unit="m",
                source_doc_id=source_doc_id,
                source_object_ids=[entity_id for _, entity_id in rows],
                storey=None,
                basis="net",
                confidence=0.8,
                warnings=warnings,
            )
        )
    return measurements


# ---------------------------------------------------------------------------
# FUNCTION 5: master
# ---------------------------------------------------------------------------


def _wall_length_summary(wall_pairs: list) -> tuple[float, float, float]:
    """(total, structural, partition) centreline length in metres."""
    total = structural = partition = 0.0
    for wall_pair in wall_pairs or []:
        length = _wall_length(wall_pair)
        if length is None:
            continue
        total += length
        if _classify_wall(wall_pair).structural:
            structural += length
        else:
            partition += length
    return total, structural, partition


def _canonical_map(canonical_objects: list) -> dict[str, str]:
    """Map spatial object ids to canonical object ids where the link is known."""
    mapping: dict[str, str] = {}
    for obj in canonical_objects or []:
        canonical_id = _get(obj, "canonical_id", "id", "object_id")
        if canonical_id is None:
            continue
        sources = _get(
            obj,
            "source_object_ids",
            "source_ids",
            "spatial_ids",
            "spatial_id",
            "source_id",
            default=[],
        )
        if isinstance(sources, (str, int)):
            sources = [sources]
        try:
            for source in sources:
                mapping[str(source)] = str(canonical_id)
        except TypeError:
            continue
    return mapping


def _sum_qty(measurements: list[QSMeasurement], prefix: str) -> float:
    return sum(m.quantity for m in measurements if m.item_code.startswith(prefix))


def generate_qs_feed(
    wall_pairs: list,
    classified_rooms: list["ClassifiedRoom"],
    openings: list["DetectedOpening"],
    mep_entities: list["MEPEntity"],
    canonical_objects: list,
    storey: Optional["DetectedStorey"],
    project_id: str,
    source_doc_id: str,
) -> QSFeedResult:
    """Run all four extractors and aggregate into a QSFeedResult."""
    wall_pairs = wall_pairs or []
    classified_rooms = classified_rooms or []
    openings = openings or []
    mep_entities = mep_entities or []
    warnings: list[str] = []

    measurements: list[QSMeasurement] = []
    measurements += extract_wall_measurements(
        wall_pairs, classified_rooms, openings, storey, source_doc_id, warnings=warnings
    )
    measurements += extract_floor_areas(
        classified_rooms, storey, source_doc_id, openings=openings, warnings=warnings
    )
    measurements += extract_opening_schedule(openings, source_doc_id, warnings=warnings)
    measurements += extract_mep_schedule(mep_entities, source_doc_id, warnings=warnings)

    mapping = _canonical_map(canonical_objects)
    if mapping:
        for measurement in measurements:
            measurement.source_object_ids = list(
                dict.fromkeys(mapping.get(i, i) for i in measurement.source_object_ids)
            )

    if not measurements:
        _warn(warnings, "No measurable input data was supplied; no quantities generated.")

    total_wall, structural_wall, partition_wall = _wall_length_summary(wall_pairs)
    summary = {
        "total_floor_area_m2": round(_sum_qty(measurements, "E10.4.1"), 4),
        "total_wall_length_m": round(total_wall, 4),
        "structural_wall_m": round(structural_wall, 4),
        "partition_wall_m": round(partition_wall, 4),
        "door_count": int(round(_sum_qty(measurements, "L20."))),
        "window_count": int(round(_sum_qty(measurements, "L10."))),
        "light_fitting_count": int(round(_sum_qty(measurements, "V20.1"))),
        "socket_outlet_count": int(round(_sum_qty(measurements, "V21.1"))),
        "wc_pan_count": int(round(_sum_qty(measurements, "R10.1"))),
        "total_measurement_items": len(measurements),
    }

    return QSFeedResult(
        project_id=str(project_id),
        source_doc_id=str(source_doc_id),
        measurements=measurements,
        summary=summary,
        warnings=warnings,
        generated_at=datetime.now(timezone.utc).isoformat(),
    )
