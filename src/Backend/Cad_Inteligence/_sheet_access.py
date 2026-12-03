"""Tolerant accessors shared by room_classifier and opening_detector.

RawSheet / RawEntity / RoomBoundary / wall_pair objects may be dataclasses,
pydantic models or plain dicts, and geometry may sit directly on the object or
inside a ``geometry`` / ``properties`` style container.  Everything in this
module normalises those shapes into plain floats and tuples so the two
detectors never depend on one specific contract layout.

All coordinates returned by ``sheet_scale``-aware callers are converted to
metres by the caller; nothing here changes units.
"""

from __future__ import annotations

from enum import Enum
import re
from typing import Any, Optional

Point2D = tuple[float, float]

_CONTAINERS = ("geometry", "properties", "props", "attributes", "attribs", "data")
_SCALAR = (str, bytes, int, float, bool, list, tuple)

_UNIT_FACTORS: dict[str, float] = {
    "MM": 0.001, "MILLIMETER": 0.001, "MILLIMETERS": 0.001,
    "MILLIMETRE": 0.001, "MILLIMETRES": 0.001,
    "CM": 0.01, "CENTIMETER": 0.01, "CENTIMETERS": 0.01,
    "CENTIMETRE": 0.01, "CENTIMETRES": 0.01,
    "M": 1.0, "METER": 1.0, "METERS": 1.0, "METRE": 1.0, "METRES": 1.0,
    "IN": 0.0254, "INCH": 0.0254, "INCHES": 0.0254,
    "FT": 0.3048, "FOOT": 0.3048, "FEET": 0.3048,
}
_SCALE_NAMES = (
    "metres_per_unit", "meters_per_unit", "scale_to_metres", "scale_to_meters",
    "to_metres", "to_meters", "unit_scale",
)


def _lookup(src: Any, name: str) -> Any:
    if isinstance(src, dict):
        return src.get(name)
    return getattr(src, name, None)


def plain(value: Any) -> Any:
    """Unwrap Enum members to their value."""
    return value.value if isinstance(value, Enum) else value


def get_attr(obj: Any, *names: str, default: Any = None) -> Any:
    """First non-None value among ``names`` on ``obj`` or its geometry containers."""
    if obj is None:
        return default
    sources = [obj]
    for container in _CONTAINERS:
        inner = _lookup(obj, container)
        if inner is not None and not isinstance(inner, _SCALAR):
            sources.append(inner)
    for src in sources:
        for name in names:
            value = _lookup(src, name)
            if value is not None:
                return value
    return default


def to_float(value: Any, default: Optional[float] = None) -> Optional[float]:
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def to_xy(point: Any) -> Optional[Point2D]:
    """Coerce tuple / list / dict / object-with-xy into an (x, y) float tuple."""
    if point is None:
        return None
    try:
        if isinstance(point, dict):
            return (float(point["x"]), float(point["y"]))
        if hasattr(point, "x") and hasattr(point, "y"):
            return (float(point.x), float(point.y))
        return (float(point[0]), float(point[1]))
    except (KeyError, IndexError, TypeError, ValueError):
        return None


def sheet_entities(sheet: Any) -> list[Any]:
    if sheet is None:
        return []
    if isinstance(sheet, (list, tuple)):
        return list(sheet)
    entities = get_attr(sheet, "entities", "raw_entities")
    return list(entities) if entities else []


def sheet_scale(sheet: Any) -> float:
    """Metres per drawing unit (1.0 when the sheet does not say)."""
    candidates = [sheet, get_attr(sheet, "units", "drawing_units")]
    for holder in candidates:
        if holder is None:
            continue
        for name in _SCALE_NAMES:
            value = get_attr(holder, name)
            if callable(value):
                try:
                    value = value(1.0)
                except TypeError:
                    value = None
            number = None if isinstance(value, bool) else to_float(value)
            if number and number > 0:
                return number
    units = get_attr(sheet, "units", "drawing_units")
    if units is not None:
        for raw in (units, get_attr(units, "value"), get_attr(units, "name")):
            if raw is None:
                continue
            key = str(plain(raw)).strip().upper().split(".")[-1]
            if key in _UNIT_FACTORS:
                return _UNIT_FACTORS[key]
    return 1.0


def entity_kind(entity: Any) -> str:
    raw = get_attr(entity, "entity_type", "type", "kind", "dxftype", "dxf_type", default="")
    return str(plain(raw)).strip().upper()


def entity_id(entity: Any, fallback: str) -> str:
    raw = get_attr(entity, "entity_id", "id", "handle", "uid")
    return str(raw) if raw is not None else fallback


def entity_position(entity: Any) -> Optional[Point2D]:
    point = to_xy(get_attr(
        entity, "insert", "insertion_point", "position", "point", "location", "origin"))
    if point is not None:
        return point
    x, y = to_float(get_attr(entity, "x")), to_float(get_attr(entity, "y"))
    return (x, y) if x is not None and y is not None else None


def line_ends(entity: Any) -> Optional[tuple[Point2D, Point2D]]:
    a = to_xy(get_attr(entity, "start", "start_point", "p1", "begin"))
    b = to_xy(get_attr(entity, "end", "end_point", "p2", "finish"))
    if a is None or b is None:
        pts = get_attr(entity, "points", "vertices")
        if pts is not None and len(pts) >= 2:
            a, b = to_xy(pts[0]), to_xy(pts[1])
    return (a, b) if a is not None and b is not None else None


def arc_params(entity: Any) -> Optional[tuple[Point2D, float, float, float]]:
    """(centre, radius, start_angle_deg, end_angle_deg) or None."""
    centre = to_xy(get_attr(entity, "center", "centre"))
    radius = to_float(get_attr(entity, "radius"))
    a0 = to_float(get_attr(entity, "start_angle", "angle_start"))
    a1 = to_float(get_attr(entity, "end_angle", "angle_end"))
    if centre is None or radius is None or a0 is None or a1 is None:
        return None
    return centre, radius, a0, a1


def block_name(entity: Any) -> str:
    return str(get_attr(entity, "block_name", "name", "block", "block_ref", default="") or "")


def rotation_deg(entity: Any) -> float:
    return to_float(get_attr(entity, "rotation", "angle"), 0.0) or 0.0


def text_of(entity: Any) -> str:
    return clean_text(str(get_attr(entity, "text", "content", "value", "label", default="") or ""))


_MTEXT_CODES = re.compile(r"\\[A-Za-z][^;\\]*;|\\[~LlOoKk]|[{}]")


def clean_text(raw: str) -> str:
    """Strip MTEXT formatting codes and collapse whitespace."""
    text = raw.replace("\\P", " ").replace("\\p", " ").replace("\n", " ")
    text = _MTEXT_CODES.sub("", text)
    return re.sub(r"\s+", " ", text).strip()
