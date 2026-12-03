"""NRM2-based Bill of Quantities generator.

Consumes the spatial models produced by ``cad_intelligence`` (``Room``,
``Aperture``, ``MEPModel``, ``StoreyStack``) and emits a priced ``BOQ``.

The cad_intelligence models are read by duck typing (attribute names below),
so any Pydantic v2 model - or plain object / dict - exposing them works:

    Room        id|room_id|uid|name, polygon|boundary|points|outline|vertices
                ([(x, y), ...] / objects with .x .y / dicts), optional area,
                storey_id|storey|level_id|level
    Aperture    id, type|aperture_type|kind ("DOOR" / "WINDOW", enum or str),
                width + height (m) or area, storey_id|storey|level,
                optional is_external (False => internal, never deducted)
    MEPModel    entities (or electrical_entities / plumbing_fixtures /
                mechanical_equipment ...), each with type|entity_type|
                fixture_type|equipment_type, optional discipline, count
    StoreyStack storeys|levels|floors, each with id|name, elevation (m),
                optional height

All rates are indicative placeholders in KES - edit the constants below.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from enum import Enum
from typing import TYPE_CHECKING, Any, Literal

from pydantic import BaseModel, Field

if TYPE_CHECKING:  # pragma: no cover - typing only
    from cad_intelligence import Aperture, MEPModel, Room, StoreyStack

# ---------------------------------------------------------------------------
# EDITABLE CONSTANTS
# ---------------------------------------------------------------------------

# Geometry / measurement rules ------------------------------------------------
DEFAULT_STOREY_HEIGHT_M = 3.0
EXTERNAL_WALL_THICKNESS_M = 0.2
SCREED_THICKNESS_M = 0.05
SLAB_THICKNESS_M = 0.15
OPENING_DEDUCTION_THRESHOLD_M2 = 0.5  # openings strictly larger are deducted
COORD_PRECISION_DP = 3  # edge matching tolerance (1 mm)
DEFAULT_STOREY_KEY = "default"

# NRM2 codes ------------------------------------------------------------------
CODE_WALL_CONCRETE = "14.1.1.1"
CODE_WALL_MASONRY = "14.2.1.1"
CODE_SLAB = "11.3.1.1"
CODE_SCREED = "20.1.1.1"
CODE_FLOOR_FINISH = "25.1.1.1"
CODE_DOOR = "22.1.1.1"
CODE_DOOR_FRAME = "22.1.2.1"
CODE_WINDOW = "22.5.1.1"
CODE_MEP_ELECTRICAL = "63.1.1.1"
CODE_MEP_PLUMBING = "53.1.1.1"
CODE_MEP_MECHANICAL = "58.1.1.1"
CODE_MEP_UNCLASSIFIED = "00.0.0.0"

# Unit rates, KES (indicative; replace with current market / tender rates) ----
RATES_KES: dict[str, float | None] = {
    CODE_WALL_CONCRETE: 28_500.0,  # m3, reinforced concrete wall
    CODE_WALL_MASONRY: 13_500.0,  # m3, 200mm block walling
    CODE_SLAB: 24_000.0,  # m3, reinforced concrete slab
    CODE_SCREED: 14_000.0,  # m3, cement-sand screed
    CODE_FLOOR_FINISH: 2_200.0,  # m2, ceramic tile finish
    CODE_DOOR: 18_000.0,  # nr, door leaf + ironmongery
    CODE_DOOR_FRAME: 1_200.0,  # m, door frame
    CODE_WINDOW: 15_000.0,  # nr, window incl. glazing
}

ELECTRICAL_RATES_KES: dict[str, float | None] = {  # nr
    "SOCKET": 2_800.0,
    "SWITCH": 1_800.0,
    "LIGHT": 4_500.0,
    "DISTRIBUTION_BOARD": 45_000.0,
}
PLUMBING_RATES_KES: dict[str, float | None] = {  # nr
    "WC": 28_000.0,
    "BASIN": 15_000.0,
    "SINK": 18_000.0,
    "SHOWER": 22_000.0,
    "BATH": 35_000.0,
    "URINAL": 20_000.0,
    "FLOOR_DRAIN": 4_500.0,
}
MECHANICAL_ALLOWANCES_KES: dict[str, float | None] = {  # lump sum per unit
    "AHU": 850_000.0,
    "FCU": 120_000.0,
}
MEP_RATES_KES: dict[str, dict[str, float | None]] = {
    "ELECTRICAL": ELECTRICAL_RATES_KES,
    "PLUMBING": PLUMBING_RATES_KES,
    "MECHANICAL": MECHANICAL_ALLOWANCES_KES,
}
MEP_CODES: dict[str, str] = {
    "ELECTRICAL": CODE_MEP_ELECTRICAL,
    "PLUMBING": CODE_MEP_PLUMBING,
    "MECHANICAL": CODE_MEP_MECHANICAL,
}
MEP_TYPE_ALIASES: dict[str, str] = {
    "SOCKET_OUTLET": "SOCKET",
    "POWER_SOCKET": "SOCKET",
    "LUMINAIRE": "LIGHT",
    "LIGHT_FITTING": "LIGHT",
    "LIGHT_SWITCH": "SWITCH",
    "DB": "DISTRIBUTION_BOARD",
    "WATER_CLOSET": "WC",
    "TOILET": "WC",
    "WASH_HAND_BASIN": "BASIN",
    "WHB": "BASIN",
    "SHOWER_TRAY": "SHOWER",
    "AIR_HANDLING_UNIT": "AHU",
    "FAN_COIL_UNIT": "FCU",
}

# Confidence scores (0-1) -----------------------------------------------------
CONF_WALL_UNSHARED = 0.7
CONF_WALL_ALL_EDGES = 0.5
CONF_DEFAULT_HEIGHT_PENALTY = 0.1
CONF_FLOOR = 0.9
CONF_DOOR = 0.9
CONF_DOOR_FRAME = 0.85
CONF_WINDOW = 0.9
CONF_MEP_PRICED = 0.6
CONF_MEP_MECHANICAL = 0.5
CONF_MEP_NO_RATE = 0.3
CONF_MEP_UNCLASSIFIED = 0.2

_MEP_COLLECTIONS = (
    "entities",
    "electrical_entities",
    "electrical",
    "plumbing_fixtures",
    "plumbing",
    "fixtures",
    "mechanical_equipment",
    "mechanical",
    "equipment",
)

Unit = Literal["m", "m2", "m3", "nr", "sum", "kg"]

# ---------------------------------------------------------------------------
# OUTPUT MODELS
# ---------------------------------------------------------------------------


class BOQItem(BaseModel):
    nrm2_code: str
    description: str
    unit: Unit
    quantity: float = Field(ge=0)
    rate_kes: float | None = Field(default=None, ge=0)
    amount_kes: float | None = None
    source: str
    confidence: float = Field(ge=0, le=1)


class BOQ(BaseModel):
    project_id: str
    items: list[BOQItem] = Field(default_factory=list)
    total_cost_estimate: float | None = None

    def by_code(self, code: str) -> list[BOQItem]:
        return [i for i in self.items if i.nrm2_code == code]

    def quantity_for(self, code: str) -> float:
        return sum(i.quantity for i in self.by_code(code))


# ---------------------------------------------------------------------------
# DUCK-TYPING HELPERS
# ---------------------------------------------------------------------------


def _first_attr(obj: Any, names: Iterable[str], default: Any = None) -> Any:
    if obj is None:
        return default
    for name in names:
        value = obj.get(name) if isinstance(obj, dict) else getattr(obj, name, None)
        if value is not None:
            return value
    return default


def _num(obj: Any, names: Iterable[str], default: float | None = None) -> float | None:
    value = _first_attr(obj, names)
    if value is None or isinstance(value, bool):
        return default
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    return f if math.isfinite(f) else default


def _norm(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        value = value.value if isinstance(value, str) else value.name
    return str(value).strip().upper().replace("-", "_").replace(" ", "_")


def _as_key(value: Any) -> str:
    if isinstance(value, Enum):
        value = value.value
    if isinstance(value, (str, int, float)):
        return str(value)
    inner = _first_attr(value, ("id", "storey_id", "name"))
    return str(inner) if inner is not None else str(value)


def _storey_key(obj: Any) -> str:
    value = _first_attr(obj, ("storey_id", "storey", "level_id", "level", "floor_id"))
    return DEFAULT_STOREY_KEY if value is None else _as_key(value)


def _entity_id(obj: Any, names: Iterable[str], index: int) -> str:
    value = _first_attr(obj, names)
    return str(value) if value is not None else str(index)


def _xy(point: Any) -> tuple[float, float]:
    if isinstance(point, dict):
        return float(point["x"]), float(point["y"])
    if hasattr(point, "x") and hasattr(point, "y"):
        return float(point.x), float(point.y)
    return float(point[0]), float(point[1])


def _room_points(room: Any) -> list[tuple[float, float]]:
    raw = _first_attr(room, ("polygon", "boundary", "points", "outline", "vertices"))
    if raw is None:
        return []
    try:
        pts = [_xy(p) for p in raw]
    except (TypeError, KeyError, IndexError, ValueError):
        return []
    if len(pts) > 1 and pts[0] == pts[-1]:
        pts.pop()
    return pts


def polygon_area(pts: list[tuple[float, float]]) -> float:
    """Shoelace area (m2) of a simple polygon."""
    if len(pts) < 3:
        return 0.0
    s = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]))
    return abs(s) / 2.0


def _edge_key(
    a: tuple[float, float], b: tuple[float, float]
) -> tuple[tuple[float, float], tuple[float, float]] | None:
    ra = (round(a[0], COORD_PRECISION_DP), round(a[1], COORD_PRECISION_DP))
    rb = (round(b[0], COORD_PRECISION_DP), round(b[1], COORD_PRECISION_DP))
    if ra == rb:
        return None
    return (ra, rb) if ra <= rb else (rb, ra)


def _aperture_kind(ap: Any) -> Literal["DOOR", "WINDOW"] | None:
    t = _norm(_first_attr(ap, ("type", "aperture_type", "kind", "category")))
    if t in ("DOOR", "DOORS"):
        return "DOOR"
    if t in ("WINDOW", "WINDOWS"):
        return "WINDOW"
    return None


def _opening_dims(ap: Any) -> tuple[float | None, float | None]:
    return (
        _num(ap, ("width", "width_m", "w")),
        _num(ap, ("height", "height_m", "h")),
    )


def _opening_area(ap: Any) -> float | None:
    w, h = _opening_dims(ap)
    if w is not None and h is not None:
        return w * h
    return _num(ap, ("area", "area_m2"))


def _storey_heights(stack: Any) -> dict[str, tuple[float, bool]]:
    """storey key -> (height_m, derived_from_stack). Elevation deltas win."""
    if stack is None:
        return {}
    raw = stack if isinstance(stack, (list, tuple)) else _first_attr(
        stack, ("storeys", "levels", "floors")
    )
    if not raw:
        return {}
    entries: list[tuple[str, float | None, float | None]] = []
    for i, s in enumerate(raw):
        ident = _first_attr(s, ("id", "storey_id", "name", "level"))
        key = _as_key(ident) if ident is not None else str(i)
        elev = _num(s, ("elevation", "elevation_m", "elev", "z"))
        explicit = _num(s, ("height", "storey_height", "floor_to_floor_height"))
        entries.append((key, elev, explicit))

    result: dict[str, tuple[float, bool]] = {}
    with_elev = sorted((e for e in entries if e[1] is not None), key=lambda e: e[1])  # type: ignore[arg-type,return-value]
    for i, (key, elev, explicit) in enumerate(with_elev):
        h: float | None = None
        if i + 1 < len(with_elev):
            delta = with_elev[i + 1][1] - elev  # type: ignore[operator]
            if delta > 0:
                h = delta
        if h is None and explicit is not None and explicit > 0:
            h = explicit
        if h is not None:
            result[key] = (h, True)
    for key, elev, explicit in entries:
        if elev is None and explicit is not None and explicit > 0:
            result[key] = (explicit, True)
    return result


def _mep_entities(mep: Any) -> list[Any]:
    if mep is None:
        return []
    if isinstance(mep, (list, tuple)):
        return list(mep)
    seen: set[int] = set()
    out: list[Any] = []
    for name in _MEP_COLLECTIONS:
        value = _first_attr(mep, (name,))
        if isinstance(value, (list, tuple)):
            for e in value:
                if id(e) not in seen:
                    seen.add(id(e))
                    out.append(e)
    return out


def _q(x: float) -> float:
    return round(x, 4)


# ---------------------------------------------------------------------------
# GENERATOR
# ---------------------------------------------------------------------------


class BOQGenerator:
    """Builds a BOQ from rooms, apertures, MEP model and storey stack."""

    def __init__(
        self,
        *,
        rates: Mapping[str, float | None] | None = None,
        mep_rates: Mapping[str, Mapping[str, float | None]] | None = None,
        wall_material: Literal["masonry", "concrete"] = "masonry",
        wall_perimeter_mode: Literal["unshared", "all"] = "unshared",
        default_storey_height_m: float = DEFAULT_STOREY_HEIGHT_M,
        wall_thickness_m: float = EXTERNAL_WALL_THICKNESS_M,
        screed_thickness_m: float = SCREED_THICKNESS_M,
        slab_thickness_m: float = SLAB_THICKNESS_M,
        deduction_threshold_m2: float = OPENING_DEDUCTION_THRESHOLD_M2,
    ) -> None:
        if wall_material not in ("masonry", "concrete"):
            raise ValueError(f"wall_material must be 'masonry' or 'concrete', got {wall_material!r}")
        if wall_perimeter_mode not in ("unshared", "all"):
            raise ValueError(f"wall_perimeter_mode must be 'unshared' or 'all', got {wall_perimeter_mode!r}")
        self.wall_material = wall_material
        self.wall_perimeter_mode = wall_perimeter_mode
        self.default_storey_height_m = default_storey_height_m
        self.wall_thickness_m = wall_thickness_m
        self.screed_thickness_m = screed_thickness_m
        self.slab_thickness_m = slab_thickness_m
        self.deduction_threshold_m2 = deduction_threshold_m2
        self._rates: dict[str, float | None] = {**RATES_KES, **(rates or {})}
        self._mep_rates: dict[str, dict[str, float | None]] = {
            d: dict(t) for d, t in MEP_RATES_KES.items()
        }
        for discipline, table in (mep_rates or {}).items():
            self._mep_rates.setdefault(_norm(discipline), {}).update(
                {_norm(k): v for k, v in table.items()}
            )

    # -- public ------------------------------------------------------------

    def generate(
        self,
        project_id: str,
        rooms: Iterable[Room] | None,
        apertures: Iterable[Aperture] | None = None,
        mep_model: MEPModel | None = None,
        storey_stack: StoreyStack | None = None,
    ) -> BOQ:
        room_list = list(rooms or [])
        aperture_list = list(apertures or [])
        heights = _storey_heights(storey_stack)

        items: list[BOQItem] = []
        items += self._wall_items(room_list, aperture_list, heights)
        items += self._floor_items(room_list)
        items += self._aperture_items(aperture_list)
        items += self._mep_items(mep_model)

        amounts = [i.amount_kes for i in items if i.amount_kes is not None]
        total = round(sum(amounts), 2) if amounts else None
        return BOQ(project_id=project_id, items=items, total_cost_estimate=total)

    # -- item factory --------------------------------------------------------

    def _item(
        self,
        code: str,
        description: str,
        unit: Unit,
        quantity: float,
        rate: float | None,
        source: str,
        confidence: float,
    ) -> BOQItem:
        qty = _q(quantity)
        return BOQItem(
            nrm2_code=code,
            description=description,
            unit=unit,
            quantity=qty,
            rate_kes=rate,
            amount_kes=round(qty * rate, 2) if rate is not None else None,
            source=source,
            confidence=max(0.0, min(1.0, confidence)),
        )

    # -- walls ---------------------------------------------------------------

    def _external_perimeter(self, rooms: list[Any]) -> float:
        counts: Counter[Any] = Counter()
        lengths: dict[Any, float] = {}
        for room in rooms:
            pts = _room_points(room)
            n = len(pts)
            if n < 2:
                continue
            for i in range(n):
                a, b = pts[i], pts[(i + 1) % n]
                key = _edge_key(a, b)
                if key is None:
                    continue
                counts[key] += 1
                lengths[key] = math.dist(a, b)
        if self.wall_perimeter_mode == "all":
            return sum(counts[k] * lengths[k] for k in counts)
        return sum(lengths[k] for k, c in counts.items() if c == 1)

    def _wall_items(
        self,
        rooms: list[Any],
        apertures: list[Any],
        heights: dict[str, tuple[float, bool]],
    ) -> list[BOQItem]:
        by_storey: dict[str, list[Any]] = defaultdict(list)
        for room in rooms:
            by_storey[_storey_key(room)].append(room)

        openings: dict[str, list[float]] = defaultdict(list)
        for ap in apertures:
            if _aperture_kind(ap) is None:
                continue
            if _first_attr(ap, ("is_external", "external")) is False:
                continue
            area = _opening_area(ap)
            if area is not None and area > self.deduction_threshold_m2:
                openings[_storey_key(ap)].append(area)

        code = CODE_WALL_CONCRETE if self.wall_material == "concrete" else CODE_WALL_MASONRY
        base_conf = CONF_WALL_ALL_EDGES if self.wall_perimeter_mode == "all" else CONF_WALL_UNSHARED
        items: list[BOQItem] = []
        for key, storey_rooms in by_storey.items():
            perimeter = self._external_perimeter(storey_rooms)
            if perimeter <= 0:
                continue
            height, from_stack = heights.get(key, (self.default_storey_height_m, False))
            gross = perimeter * height
            deducted = min(sum(openings.get(key, [])), gross)
            volume = (gross - deducted) * self.wall_thickness_m
            if volume <= 0:
                continue
            desc = (
                f"External {self.wall_material} wall {self.wall_thickness_m * 1000:.0f}mm thick, "
                f"storey {key}, h={height:.2f}m; gross {gross:.2f} m2, "
                f"less {len(openings.get(key, []))} opening(s) >{self.deduction_threshold_m2} m2 "
                f"= {deducted:.2f} m2"
            )
            conf = base_conf - (0.0 if from_stack else CONF_DEFAULT_HEIGHT_PENALTY)
            items.append(
                self._item(code, desc, "m3", volume, self._rates.get(code), f"storey:{key}", conf)
            )
        return items

    # -- floors --------------------------------------------------------------

    @staticmethod
    def _room_area(room: Any) -> float:
        stated = _num(room, ("area", "area_m2", "floor_area"))
        if stated is not None and stated > 0:
            return stated
        return polygon_area(_room_points(room))

    def _floor_items(self, rooms: list[Any]) -> list[BOQItem]:
        items: list[BOQItem] = []
        for idx, room in enumerate(rooms):
            area = self._room_area(room)
            if area <= 0:
                continue
            rid = _entity_id(room, ("id", "room_id", "uid", "name"), idx)
            name = _first_attr(room, ("name", "label"))
            label = f"room {rid}" + (f" ({name})" if name and str(name) != rid else "")
            src = f"room:{rid}"
            items.append(self._item(
                CODE_SLAB, f"Structural slab {self.slab_thickness_m * 1000:.0f}mm, {label}",
                "m3", area * self.slab_thickness_m, self._rates.get(CODE_SLAB), src, CONF_FLOOR))
            items.append(self._item(
                CODE_SCREED, f"Cement-sand screed {self.screed_thickness_m * 1000:.0f}mm, {label}",
                "m3", area * self.screed_thickness_m, self._rates.get(CODE_SCREED), src, CONF_FLOOR))
            items.append(self._item(
                CODE_FLOOR_FINISH, f"Floor finish, {label}",
                "m2", area, self._rates.get(CODE_FLOOR_FINISH), src, CONF_FLOOR))
        return items

    # -- doors & windows -----------------------------------------------------

    def _aperture_items(self, apertures: list[Any]) -> list[BOQItem]:
        doors: list[BOQItem] = []
        windows: list[BOQItem] = []
        for idx, ap in enumerate(apertures):
            kind = _aperture_kind(ap)
            if kind is None:
                continue
            aid = _entity_id(ap, ("id", "aperture_id", "uid", "name"), idx)
            src = f"aperture:{aid}"
            w, h = _opening_dims(ap)
            dims = f" {w:.2f}x{h:.2f}m" if w is not None and h is not None else ""
            if kind == "DOOR":
                doors.append(self._item(
                    CODE_DOOR, f"Door{dims}, ref {aid}", "nr", 1.0,
                    self._rates.get(CODE_DOOR), src, CONF_DOOR))
                if w is not None and h is not None and w > 0 and h > 0:
                    doors.append(self._item(
                        CODE_DOOR_FRAME, f"Door frame, perimeter of opening{dims}, ref {aid}",
                        "m", 2 * (w + h), self._rates.get(CODE_DOOR_FRAME), src, CONF_DOOR_FRAME))
            else:
                windows.append(self._item(
                    CODE_WINDOW, f"Window{dims}, ref {aid}", "nr", 1.0,
                    self._rates.get(CODE_WINDOW), src, CONF_WINDOW))
        return doors + windows

    # -- MEP -----------------------------------------------------------------

    def _classify_mep(self, entity: Any) -> tuple[str, str]:
        raw = _norm(_first_attr(
            entity, ("type", "entity_type", "fixture_type", "equipment_type", "category", "kind")))
        tkey = MEP_TYPE_ALIASES.get(raw, raw) or "UNKNOWN"
        for discipline, table in self._mep_rates.items():
            if tkey in table:
                return discipline, tkey
        d = _norm(_first_attr(entity, ("discipline", "system", "domain")))
        if d.startswith("ELEC"):
            return "ELECTRICAL", tkey
        if d.startswith("PLUMB"):
            return "PLUMBING", tkey
        if d.startswith("MECH") or d == "HVAC":
            return "MECHANICAL", tkey
        return "UNCLASSIFIED", tkey

    def _mep_items(self, mep: Any) -> list[BOQItem]:
        aggregated: dict[tuple[str, str], float] = {}
        mechanical: list[BOQItem] = []
        for idx, entity in enumerate(_mep_entities(mep)):
            discipline, tkey = self._classify_mep(entity)
            count = _num(entity, ("count", "quantity", "qty"), 1.0)
            if count is None or count <= 0:
                continue
            rate = self._mep_rates.get(discipline, {}).get(tkey)
            if discipline == "MECHANICAL" and tkey in self._mep_rates["MECHANICAL"]:
                eid = _entity_id(entity, ("id", "entity_id", "uid", "name"), idx)
                mechanical.append(self._item(
                    CODE_MEP_MECHANICAL, f"Mechanical allowance (lump sum), {tkey} {eid}",
                    "sum", count, rate, f"mep:mechanical:{eid}", CONF_MEP_MECHANICAL))
            else:
                aggregated[(discipline, tkey)] = aggregated.get((discipline, tkey), 0.0) + count

        items: list[BOQItem] = []
        for (discipline, tkey), qty in aggregated.items():
            rate = self._mep_rates.get(discipline, {}).get(tkey)
            if discipline == "UNCLASSIFIED":
                conf, desc = CONF_MEP_UNCLASSIFIED, f"Unclassified MEP entity: {tkey}"
            elif rate is None:
                conf, desc = CONF_MEP_NO_RATE, f"{discipline.title()} item (no rate): {tkey}"
            else:
                conf, desc = CONF_MEP_PRICED, f"{discipline.title()} allowance: {tkey}"
            items.append(self._item(
                MEP_CODES.get(discipline, CODE_MEP_UNCLASSIFIED), desc, "nr", qty, rate,
                f"mep:{discipline.lower()}:{tkey}", conf))
        return items + mechanical
