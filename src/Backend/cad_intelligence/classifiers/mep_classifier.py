"""MEP entity classification for Fundi Studio drawing intelligence.

Classifies raw DXF entities into MEP (electrical, plumbing, mechanical, fire)
entities using three strategies:

1. Block INSERT name matching          (confidence 0.90)
2. Layer name matching                 (confidence 0.65)
3. Room assignment via Shapely         (spatial containment)

BS 7671 / fire-strategy rule-based warnings are then generated. Warnings only
flag items for review; they never reclassify an entity.

All output coordinates and lengths are in metres. Room boundary polygons are
expected to already be in metres.
"""
from __future__ import annotations

import math
import re
import uuid
from collections import Counter
from dataclasses import asdict, dataclass, field
from enum import Enum
from typing import Any, Optional

from shapely.geometry import LineString, Point, Polygon

__all__ = [
    "MEPDiscipline",
    "MEPEntityType",
    "MEPEntity",
    "MEPClassificationResult",
    "classify_mep_entities",
    "result_to_dict",
]


# --------------------------------------------------------------------------- #
# Public types
# --------------------------------------------------------------------------- #
class MEPDiscipline(str, Enum):
    ELECTRICAL = "electrical"
    PLUMBING = "plumbing"
    MECHANICAL = "mechanical"
    FIRE = "fire"
    DATA = "data"


class MEPEntityType(str, Enum):
    # Electrical
    LIGHT_FITTING = "light_fitting"
    SOCKET_OUTLET = "socket_outlet"
    SWITCH = "switch"
    DISTRIBUTION_BOARD = "distribution_board"
    CONSUMER_UNIT = "consumer_unit"
    ISOLATOR = "isolator"
    CABLE_TRAY = "cable_tray"
    CONDUIT_RUN = "conduit_run"
    # Plumbing
    WC_PAN = "wc_pan"
    WASH_BASIN = "wash_basin"
    BATH = "bath"
    SHOWER = "shower"
    SINK = "sink"
    URINAL = "urinal"
    WATER_HEATER = "water_heater"
    SOIL_PIPE = "soil_pipe"
    WASTE_PIPE = "waste_pipe"
    COLD_WATER_PIPE = "cold_water_pipe"
    HOT_WATER_PIPE = "hot_water_pipe"
    STOPCOCK = "stopcock"
    # Mechanical
    RADIATOR = "radiator"
    FAN_COIL_UNIT = "fan_coil_unit"
    AIR_HANDLING_UNIT = "air_handling_unit"
    GRILLE_SUPPLY = "grille_supply"
    GRILLE_EXTRACT = "grille_extract"
    DUCT_SUPPLY = "duct_supply"
    DUCT_EXTRACT = "duct_extract"
    # Fire
    SPRINKLER_HEAD = "sprinkler_head"
    SMOKE_DETECTOR = "smoke_detector"
    HEAT_DETECTOR = "heat_detector"
    CALL_POINT = "call_point"
    FIRE_EXTINGUISHER = "fire_extinguisher"


@dataclass
class MEPEntity:
    entity_id: str
    mep_type: MEPEntityType
    discipline: MEPDiscipline
    position: dict               # {"x": float, "y": float} in metres
    room_id: Optional[str]       # which classified room contains this entity
    geometry: dict               # bounding box or path
    attributes: dict             # block attributes: circuit_ref, rating, etc.
    source_refs: list[str]       # original DXF entity IDs
    confidence: float
    evidence: list[str]
    count: int                   # always 1 per entity
    unit: str                    # "nr" for fixtures, "m" for pipe/duct runs
    length_m: Optional[float]    # for pipe, duct, cable runs


@dataclass
class MEPClassificationResult:
    entities: list[MEPEntity]
    by_discipline: dict[str, list[MEPEntity]]
    warnings: list[str]
    summary: dict                # counts by type


