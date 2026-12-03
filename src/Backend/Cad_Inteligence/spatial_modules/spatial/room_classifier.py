"""Room extraction and classification for ARCHITECTURAL sheets.

Conventions
-----------
* All geometry leaving this module is in MILLIMETRES (drawing units are
  converted using the drawing's unit metadata or ``config.unit_scale_to_mm``).
* ``area_m2`` and ``perimeter_m`` are in square metres / metres.
* Polygons are returned counter-clockwise without a repeated closing vertex.

``ParsedDrawing`` is accessed by duck typing. It must expose ``.entities``;
each entity may be an object, a dict, or an ezdxf-style entity. Recognised
attributes (first match wins):

* kind:     ``dxftype()`` | ``entity_type`` | ``type`` | ``kind``
* layer:    ``layer``
* polyline: ``vertices`` | ``points`` | ``vertex_list`` | ``coords`` | ``get_points()``,
            ``closed`` | ``is_closed``
* line:     ``start``/``end`` | ``start_point``/``end_point`` | ``p1``/``p2``
* arc:      ``center``, ``radius``, ``start_angle``, ``end_angle`` (degrees, CCW)
* text:     ``text`` | ``content`` | ``value``, ``position`` | ``insert`` | ``location``
* units:    drawing ``unit_scale_to_mm`` | ``units`` (name or DXF $INSUNITS int)
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from enum import Enum, StrEnum
from functools import lru_cache
from typing import Any, Sequence

from pydantic import BaseModel, ConfigDict, Field
from shapely import make_valid
from shapely.geometry import Point, Polygon
from shapely.geometry.polygon import orient
from shapely.strtree import STRtree

Pt = tuple[float, float]

__all__ = [
    "NormEntity",
    "Room",
    "RoomClassifierConfig",
    "RoomType",
    "classify_label",
    "classify_rooms",
    "clean_text",
    "drawing_scale_to_mm",
    "layer_matches",
    "normalize_entities",
    "shoelace_area",
]


# --------------------------------------------------------------------------- #
# Models
# --------------------------------------------------------------------------- #
class RoomType(StrEnum):
    BEDROOM = "BEDROOM"
    LIVING = "LIVING"
    KITCHEN = "KITCHEN"
    BATHROOM = "BATHROOM"
    TOILET = "TOILET"
    CORRIDOR = "CORRIDOR"
    STAIRWELL = "STAIRWELL"
    STORE = "STORE"
    OFFICE = "OFFICE"
    PLANT_ROOM = "PLANT_ROOM"
    PARKING = "PARKING"
    EXTERNAL = "EXTERNAL"
    UNKNOWN = "UNKNOWN"


class Room(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: str
    label: str
    room_type: RoomType
    polygon: list[tuple[float, float]] = Field(
        description="Counter-clockwise ring in millimetres, no repeated closing vertex."
    )
    area_m2: float = Field(ge=0.0)
    perimeter_m: float = Field(ge=0.0)
    storey_id: str
    confidence: float = Field(ge=0.0, le=1.0)
    flags: list[str] = Field(default_factory=list)


class RoomClassifierConfig(BaseModel):
    model_config = ConfigDict(frozen=True)

    min_area_m2: float = 0.5
    site_boundary_area_m2: float = 2000.0
    close_tolerance_mm: float = 1.0
    unit_scale_to_mm: float | None = None
    fallback_all_layers: bool = True

    room_layer_patterns: tuple[str, ...] = (r"ROOM", r"SPACE", r"AREA", r"ZONE")
    architectural_layer_patterns: tuple[str, ...] = (r"^A[-_ ]", r"ARCH", r"PLAN")
    wall_layer_patterns: tuple[str, ...] = (
        r"WALL", r"PARTITION", r"COLUMN", r"BEAM", r"STRUCT",
    )
    exclude_layer_patterns: tuple[str, ...] = (
        r"DIM", r"TEXT", r"ANNO", r"NOTE", r"HATCH", r"PATT", r"GRID", r"TITLE",
        r"TBLK", r"BORDER", r"FRAME", r"XREF", r"DEFPOINTS", r"VPORT", r"VIEWPORT",
        r"FURN", r"SYMB", r"DOOR", r"WINDOW", r"GLAZ", r"CEIL", r"ELEV", r"SECTION",
    )
    text_exclude_layer_patterns: tuple[str, ...] = (
        r"DIM", r"GRID", r"TITLE", r"TBLK", r"BORDER", r"DEFPOINTS", r"XREF",
        r"REVISION", r"NORTH", r"FURN", r"EQUIP",
    )


# --------------------------------------------------------------------------- #
# Generic helpers (shared with aperture_detector)
# --------------------------------------------------------------------------- #
@lru_cache(maxsize=256)
def _compile(patterns: tuple[str, ...]) -> tuple[re.Pattern[str], ...]:
    return tuple(re.compile(p) for p in patterns)


def layer_matches(layer: str, patterns: Sequence[str]) -> bool:
    up = str(layer).upper()
    return any(rx.search(up) for rx in _compile(tuple(patterns)))


def _dist(a: Pt, b: Pt) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _is_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool)


def _safe_getattr(obj: Any, name: str) -> Any:
    try:
        return getattr(obj, name, None)
    except Exception:  # noqa: BLE001 - foreign objects may raise anything
        return None


def _attr(obj: Any, *names: str, default: Any = None) -> Any:
    """First non-None, non-callable attribute / dict key / ``dxf`` attribute."""
    is_dict = isinstance(obj, dict)
    dxf = None if is_dict else _safe_getattr(obj, "dxf")
    for name in names:
        if is_dict:
            v = obj.get(name)
        else:
            v = _safe_getattr(obj, name)
            if v is None and dxf is not None:
                v = _safe_getattr(dxf, name)
        if v is not None and not callable(v):
            return v
    return default


def _xy(v: Any) -> Pt | None:
    if v is None:
        return None
    try:
        if isinstance(v, dict):
            return (float(v["x"]), float(v["y"]))
        if hasattr(v, "x") and hasattr(v, "y"):
            return (float(v.x), float(v.y))
        seq = list(v)
        if len(seq) >= 2:
            return (float(seq[0]), float(seq[1]))
    except (TypeError, ValueError, KeyError):
        pass
    loc = _attr(v, "location", "point")
    if loc is not None and loc is not v:
        return _xy(loc)
    return None


_UNIT_NAME_TO_MM = {
    "mm": 1.0, "millimeter": 1.0, "millimeters": 1.0, "millimetre": 1.0, "millimetres": 1.0,
    "cm": 10.0, "centimeter": 10.0, "centimeters": 10.0, "centimetre": 10.0, "centimetres": 10.0,
    "m": 1000.0, "meter": 1000.0, "meters": 1000.0, "metre": 1000.0, "metres": 1000.0,
    "in": 25.4, "inch": 25.4, "inches": 25.4,
    "ft": 304.8, "foot": 304.8, "feet": 304.8,
}
_INSUNITS_TO_MM = {0: 1.0, 1: 25.4, 2: 304.8, 4: 1.0, 5: 10.0, 6: 1000.0}


def drawing_scale_to_mm(drawing: Any, override: float | None = None) -> float:
    """Multiplier converting drawing units to millimetres (default 1.0)."""
    if override is not None:
        if override <= 0:
            raise ValueError("unit_scale_to_mm must be > 0")
        return float(override)
    v = _attr(drawing, "unit_scale_to_mm", "scale_to_mm", "units_to_mm", "mm_per_unit")
    if _is_num(v) and v > 0:
        return float(v)
    u = _attr(drawing, "units", "unit", "insunits", "drawing_units")
    if isinstance(u, Enum):
        u = u.value
    if _is_num(u):
        return _INSUNITS_TO_MM.get(int(u), 1.0)
    if isinstance(u, str):
        return _UNIT_NAME_TO_MM.get(u.strip().lower(), 1.0)
    return 1.0


# --------------------------------------------------------------------------- #
# Entity normalisation (millimetres)
# --------------------------------------------------------------------------- #
@dataclass(frozen=True)
class NormEntity:
    kind: str  # POLYLINE | LINE | ARC | TEXT
    layer: str
    points: tuple[Pt, ...] = ()
    closed: bool = False
    center: Pt | None = None
    radius: float = 0.0
    start_angle: float = 0.0
    end_angle: float = 0.0
    text: str = ""
    position: Pt | None = None


_POLY_KINDS = {"LWPOLYLINE", "POLYLINE", "POLYLINE2D", "2DPOLYLINE", "POLYLINE_2D"}
_TEXT_KINDS = {"TEXT", "MTEXT", "ATTRIB", "ATTDEF"}


def _kind(e: Any) -> str:
    if not isinstance(e, dict):
        dt = _safe_getattr(e, "dxftype")
        if callable(dt):
            try:
                return str(dt()).upper()
            except Exception:  # noqa: BLE001
                pass
    v = _attr(e, "entity_type", "type", "kind", "dxftype", "etype")
    if v is None:
        return ""
    if isinstance(v, Enum):
        v = v.value
    return str(v).upper().rsplit(".", 1)[-1]


def _is_mirrored(e: Any) -> bool:
    ext = _attr(e, "extrusion", "normal")
    if ext is None:
        return False
    try:
        z = float(ext.z) if hasattr(ext, "z") else float(ext[2])
    except (TypeError, ValueError, IndexError, KeyError):
        return False
    return z < 0


def _normalize_one(e: Any, scale: float) -> NormEntity | None:
    kind = _kind(e)
    if not kind:
        return None
    layer = str(_attr(e, "layer", default="0"))
    flip = _is_mirrored(e)

    def pt(p: Pt) -> Pt:
        return ((-p[0] if flip else p[0]) * scale, p[1] * scale)

    if kind in _POLY_KINDS:
        raw = _attr(e, "vertices", "points", "vertex_list", "coords")
        if raw is None:
            gp = _safe_getattr(e, "get_points")
            if callable(gp):
                try:
                    raw = list(gp())
                except Exception:  # noqa: BLE001
                    raw = None
        if raw is None:
            return None
        pts = tuple(pt(p) for p in (_xy(v) for v in raw) if p is not None)
        closed = bool(_attr(e, "closed", "is_closed", default=False))
        return NormEntity("POLYLINE", layer, points=pts, closed=closed)

    if kind == "LINE":
        s = _xy(_attr(e, "start", "start_point", "p1"))
        t = _xy(_attr(e, "end", "end_point", "p2"))
        if s is None or t is None:
            return None
        return NormEntity("LINE", layer, points=(pt(s), pt(t)))

    if kind == "ARC":
        c = _xy(_attr(e, "center"))
        r = _attr(e, "radius")
        sa = _attr(e, "start_angle")
        ea = _attr(e, "end_angle")
        if c is None or not _is_num(r) or not _is_num(sa) or not _is_num(ea):
            return None
        sa_f, ea_f = float(sa), float(ea)
        if flip:
            sa_f, ea_f = (180.0 - ea_f) % 360.0, (180.0 - sa_f) % 360.0
        return NormEntity(
            "ARC", layer, center=pt(c), radius=float(r) * scale,
            start_angle=sa_f, end_angle=ea_f,
        )

    if kind in _TEXT_KINDS:
        txt = _attr(e, "text", "content", "value")
        pos = _xy(_attr(e, "position", "insert", "location", "origin"))
        if txt is None or pos is None:
            return None
        return NormEntity("TEXT", layer, text=str(txt), position=pt(pos))

    return None


def normalize_entities(drawing: Any, unit_scale_to_mm: float | None = None) -> list[NormEntity]:
    raw = _attr(drawing, "entities", "modelspace_entities")
    if raw is None:
        raise ValueError("ParsedDrawing exposes no 'entities' collection")
    scale = drawing_scale_to_mm(drawing, unit_scale_to_mm)
    out: list[NormEntity] = []
    for e in raw:
        ne = _normalize_one(e, scale)
        if ne is not None:
            out.append(ne)
    return out


# --------------------------------------------------------------------------- #
# Geometry
# --------------------------------------------------------------------------- #
def shoelace_area(points: Sequence[Pt]) -> float:
    """Absolute polygon area via the shoelace formula (units^2)."""
    n = len(points)
    if n < 3:
        return 0.0
    s = 0.0
    for i in range(n):
        x1, y1 = points[i]
        x2, y2 = points[(i + 1) % n]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2.0


@dataclass
class _Cand:
    ring: list[Pt]
    geom: Polygon
    area_m2: float
    perimeter_m: float
    cx: float
    cy: float
    flags: list[str] = field(default_factory=list)


def _is_closed(e: NormEntity, cfg: RoomClassifierConfig) -> bool:
    return e.closed or _dist(e.points[0], e.points[-1]) <= cfg.close_tolerance_mm


def _build_candidate(points: Sequence[Pt], cfg: RoomClassifierConfig) -> _Cand | None:
    ring: list[Pt] = []
    for p in points:
        if not ring or _dist(p, ring[-1]) > 1e-9:
            ring.append(p)
    if len(ring) >= 2 and _dist(ring[0], ring[-1]) <= cfg.close_tolerance_mm:
        ring.pop()
    if len(ring) < 3:
        return None

    flags: list[str] = []
    poly = Polygon(ring)
    if poly.is_valid and not poly.is_empty:
        area_mm2 = shoelace_area(ring)
        perim_mm = sum(_dist(ring[i], ring[(i + 1) % len(ring)]) for i in range(len(ring)))
        geom = poly
    else:
        fixed = make_valid(poly)
        parts = [
            g for g in getattr(fixed, "geoms", [fixed])
            if isinstance(g, Polygon) and not g.is_empty
        ]
        if not parts:
            return None
        geom = max(parts, key=lambda g: g.area)
        area_mm2 = geom.area
        perim_mm = geom.exterior.length
        flags.append("REPAIRED")
    if area_mm2 <= 0.0:
        return None

    geom = orient(geom, 1.0)
    out_ring = [(round(x, 3), round(y, 3)) for x, y in list(geom.exterior.coords)[:-1]]
    c = geom.centroid
    return _Cand(
        ring=out_ring, geom=geom, area_m2=area_mm2 / 1e6, perimeter_m=perim_mm / 1e3,
        cx=c.x, cy=c.y, flags=flags,
    )


def _extract_candidates(ents: Sequence[NormEntity], cfg: RoomClassifierConfig) -> list[_Cand]:
    polys = [
        e for e in ents
        if e.kind == "POLYLINE" and len(e.points) >= 3
        and not layer_matches(e.layer, cfg.exclude_layer_patterns)
        and _is_closed(e, cfg)
    ]
    sel = [e for e in polys if layer_matches(e.layer, cfg.room_layer_patterns)]
    if not sel:
        sel = [
            e for e in polys
            if layer_matches(e.layer, cfg.architectural_layer_patterns)
            and not layer_matches(e.layer, cfg.wall_layer_patterns)
        ]
    if not sel and cfg.fallback_all_layers:
        sel = polys
    out: list[_Cand] = []
    for e in sel:
        c = _build_candidate(e.points, cfg)
        if c is not None:
            out.append(c)
    return out


def _dedupe(cands: Sequence[_Cand]) -> list[_Cand]:
    seen: set[tuple[float, int, int]] = set()
    out: list[_Cand] = []
    for c in cands:
        key = (round(c.area_m2, 3), round(c.cx), round(c.cy))
        if key not in seen:
            seen.add(key)
            out.append(c)
    return out


# --------------------------------------------------------------------------- #
# Text
# --------------------------------------------------------------------------- #
_MTEXT_CODE = re.compile(r"\\[A-Za-z][^;\\]*;")
_NOISE_NUMERIC = re.compile(r"^[+\-]?\d[\d.,\s]*\s*(M2|SQM|MM|CM|M)?$")
_NOISE_DIMENSION = re.compile(r"^\d+\s*[X*]\s*\d+")


def clean_text(raw: str) -> str:
    """Strip MTEXT formatting codes and collapse whitespace."""
    t = str(raw).replace("\\P", " ").replace("\\N", " ").replace("\r", " ").replace("\n", " ")
    t = _MTEXT_CODE.sub("", t)
    t = re.sub(r"\\[LlOoKk~]", "", t)
    t = t.replace("{", "").replace("}", "")
    t = re.sub(r"%%[uUoOkK]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def _is_noise_text(cleaned: str) -> bool:
    n = re.sub(r"\s+", " ", cleaned.upper().replace("²", "2")).strip()
    if not n or not re.search(r"[A-Z]", n):
        return True
    return bool(_NOISE_NUMERIC.match(n) or _NOISE_DIMENSION.match(n))


def _collect_texts(ents: Sequence[NormEntity], cfg: RoomClassifierConfig) -> list[tuple[Pt, str]]:
    out: list[tuple[Pt, str]] = []
    for e in ents:
        if e.kind != "TEXT" or e.position is None:
            continue
        if layer_matches(e.layer, cfg.text_exclude_layer_patterns):
            continue
        cleaned = clean_text(e.text)
        if cleaned and not _is_noise_text(cleaned):
            out.append((e.position, cleaned))
    return out


def _assign_texts(cands: Sequence[_Cand], texts: Sequence[tuple[Pt, str]]) -> list[list[tuple[Pt, str]]]:
    buckets: list[list[tuple[Pt, str]]] = [[] for _ in cands]
    if not cands or not texts:
        return buckets
    tree = STRtree([c.geom for c in cands])
    for pos, txt in texts:
        idxs = tree.query(Point(pos), predicate="intersects")
        if len(idxs) == 0:
            continue
        best = min((int(i) for i in idxs), key=lambda i: (cands[i].area_m2, i))
        buckets[best].append((pos, txt))
    return buckets


# --------------------------------------------------------------------------- #
# Label -> RoomType
# --------------------------------------------------------------------------- #
_KEYWORDS: tuple[tuple[RoomType, tuple[str, ...]], ...] = (
    (RoomType.BATHROOM, ("BATHROOM", "BATH ROOM", "BATH", "BATHS", "SHOWER", "ENSUITE", "EN SUITE")),
    (RoomType.TOILET, (
        "TOILET", "TOILETS", "WC", "W C", "LAV", "LAVATORY", "WASHROOM", "RESTROOM",
        "REST ROOM", "POWDER ROOM", "CLOAKROOM", "URINAL", "LADIES", "GENTS", "GENTLEMEN",
    )),
    (RoomType.BEDROOM, ("BEDROOM", "BED ROOM", "BED", "BR", "DORMITORY", "DORM", "GUEST ROOM", "NURSERY")),
    (RoomType.KITCHEN, ("KITCHEN", "KITCHENETTE", "PANTRY", "KIT", "SCULLERY", "COOKING")),
    (RoomType.LIVING, (
        "LIVING", "LIVING ROOM", "LOUNGE", "SITTING", "SITTING ROOM", "DINING", "DINING ROOM",
        "FAMILY ROOM", "DRAWING ROOM", "SALON", "PARLOUR", "PARLOR", "TV ROOM",
    )),
    (RoomType.CORRIDOR, (
        "CORRIDOR", "PASSAGE", "HALLWAY", "LOBBY", "FOYER", "VESTIBULE", "ENTRANCE",
        "LANDING", "CIRCULATION", "WALKWAY", "ENTRY",
    )),
    (RoomType.STAIRWELL, ("STAIR", "STAIRS", "STAIRCASE", "STAIRWELL", "LIFT", "ELEVATOR", "LIFT SHAFT", "ESCALATOR")),
    (RoomType.STORE, (
        "STORE", "STORES", "STOREROOM", "STORE ROOM", "STORAGE", "CLOSET", "WARDROBE", "LINEN",
        "GODOWN", "UTILITY", "LAUNDRY", "JANITOR", "CLEANER", "CLEANERS", "BOX ROOM",
    )),
    (RoomType.OFFICE, (
        "OFFICE", "OFFICES", "STUDY", "MANAGER", "RECEPTION", "CONFERENCE", "MEETING",
        "BOARDROOM", "BOARD ROOM", "ADMIN", "SECRETARY",
    )),
    (RoomType.PLANT_ROOM, (
        "PLANT", "PLANT ROOM", "GENERATOR", "GEN ROOM", "BOILER", "SERVER", "SERVER ROOM",
        "ELECTRICAL", "SWITCH ROOM", "SWITCHGEAR", "TRANSFORMER", "PUMP", "PUMP ROOM",
        "MECHANICAL", "COMMS", "COMMS ROOM", "METER ROOM", "TANK ROOM", "HVAC", "AHU", "DB ROOM",
    )),
    (RoomType.PARKING, ("PARKING", "CAR PARK", "CARPORT", "GARAGE", "PARKING BAY")),
    (RoomType.EXTERNAL, (
        "VERANDAH", "VERANDA", "BALCONY", "TERRACE", "PATIO", "YARD", "GARDEN", "COURTYARD",
        "EXTERNAL", "OPEN AIR", "PORCH", "DECK", "LAWN", "DRIVEWAY", "SITE", "OUTDOOR",
        "LANDSCAPE", "ROOF", "SERVICE YARD",
    )),
)

_EXACT_LABELS: dict[str, RoomType] = {"HALL": RoomType.CORRIDOR}

# Plausible area envelopes (m2); outside -> confidence x0.8 and AREA_ATYPICAL flag.
_AREA_RANGES: dict[RoomType, tuple[float, float]] = {
    RoomType.BEDROOM: (4.0, 60.0),
    RoomType.LIVING: (6.0, 150.0),
    RoomType.KITCHEN: (2.5, 60.0),
    RoomType.BATHROOM: (1.5, 25.0),
    RoomType.TOILET: (0.8, 15.0),
    RoomType.CORRIDOR: (1.0, 150.0),
    RoomType.STAIRWELL: (2.0, 40.0),
    RoomType.STORE: (1.0, 100.0),
    RoomType.OFFICE: (4.0, 200.0),
    RoomType.PLANT_ROOM: (2.0, 200.0),
    RoomType.PARKING: (10.0, 2000.0),
}


@lru_cache(maxsize=1)
def _compiled_table() -> tuple[tuple[RoomType, tuple[re.Pattern[str], ...]], ...]:
    return tuple(
        (rt, tuple(re.compile(rf"(?<![A-Z]){re.escape(kw)}(?![A-Z])") for kw in kws))
        for rt, kws in _KEYWORDS
    )


def _normalize_label(label: str) -> str:
    s = str(label).upper().replace("²", "2")
    return re.sub(r"[^A-Z0-9]+", " ", s).strip()


def classify_label(label: str) -> tuple[RoomType, float]:
    """Keyword classification. Returns (room_type, confidence).

    When several types match, the one whose keyword ends last wins (English head
    noun: "KITCHEN STORE" -> STORE) and confidence drops to 0.7.
    """
    norm = _normalize_label(label)
    if not norm:
        return RoomType.UNKNOWN, 0.2
    best: dict[RoomType, tuple[int, int]] = {}
    for order, (rtype, rxs) in enumerate(_compiled_table()):
        for rx in rxs:
            for m in rx.finditer(norm):
                key = (m.end(), -order)
                if rtype not in best or key > best[rtype]:
                    best[rtype] = key
    if not best:
        base = re.sub(r"\s*\d+$", "", norm)
        exact = _EXACT_LABELS.get(base)
        if exact is not None:
            return exact, 0.8
        return RoomType.UNKNOWN, 0.3
    winner = max(best.items(), key=lambda kv: kv[1])[0]
    return winner, (0.9 if len(best) == 1 else 0.7)


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #
def _resolve_storey_id(drawing: Any, storey_id: str | None) -> str:
    if storey_id:
        return str(storey_id)
    v = _attr(drawing, "storey_id", "storey", "level_id", "level")
    if v is not None:
        return str(_attr(v, "id", "storey_id", default=v))
    return "UNASSIGNED"


def classify_rooms(
    drawing: Any,
    storey_id: str | None = None,
    config: RoomClassifierConfig | None = None,
) -> list[Room]:
    """Extract and classify rooms from an ARCHITECTURAL ParsedDrawing."""
    cfg = config or RoomClassifierConfig()
    ents = normalize_entities(drawing, cfg.unit_scale_to_mm)
    sid = _resolve_storey_id(drawing, storey_id)

    kept = [c for c in _extract_candidates(ents, cfg) if c.area_m2 >= cfg.min_area_m2]
    kept = _dedupe(kept)
    kept.sort(key=lambda c: (round(c.cx), round(c.cy), round(c.area_m2, 3)))

    buckets = _assign_texts(kept, _collect_texts(ents, cfg))

    rooms: list[Room] = []
    for idx, (c, bucket) in enumerate(zip(kept, buckets), start=1):
        bucket.sort(key=lambda t: (-round(t[0][1] / 100.0), t[0][0]))
        label = " ".join(t for _, t in bucket)
        rtype, conf = classify_label(label)
        flags = list(c.flags)
        if c.area_m2 > cfg.site_boundary_area_m2:
            rtype, conf = RoomType.EXTERNAL, 0.5
            flags.append("SITE_BOUNDARY")
        else:
            rng = _AREA_RANGES.get(rtype)
            if rng is not None and not (rng[0] <= c.area_m2 <= rng[1]):
                conf = conf * 0.8
                flags.append("AREA_ATYPICAL")
        rooms.append(
            Room(
                id=f"{sid}:R{idx:03d}",
                label=label,
                room_type=rtype,
                polygon=c.ring,
                area_m2=round(c.area_m2, 6),
                perimeter_m=round(c.perimeter_m, 6),
                storey_id=sid,
                confidence=round(min(max(conf, 0.0), 1.0), 4),
                flags=flags,
            )
        )
    return rooms