# --------------------------------------------------------------------------- #
# Lookup tables
# --------------------------------------------------------------------------- #
ELECTRICAL_BLOCKS = {
    "LIGHT": (MEPEntityType.LIGHT_FITTING, MEPDiscipline.ELECTRICAL),
    "LAMP": (MEPEntityType.LIGHT_FITTING, MEPDiscipline.ELECTRICAL),
    "DOWNLIGHT": (MEPEntityType.LIGHT_FITTING, MEPDiscipline.ELECTRICAL),
    "BATTEN": (MEPEntityType.LIGHT_FITTING, MEPDiscipline.ELECTRICAL),
    "FLUORESCENT": (MEPEntityType.LIGHT_FITTING, MEPDiscipline.ELECTRICAL),
    "SPOT": (MEPEntityType.LIGHT_FITTING, MEPDiscipline.ELECTRICAL),
    "SOCKET": (MEPEntityType.SOCKET_OUTLET, MEPDiscipline.ELECTRICAL),
    "GPO": (MEPEntityType.SOCKET_OUTLET, MEPDiscipline.ELECTRICAL),
    "OUTLET": (MEPEntityType.SOCKET_OUTLET, MEPDiscipline.ELECTRICAL),
    "PLUG": (MEPEntityType.SOCKET_OUTLET, MEPDiscipline.ELECTRICAL),
    "SWITCH": (MEPEntityType.SWITCH, MEPDiscipline.ELECTRICAL),
    "SW": (MEPEntityType.SWITCH, MEPDiscipline.ELECTRICAL),
    "DB": (MEPEntityType.DISTRIBUTION_BOARD, MEPDiscipline.ELECTRICAL),
    "MDB": (MEPEntityType.DISTRIBUTION_BOARD, MEPDiscipline.ELECTRICAL),
    "BOARD": (MEPEntityType.DISTRIBUTION_BOARD, MEPDiscipline.ELECTRICAL),
    "CU": (MEPEntityType.CONSUMER_UNIT, MEPDiscipline.ELECTRICAL),
    "ISOLATOR": (MEPEntityType.ISOLATOR, MEPDiscipline.ELECTRICAL),
}

PLUMBING_BLOCKS = {
    "WC": (MEPEntityType.WC_PAN, MEPDiscipline.PLUMBING),
    "TOILET": (MEPEntityType.WC_PAN, MEPDiscipline.PLUMBING),
    "PAN": (MEPEntityType.WC_PAN, MEPDiscipline.PLUMBING),
    "BASIN": (MEPEntityType.WASH_BASIN, MEPDiscipline.PLUMBING),
    "WHB": (MEPEntityType.WASH_BASIN, MEPDiscipline.PLUMBING),
    "SINK": (MEPEntityType.SINK, MEPDiscipline.PLUMBING),
    "BATH": (MEPEntityType.BATH, MEPDiscipline.PLUMBING),
    "SHOWER": (MEPEntityType.SHOWER, MEPDiscipline.PLUMBING),
    "URINAL": (MEPEntityType.URINAL, MEPDiscipline.PLUMBING),
    "HWC": (MEPEntityType.WATER_HEATER, MEPDiscipline.PLUMBING),
    "CALORIFIER": (MEPEntityType.WATER_HEATER, MEPDiscipline.PLUMBING),
    "STOPCOCK": (MEPEntityType.STOPCOCK, MEPDiscipline.PLUMBING),
}

MECHANICAL_BLOCKS = {
    "RAD": (MEPEntityType.RADIATOR, MEPDiscipline.MECHANICAL),
    "RADIATOR": (MEPEntityType.RADIATOR, MEPDiscipline.MECHANICAL),
    "FCU": (MEPEntityType.FAN_COIL_UNIT, MEPDiscipline.MECHANICAL),
    "AHU": (MEPEntityType.AIR_HANDLING_UNIT, MEPDiscipline.MECHANICAL),
    "GRILLE": (MEPEntityType.GRILLE_SUPPLY, MEPDiscipline.MECHANICAL),
    "DIFFUSER": (MEPEntityType.GRILLE_SUPPLY, MEPDiscipline.MECHANICAL),
    "EXTRACT": (MEPEntityType.GRILLE_EXTRACT, MEPDiscipline.MECHANICAL),
}

FIRE_BLOCKS = {
    "SPRINKLER": (MEPEntityType.SPRINKLER_HEAD, MEPDiscipline.FIRE),
    "SPK": (MEPEntityType.SPRINKLER_HEAD, MEPDiscipline.FIRE),
    "SMOKE": (MEPEntityType.SMOKE_DETECTOR, MEPDiscipline.FIRE),
    "SD": (MEPEntityType.SMOKE_DETECTOR, MEPDiscipline.FIRE),
    "HEAT": (MEPEntityType.HEAT_DETECTOR, MEPDiscipline.FIRE),
    "CALL": (MEPEntityType.CALL_POINT, MEPDiscipline.FIRE),
    "MCP": (MEPEntityType.CALL_POINT, MEPDiscipline.FIRE),
    "EXTINGUISHER": (MEPEntityType.FIRE_EXTINGUISHER, MEPDiscipline.FIRE),
}

_BLOCK_TABLES: dict[MEPDiscipline, dict[str, tuple[MEPEntityType, MEPDiscipline]]] = {
    MEPDiscipline.ELECTRICAL: ELECTRICAL_BLOCKS,
    MEPDiscipline.PLUMBING: PLUMBING_BLOCKS,
    MEPDiscipline.MECHANICAL: MECHANICAL_BLOCKS,
    MEPDiscipline.FIRE: FIRE_BLOCKS,
}

ELECTRICAL_LAYERS = ["E-LIGHT", "E-POWER", "ELEC", "ELECTRICAL", "LIGHTING", "POWER", "E-SOCKET"]
PLUMBING_LAYERS = ["SOIL", "WASTE", "DRAIN", "P-PIPE", "PLUMB", "SANITARY", "WATER"]
MECHANICAL_LAYERS = ["M-DUCT", "HVAC", "MECH", "VENTILATION", "DUCT", "AIR"]
FIRE_LAYERS = ["F-SPKR", "FIRE", "FP", "F-ALRM", "SPRINKLER"]

_LAYER_TABLES: dict[MEPDiscipline, list[str]] = {
    MEPDiscipline.ELECTRICAL: ELECTRICAL_LAYERS,
    MEPDiscipline.PLUMBING: PLUMBING_LAYERS,
    MEPDiscipline.MECHANICAL: MECHANICAL_LAYERS,
    MEPDiscipline.FIRE: FIRE_LAYERS,
}

STRATEGY_BLOCK_CONFIDENCE = 0.90
STRATEGY_LAYER_CONFIDENCE = 0.65

_LINEAR_KINDS = {"LINE", "LWPOLYLINE", "POLYLINE"}
_POLYLINE_KINDS = {"LWPOLYLINE", "POLYLINE"}

_WET_ROOM_TYPES = {"BATHROOM", "WC"}
_LIGHTING_REQUIRED_ROOM_TYPES = {"BEDROOM", "OFFICE", "LIVING_ROOM"}
_CIRCUIT_REF_KEYS = {
    "CIRCUIT_REF",
    "CIRCUIT_REFERENCE",
    "CIRCUIT",
    "CIRCUIT_NO",
    "CIRCUIT_NUMBER",
    "CCT",
    "CCT_REF",
    "CCT_NO",
}

_ID_NAMESPACE = uuid.NAMESPACE_URL

_INSUNITS_TO_METRES = {
    1: 0.0254,      # inches
    2: 0.3048,      # feet
    3: 1609.344,    # miles
    4: 0.001,       # millimetres
    5: 0.01,        # centimetres
    6: 1.0,         # metres
    7: 1000.0,      # kilometres
    14: 0.1,        # decimetres
}
_UNIT_NAMES_EXACT = {
    "mm": 0.001, "cm": 0.01, "m": 1.0, "in": 0.0254, "ft": 0.3048,
}
_UNIT_NAMES_PREFIX = (
    ("millimet", 0.001),
    ("centimet", 0.01),
    ("met", 1.0),
    ("inch", 0.0254),
    ("foot", 0.3048),
    ("feet", 0.3048),
)
_SCALE_ATTRS = ("scale_to_metres", "units_to_metres", "metres_per_unit", "unit_scale_to_m", "scale_to_m")
_UNIT_ATTRS = ("insunits", "units", "unit", "drawing_units")
_DEFAULT_SCALE_TO_M = 0.001


# --------------------------------------------------------------------------- #
# Generic attribute access (RawEntity may be a dataclass, pydantic model or dict)
# --------------------------------------------------------------------------- #
def _get(obj: Any, *names: str, default: Any = None) -> Any:
    if obj is None:
        return default
    for name in names:
        if isinstance(obj, dict):
            value = obj.get(name)
        else:
            value = getattr(obj, name, None)
        if value is not None:
            return value
    return default


def _enum_text(value: Any) -> str:
    if isinstance(value, Enum):
        value = value.value
    return str(value)


def _xy(value: Any) -> Optional[tuple[float, float]]:
    if value is None:
        return None
    try:
        if isinstance(value, dict):
            x, y = value.get("x"), value.get("y")
            if x is None or y is None:
                return None
            return float(x), float(y)
        if hasattr(value, "x") and hasattr(value, "y"):
            return float(value.x), float(value.y)
        seq = list(value)
        if len(seq) >= 2:
            return float(seq[0]), float(seq[1])
    except (TypeError, ValueError):
        return None
    return None


def _parse_vertices(raw: Any) -> list[tuple[float, float, float]]:
    """Return [(x, y, bulge)] from tuples, dicts or point-like objects."""
    out: list[tuple[float, float, float]] = []
    if raw is None:
        return out
    try:
        iterator = list(raw)
    except TypeError:
        return out
    for item in iterator:
        bulge = 0.0
        if isinstance(item, dict):
            try:
                bulge = float(item.get("bulge") or 0.0)
            except (TypeError, ValueError):
                bulge = 0.0
        else:
            try:
                if len(item) == 5:  # ezdxf 'xyseb' tuple
                    bulge = float(item[4])
            except (TypeError, ValueError):
                bulge = 0.0
        xy = _xy(item)
        if xy is None:
            continue
        out.append((xy[0], xy[1], bulge))
    return out


# --------------------------------------------------------------------------- #
# Entity view
# --------------------------------------------------------------------------- #
@dataclass
class _View:
    ref: str
    kind: str
    layer: str
    block_name: str
    insert: Optional[tuple[float, float]]
    rotation: float
    attributes: dict
    vertices: list[tuple[float, float, float]]   # raw drawing units
    closed: bool


def _attributes(raw: Any) -> dict:
    value = _get(raw, "attributes", "attribs")
    if isinstance(value, dict):
        return {str(k): v for k, v in value.items()}
    out: dict = {}
    if value:
        try:
            for attrib in value:
                tag = _get(attrib, "tag")
                if tag is None:
                    continue
                out[str(tag)] = _get(attrib, "text", "value")
        except TypeError:
            return {}
    return out


def _make_view(raw: Any, index: int) -> Optional[_View]:
    kind_raw = _get(raw, "entity_type", "dxftype", "type", "kind")
    if kind_raw is None:
        return None
    kind = _enum_text(kind_raw).strip().upper()
    ref = _get(raw, "entity_id", "id", "handle")
    ref_text = str(ref) if ref is not None else f"entity-{index}"
    layer = str(_get(raw, "layer", default="")).strip()
    block_name = str(_get(raw, "block_name", "name", "block", default="")).strip()

    insert = None
    vertices: list[tuple[float, float, float]] = []
    closed = False

    if kind == "INSERT":
        insert = _xy(_get(raw, "insert", "insert_point", "position", "location"))
        if insert is None:
            x, y = _get(raw, "x"), _get(raw, "y")
            if x is not None and y is not None:
                try:
                    insert = (float(x), float(y))
                except (TypeError, ValueError):
                    insert = None
    elif kind == "LINE":
        start = _xy(_get(raw, "start", "start_point", "p1"))
        end = _xy(_get(raw, "end", "end_point", "p2"))
        if start is not None and end is not None:
            vertices = [(start[0], start[1], 0.0), (end[0], end[1], 0.0)]
    elif kind in _POLYLINE_KINDS:
        vertices = _parse_vertices(_get(raw, "points", "vertices", "vertex_list"))
        closed = bool(_get(raw, "closed", "is_closed", default=False))
    else:
        return None

    try:
        rotation = float(_get(raw, "rotation", default=0.0))
    except (TypeError, ValueError):
        rotation = 0.0

    return _View(
        ref=ref_text,
        kind=kind,
        layer=layer,
        block_name=block_name,
        insert=insert,
        rotation=rotation,
        attributes=_attributes(raw) if kind == "INSERT" else {},
        vertices=vertices,
        closed=closed,
    )


# --------------------------------------------------------------------------- #
# Units
# --------------------------------------------------------------------------- #
def _unit_factor(value: Any) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, Enum):
        value = value.value
    if isinstance(value, (int, float)):
        return _INSUNITS_TO_METRES.get(int(value))
    text = str(value).strip().lower()
    if text.isdigit():
        return _INSUNITS_TO_METRES.get(int(text))
    if text in _UNIT_NAMES_EXACT:
        return _UNIT_NAMES_EXACT[text]
    for prefix, factor in _UNIT_NAMES_PREFIX:
        if text.startswith(prefix):
            return factor
    return None


def _resolve_scale(raw_sheet: Any) -> Optional[float]:
    """Return metres-per-drawing-unit, or None if the sheet does not declare it."""
    explicit = _get(raw_sheet, *_SCALE_ATTRS)
    if explicit is not None:
        try:
            value = float(explicit)
        except (TypeError, ValueError):
            value = 0.0
        if math.isfinite(value) and value > 0:
            return value
    for name in _UNIT_ATTRS:
        factor = _unit_factor(_get(raw_sheet, name))
        if factor is not None:
            return factor
    return None


# --------------------------------------------------------------------------- #
# Strategy 1: block matching
# --------------------------------------------------------------------------- #
_TRAILING_DIGITS = re.compile(r"[\s\-_.]*\d+$")
_TOKEN_SPLIT = re.compile(r"[^A-Z0-9]+")
_DIGIT_SUFFIX = re.compile(r"\d+$")


def _normalise_block_name(name: str) -> str:
    cleaned = _TRAILING_DIGITS.sub("", name.strip().upper())
    return cleaned.strip(" -_.")


def _match_block(
    block_name: str,
    disciplines: list[MEPDiscipline],
) -> Optional[tuple[str, MEPEntityType, MEPDiscipline, str]]:
    """Longest-key match of a block name against the lookup tables.

    A key matches when it equals the normalised name, equals one of its
    delimiter-separated tokens (digits stripped), or - for keys of five or
    more characters - appears inside it. Short keys (SW, DB, CU, SD, WC...)
    are token-only to avoid false hits inside unrelated names.
    """
    normalised = _normalise_block_name(block_name)
    if not normalised:
        return None
    tokens = {
        _DIGIT_SUFFIX.sub("", tok) for tok in _TOKEN_SPLIT.split(normalised) if tok
    }
    tokens.discard("")
    best: Optional[tuple[str, MEPEntityType, MEPDiscipline]] = None
    for discipline in disciplines:
        for key, (etype, disc) in _BLOCK_TABLES[discipline].items():
            if key == normalised or key in tokens or (len(key) >= 5 and key in normalised):
                if best is None or len(key) > len(best[0]):
                    best = (key, etype, disc)
    if best is None:
        return None
    return best[0], best[1], best[2], normalised


# --------------------------------------------------------------------------- #
# Strategy 2: layer matching
# --------------------------------------------------------------------------- #
def _layer_hit(layer_upper: str, pattern: str) -> bool:
    escaped = re.escape(pattern)
    if len(pattern) >= 4:
        regex = rf"(?<![A-Z0-9]){escaped}"
    else:
        regex = rf"(?<![A-Z0-9]){escaped}(?![A-Z0-9])"
    return re.search(regex, layer_upper) is not None


def _best_layer_match(
    layer: str,
    allowed: dict[MEPDiscipline, bool],
    hint: Optional[MEPDiscipline],
) -> Optional[tuple[MEPDiscipline, str]]:
    layer_upper = layer.upper()
    best: Optional[tuple[MEPDiscipline, str]] = None
    for discipline, patterns in _LAYER_TABLES.items():
        if not allowed.get(discipline, False):
            continue
        if hint is not None and discipline != hint:
            continue
        for pattern in patterns:
            if _layer_hit(layer_upper, pattern):
                if best is None or len(pattern) > len(best[1]):
                    best = (discipline, pattern)
    return best


def _layer_token(layer_upper: str, token: str) -> bool:
    return re.search(rf"(?<![A-Z0-9]){re.escape(token)}(?![A-Z0-9])", layer_upper) is not None


def _pipe_type(layer: str) -> tuple[MEPEntityType, str]:
    upper = layer.upper()
    if "SOIL" in upper:
        return MEPEntityType.SOIL_PIPE, "layer contains SOIL"
    if "WASTE" in upper:
        return MEPEntityType.WASTE_PIPE, "layer contains WASTE"
    if "COLD" in upper or _layer_token(upper, "CW"):
        return MEPEntityType.COLD_WATER_PIPE, "layer indicates cold water"
    if "HOT" in upper or _layer_token(upper, "HW"):
        return MEPEntityType.HOT_WATER_PIPE, "layer indicates hot water"
    return MEPEntityType.WASTE_PIPE, "no pipe suffix on layer; defaulted to waste pipe"


def _duct_type(layer: str) -> tuple[MEPEntityType, str]:
    upper = layer.upper()
    if (
        "EXTRACT" in upper
        or "EXHAUST" in upper
        or "RETURN" in upper
        or _layer_token(upper, "EX")
        or _layer_token(upper, "EA")
    ):
        return MEPEntityType.DUCT_EXTRACT, "layer indicates extract/return duct"
    return MEPEntityType.DUCT_SUPPLY, "no extract marker on layer; defaulted to supply duct"


def _fire_insert_type(layer: str, block_name: str) -> tuple[MEPEntityType, str]:
    layer_upper = layer.upper()
    block_upper = block_name.upper()
    if any(k in layer_upper for k in ("SPKR", "SPRINKLER", "SPK")) or "SPR" in block_upper:
        return MEPEntityType.SPRINKLER_HEAD, "fire layer/block indicates sprinkler"
    return MEPEntityType.SMOKE_DETECTOR, "fire layer without sprinkler marker; defaulted to smoke detector"


# --------------------------------------------------------------------------- #
# Geometry helpers
# --------------------------------------------------------------------------- #
def _dedupe_closing_vertex(
    verts: list[tuple[float, float, float]], closed: bool
) -> tuple[list[tuple[float, float, float]], bool]:
    if len(verts) > 2 and math.isclose(verts[0][0], verts[-1][0], abs_tol=1e-9) and math.isclose(
        verts[0][1], verts[-1][1], abs_tol=1e-9
    ):
        return verts[:-1], True
    return verts, closed


def _polyline_length(verts: list[tuple[float, float, float]], closed: bool) -> float:
    n = len(verts)
    if n < 2:
        return 0.0
    segments = n if (closed and n > 2) else n - 1
    total = 0.0
    for i in range(segments):
        x0, y0, bulge = verts[i]
        x1, y1, _ = verts[(i + 1) % n]
        chord = math.hypot(x1 - x0, y1 - y0)
        if bulge and chord > 0:
            theta = 4.0 * math.atan(abs(bulge))
            radius = chord / (2.0 * math.sin(theta / 2.0))
            total += radius * theta
        else:
            total += chord
    return total


def _rectangle_sides(verts: list[tuple[float, float, float]]) -> Optional[tuple[float, float]]:
    """Return (long_side, short_side) in drawing units if verts form a rectangle."""
    if len(verts) != 4 or any(b for _, _, b in verts):
        return None
    edges = [
        (verts[(i + 1) % 4][0] - verts[i][0], verts[(i + 1) % 4][1] - verts[i][1])
        for i in range(4)
    ]
    lengths = [math.hypot(*e) for e in edges]
    if min(lengths) <= 1e-9:
        return None
    for i in range(4):
        a, b = edges[i], edges[(i + 1) % 4]
        if abs(a[0] * b[0] + a[1] * b[1]) / (lengths[i] * lengths[(i + 1) % 4]) > 1e-3:
            return None
    if abs(lengths[0] - lengths[2]) > 1e-3 * max(lengths[0], lengths[2]):
        return None
    if abs(lengths[1] - lengths[3]) > 1e-3 * max(lengths[1], lengths[3]):
        return None
    return max(lengths[0], lengths[1]), min(lengths[0], lengths[1])


def _bbox(points: list[tuple[float, float]]) -> dict:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return {"min_x": min(xs), "min_y": min(ys), "max_x": max(xs), "max_y": max(ys)}


# --------------------------------------------------------------------------- #
# Strategy 3: room index
# --------------------------------------------------------------------------- #
def _room_type_label(room: Any) -> str:
    value = _get(room, "room_type", "type", "classification", "label")
    if value is None:
        return "UNKNOWN"
    return _enum_text(value).strip().upper().replace(" ", "_").replace("-", "_")


@dataclass
class _RoomEntry:
    room_id: str
    room_type: str
    polygon: Polygon


class _RoomIndex:
    def __init__(self, rooms: Any, warnings: list[str]):
        self.entries: list[_RoomEntry] = []
        for i, room in enumerate(rooms or []):
            room_id = _get(room, "room_id", "id")
            room_id_text = str(room_id) if room_id is not None else f"room-{i}"
            boundary = _get(room, "boundary_polygon")
            polygon = self._polygon(boundary)
            if polygon is None:
                warnings.append(f"Room {room_id_text} has no usable boundary polygon; skipped for MEP assignment")
                continue
            self.entries.append(_RoomEntry(room_id_text, _room_type_label(room), polygon))

    @staticmethod
    def _polygon(boundary: Any) -> Optional[Polygon]:
        if boundary is None:
            return None
        if isinstance(boundary, Polygon):
            polygon = boundary
        else:
            points = [xy for xy in (_xy(p) for p in list(boundary)) if xy is not None]
            if len(points) < 3:
                return None
            polygon = Polygon(points)
        if polygon.is_empty:
            return None
        if not polygon.is_valid:
            polygon = polygon.buffer(0)
            if polygon.is_empty or not isinstance(polygon, Polygon):
                return None
        return polygon

    def locate(self, x: float, y: float) -> Optional[_RoomEntry]:
        point = Point(x, y)
        strict: list[_RoomEntry] = []
        touching: list[_RoomEntry] = []
        for entry in self.entries:
            minx, miny, maxx, maxy = entry.polygon.bounds
            if x < minx or x > maxx or y < miny or y > maxy:
                continue
            if point.within(entry.polygon):
                strict.append(entry)
            elif entry.polygon.covers(point):
                touching.append(entry)
        candidates = strict or touching
        if not candidates:
            return None
        return min(candidates, key=lambda e: e.polygon.area)


# --------------------------------------------------------------------------- #
# Entity construction
# --------------------------------------------------------------------------- #
def _entity_uid(sheet_key: str, ref: str) -> str:
    return str(uuid.uuid5(_ID_NAMESPACE, f"fundi-mep:{sheet_key}:{ref}"))


def _classify_insert(
    view: _View,
    scale: float,
    hint: Optional[MEPDiscipline],
    sheet_key: str,
    warnings: list[str],
) -> Optional[MEPEntity]:
    if view.insert is None:
        warnings.append(f"INSERT {view.ref} has no insertion point; skipped")
        return None

    x, y = view.insert[0] * scale, view.insert[1] * scale
    disciplines = [d for d in _BLOCK_TABLES if hint is None or d == hint]

    mep_type: Optional[MEPEntityType] = None
    discipline: Optional[MEPDiscipline] = None
    confidence = 0.0
    evidence: list[str] = []

    match = _match_block(view.block_name, disciplines)
    if match is not None:
        key, mep_type, discipline, normalised = match
        confidence = STRATEGY_BLOCK_CONFIDENCE
        evidence.append(f"block '{view.block_name}' (normalised '{normalised}') matched key '{key}'")
    else:
        layer_match = _best_layer_match(
            view.layer, {MEPDiscipline.FIRE: True}, hint
        ) if view.layer else None
        if layer_match is not None:
            discipline, pattern = layer_match
            mep_type, reason = _fire_insert_type(view.layer, view.block_name)
            confidence = STRATEGY_LAYER_CONFIDENCE
            evidence.append(f"INSERT on fire layer '{view.layer}' matched pattern '{pattern}'")
            evidence.append(reason)

    if mep_type is None or discipline is None:
        return None

    geometry = {
        "type": "insert",
        "block_name": view.block_name,
        "layer": view.layer,
        "rotation_deg": view.rotation,
        "bbox": {"min_x": x, "min_y": y, "max_x": x, "max_y": y},
    }
    return MEPEntity(
        entity_id=_entity_uid(sheet_key, view.ref),
        mep_type=mep_type,
        discipline=discipline,
        position={"x": float(x), "y": float(y)},
        room_id=None,
        geometry=geometry,
        attributes=dict(view.attributes),
        source_refs=[view.ref],
        confidence=confidence,
        evidence=evidence,
        count=1,
        unit="nr",
        length_m=None,
    )


def _classify_linear(
    view: _View,
    scale: float,
    hint: Optional[MEPDiscipline],
    sheet_key: str,
    warnings: list[str],
) -> Optional[MEPEntity]:
    if not view.layer or len(view.vertices) < 2:
        return None

    verts, closed = _dedupe_closing_vertex(view.vertices, view.closed)
    rectangle = _rectangle_sides(verts) if (closed and view.kind in _POLYLINE_KINDS) else None

    allowed = {
        MEPDiscipline.ELECTRICAL: not closed,
        MEPDiscipline.PLUMBING: not closed,
        MEPDiscipline.MECHANICAL: rectangle is not None,
        MEPDiscipline.FIRE: False,
    }
    match = _best_layer_match(view.layer, allowed, hint)
    if match is None:
        return None
    discipline, pattern = match

    scaled = [(v[0] * scale, v[1] * scale) for v in verts]
    evidence = [f"layer '{view.layer}' matched pattern '{pattern}'"]
    attributes: dict = {}

    if discipline == MEPDiscipline.MECHANICAL and rectangle is not None:
        mep_type, reason = _duct_type(view.layer)
        evidence.append("closed rectangular polyline on duct layer")
        evidence.append(reason)
        length_m = rectangle[0] * scale
        attributes = {"width_m": rectangle[1] * scale, "run_length_m": length_m}
        polygon = Polygon(scaled)
        centroid = polygon.centroid
        px, py = centroid.x, centroid.y
        geometry = {"type": "rectangle", "path": [{"x": p[0], "y": p[1]} for p in scaled], "bbox": _bbox(scaled)}
    else:
        if discipline == MEPDiscipline.PLUMBING:
            mep_type, reason = _pipe_type(view.layer)
            evidence.append(reason)
        else:
            mep_type = MEPEntityType.CONDUIT_RUN
            evidence.append("linear entity on electrical layer classified as conduit run")
        length_m = _polyline_length([(v[0] * scale, v[1] * scale, v[2]) for v in verts], closed)
        if length_m <= 0.0:
            warnings.append(f"Zero-length {view.kind} {view.ref} on layer '{view.layer}' skipped")
            return None
        mid = LineString(scaled).interpolate(0.5, normalized=True)
        px, py = mid.x, mid.y
        geometry = {"type": "path", "path": [{"x": p[0], "y": p[1]} for p in scaled], "bbox": _bbox(scaled)}

    return MEPEntity(
        entity_id=_entity_uid(sheet_key, view.ref),
        mep_type=mep_type,
        discipline=discipline,
        position={"x": float(px), "y": float(py)},
        room_id=None,
        geometry=geometry,
        attributes=attributes,
        source_refs=[view.ref],
        confidence=STRATEGY_LAYER_CONFIDENCE,
        evidence=evidence,
        count=1,
        unit="m",
        length_m=float(length_m),
    )


# --------------------------------------------------------------------------- #
# BS 7671 and fire-strategy warnings
# --------------------------------------------------------------------------- #
def _has_circuit_reference(attributes: dict) -> bool:
    for key, value in attributes.items():
        normalised = re.sub(r"[\s\-]+", "_", str(key).strip().upper())
        if normalised in _CIRCUIT_REF_KEYS and value is not None and str(value).strip():
            return True
    return False


def _generate_warnings(
    entities: list[MEPEntity],
    room_index: _RoomIndex,
    hint: Optional[MEPDiscipline],
) -> list[str]:
    warnings: list[str] = []
    room_types = {entry.room_id: entry.room_type for entry in room_index.entries}

    for entity in entities:
        if entity.mep_type == MEPEntityType.SOCKET_OUTLET and entity.room_id is not None:
            if room_types.get(entity.room_id) in _WET_ROOM_TYPES:
                warnings.append(
                    "Socket outlet in zone 1/2 — verify compliance with BS 7671:2018 Chapter 7"
                    f" (room {entity.room_id}, entity {entity.entity_id})"
                )
        if entity.mep_type == MEPEntityType.DISTRIBUTION_BOARD and not _has_circuit_reference(entity.attributes):
            warnings.append(
                "DB found with no circuit reference — board schedule required"
                f" (entity {entity.entity_id})"
            )

    if hint is None or hint == MEPDiscipline.ELECTRICAL:
        lit_rooms = {
            e.room_id for e in entities
            if e.mep_type == MEPEntityType.LIGHT_FITTING and e.room_id is not None
        }
        for entry in room_index.entries:
            if entry.room_type in _LIGHTING_REQUIRED_ROOM_TYPES and entry.room_id not in lit_rooms:
                warnings.append(f"No lighting detected in {entry.room_type}: {entry.room_id}")

    if hint is None or hint == MEPDiscipline.FIRE:
        sprinkler_rooms = {
            e.room_id for e in entities
            if e.mep_type == MEPEntityType.SPRINKLER_HEAD and e.room_id is not None
        }
        detector_rooms = {
            e.room_id for e in entities
            if e.mep_type == MEPEntityType.SMOKE_DETECTOR and e.room_id is not None
        }
        for room_id in sorted(sprinkler_rooms - detector_rooms):
            warnings.append(
                f"Sprinkler without smoke detector in room — verify fire strategy (room {room_id})"
            )

    return warnings


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #
def _resolve_hint(discipline_hint: Optional[str], warnings: list[str]) -> Optional[MEPDiscipline]:
    if discipline_hint is None or not str(discipline_hint).strip():
        return None
    text = _enum_text(discipline_hint).strip().lower()
    try:
        return MEPDiscipline(text)
    except ValueError:
        warnings.append(f"Unknown discipline_hint '{discipline_hint}' ignored")
        return None


def classify_mep_entities(
    raw_sheet,
    classified_rooms: list,
    discipline_hint: Optional[str] = None,
) -> MEPClassificationResult:
    """Classify MEP entities on a raw sheet and assign them to rooms.

    Never raises on empty or partially-populated input; unusable entities are
    skipped and reported through ``warnings``.
    """
    build_warnings: list[str] = []
    hint = _resolve_hint(discipline_hint, build_warnings)

    raw_entities = list(_get(raw_sheet, "entities", default=[]) or [])
    sheet_key = str(_get(raw_sheet, "sheet_id", "id", "source_doc_id", default="sheet"))

    scale = _resolve_scale(raw_sheet) if raw_entities else 1.0
    effective_scale = scale if scale is not None else _DEFAULT_SCALE_TO_M
    if raw_entities and scale is None:
        build_warnings.append(
            "Drawing units not declared on sheet; assuming millimetres — verify MEP positions and lengths"
        )

    room_index = _RoomIndex(classified_rooms, build_warnings)

    entities: list[MEPEntity] = []
    unclassified_inserts = 0

    for index, raw in enumerate(raw_entities):
        view = _make_view(raw, index)
        if view is None:
            continue
        entity: Optional[MEPEntity]
        if view.kind == "INSERT":
            entity = _classify_insert(view, effective_scale, hint, sheet_key, build_warnings)
            if entity is None and view.insert is not None:
                unclassified_inserts += 1
        elif view.kind in _LINEAR_KINDS:
            entity = _classify_linear(view, effective_scale, hint, sheet_key, build_warnings)
        else:
            entity = None
        if entity is None:
            continue

        # Strategy 3: room assignment (point for fixtures, midpoint for runs)
        room = room_index.locate(entity.position["x"], entity.position["y"])
        if room is not None:
            entity.room_id = room.room_id
            entity.evidence.append(f"inside room {room.room_id} ({room.room_type})")
        else:
            entity.room_id = None
            entity.evidence.append("in circulation")
        entities.append(entity)

    by_discipline: dict[str, list[MEPEntity]] = {d.value: [] for d in MEPDiscipline}
    for entity in entities:
        by_discipline[entity.discipline.value].append(entity)

    run_lengths: dict[str, float] = {}
    for entity in entities:
        if entity.length_m is not None:
            key = entity.mep_type.value
            run_lengths[key] = run_lengths.get(key, 0.0) + entity.length_m

    summary = {
        "total": len(entities),
        "by_type": dict(sorted(Counter(e.mep_type.value for e in entities).items())),
        "by_discipline": {d: len(items) for d, items in by_discipline.items()},
        "run_length_m": {k: round(v, 3) for k, v in sorted(run_lengths.items())},
        "unclassified_inserts": unclassified_inserts,
        "scale_to_metres": effective_scale,
    }

    warnings = build_warnings + _generate_warnings(entities, room_index, hint)
    return MEPClassificationResult(
        entities=entities,
        by_discipline=by_discipline,
        warnings=warnings,
        summary=summary,
    )


def _entity_to_dict(entity: MEPEntity) -> dict:
    data = asdict(entity)
    data["mep_type"] = entity.mep_type.value
    data["discipline"] = entity.discipline.value
    return data


def result_to_dict(result: MEPClassificationResult) -> dict:
    """JSON-serialisable form of a classification result (grouped by discipline)."""
    return {
        "entities": [_entity_to_dict(e) for e in result.entities],
        "by_discipline": {
            discipline: [_entity_to_dict(e) for e in items]
            for discipline, items in result.by_discipline.items()
        },
        "warnings": list(result.warnings),
        "summary": dict(result.summary),
    }
