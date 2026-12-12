"""Default BIM element measurement. Dimensions in metres; bar data in millimetres.

These are fallback measurers. To use an existing takeoff service instead:
    register_takeoff("roof", my_roof_function)   # fn(entity, project_entities) -> list[Line]
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Any, Callable, Mapping

# Project section scheme (A = Excavation ... P = Drainage), as briefed.
# NOT the published CESMM4 class letters. Edit here to change.
SECTIONS = {
    "A": "Excavation", "E": "Concrete", "F": "Formwork", "G": "Reinforcement",
    "H": "Walling", "J": "Roofing", "K": "Windows and doors", "L": "Finishes",
    "P": "Drainage",
}

OPENING_DEDUCTION_THRESHOLD_M2 = 0.5  # deduct openings strictly larger than this

# Which existing router each type belongs to (reference for wiring adapters).
TAKEOFF_ROUTES = {
    "wall": "/api/takeoff/superstructure",
    "beam": "/api/takeoff/rc-superstructure",
    "column": "/api/takeoff/rc-superstructure",
    "slab": "/api/takeoff/rc-superstructure",
    "stair": "/api/takeoff/stairs",
    "roof": "/api/takeoff/roof",
    "manhole": "/api/takeoff/manholes",
    "septic": "/api/takeoff/septic",
    "window": "/api/takeoff/doors-windows",
    "door": "/api/takeoff/doors-windows",
}

BAR_KG_PER_M = {8: 0.395, 10: 0.617, 12: 0.888, 16: 1.579, 20: 2.466,
                25: 3.854, 32: 6.313, 40: 9.864}


class MeasurementError(ValueError):
    pass


@dataclass(frozen=True)
class Line:
    item_code: str
    section: str
    description: str
    quantity: float
    unit: str
    informational: bool = False  # shown, never priced


Entity = Mapping[str, Any]


def num(src: Entity, key: str, default: float | None = None, *, zero_ok: bool = False) -> float:
    value = src.get(key, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise MeasurementError(f"'{key}' is required and must be a number")
    if not math.isfinite(value) or value > 100_000 or value < 0 or (value == 0 and not zero_ok):
        raise MeasurementError(f"'{key}' is out of range: {value}")
    return float(value)


def tag(src: Entity, key: str, default: str) -> str:
    """Short specification label used in item codes and descriptions."""
    value = str(src.get(key, default))
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ./_-]{0,39}", value):
        raise MeasurementError(f"'{key}' has unsupported characters or length")
    return value


def bar_cut_length_mm(shape: str, dims: Entity, dia: int) -> float:
    """BS 8666 cutting length for shapes 00, 11, 21, 51, rounded up to 25 mm.

    Check these formulae against your copy of the standard before relying on them.
    """
    r = (2.0 if dia <= 16 else 3.5) * dia  # minimum scheduling radius
    if shape == "00":
        length = num(dims, "A")
    elif shape == "11":
        length = num(dims, "A") + num(dims, "B") - 0.5 * r - dia
    elif shape == "21":
        length = num(dims, "A") + num(dims, "B") + num(dims, "C") - r - 2 * dia
    elif shape == "51":
        length = 2 * (num(dims, "A") + num(dims, "B") + num(dims, "C")) - 2.5 * r - 5 * dia
    else:
        raise MeasurementError(f"unsupported BS 8666 shape code '{shape}' (have 00, 11, 21, 51)")
    if length <= 0:
        raise MeasurementError(f"bar dimensions give a non-positive length for shape {shape}")
    return math.ceil(round(length, 6) / 25) * 25


def rebar_lines(entity: Entity) -> list[Line]:
    """Only measures scheduled bars. Never estimates from a kg/m3 ratio."""
    out = []
    for bar in entity.get("rebar") or []:
        dia = bar.get("diameter_mm")
        if dia not in BAR_KG_PER_M:
            raise MeasurementError(f"unsupported bar diameter: {dia}")
        count = num(bar, "count")
        if count != int(count):
            raise MeasurementError("'count' must be a whole number")
        length_m = bar_cut_length_mm(str(bar.get("shape_code", "00")), bar.get("dims_mm") or {}, dia) / 1000
        out.append(Line(f"G.REBAR.Y{dia}", "G", f"High yield reinforcement, {dia} mm",
                        count * length_m * BAR_KG_PER_M[dia], "kg"))
    return out


def concrete(entity: Entity, volume: float) -> Line:
    grade = tag(entity, "concrete_grade", "C25")
    return Line(f"E.CONC.{grade}", "E", f"In situ concrete, grade {grade}", volume, "m3")


def formwork(member: str, area: float) -> Line:
    return Line(f"F.FWK.{member.upper()}", "F", f"Formwork to {member}s", area, "m2")


def _opening_areas(wall: Entity, entities: Mapping[str, Entity]) -> list[float]:
    """Openings listed on the wall, plus doors/windows hosted on it (matched by id)."""
    openings: dict[str, float] = {}
    for i, o in enumerate(wall.get("openings") or []):
        openings[str(o.get("id", f"inline-{i}"))] = num(o, "width") * num(o, "height")
    for eid, e in entities.items():
        if e.get("type") in ("door", "window") and e.get("host_id") == wall.get("id"):
            openings[eid] = num(e, "width") * num(e, "height")  # element wins over inline
    return list(openings.values())


def wall(e: Entity, entities: Mapping[str, Entity]) -> list[Line]:
    gross = num(e, "length") * num(e, "height")
    openings = _opening_areas(e, entities)
    if sum(openings) > gross + 1e-9:
        raise MeasurementError("openings are larger than the wall")
    net = gross - sum(a for a in openings if a > OPENING_DEDUCTION_THRESHOLD_M2 + 1e-9)
    thk = round(num(e, "thickness", 0.2) * 1000)
    material = tag(e, "material", "block")
    faces = e.get("plaster_faces", 1)
    if faces not in (0, 1, 2):
        raise MeasurementError("'plaster_faces' must be 0, 1 or 2")
    lines = [Line(f"H.WALL.{material}.{thk}", "H", f"{thk} mm {material} walling", net, "m2")]
    if faces:
        lines.append(Line("L.PLASTER.WALL", "L", "wall_plaster: plaster to walls", net * faces, "m2"))
    return lines


def beam(e: Entity, _) -> list[Line]:
    length, b, d = num(e, "length"), num(e, "width"), num(e, "depth")
    return [concrete(e, length * b * d), formwork("beam", length * (b + 2 * d)), *rebar_lines(e)]


def column(e: Entity, _) -> list[Line]:
    h = num(e, "height")
    if "diameter" in e:
        dia = num(e, "diameter")
        area, perimeter = math.pi * dia ** 2 / 4, math.pi * dia
    else:
        b, d = num(e, "width"), num(e, "depth")
        area, perimeter = b * d, 2 * (b + d)
    return [concrete(e, area * h), formwork("column", perimeter * h), *rebar_lines(e)]


def slab(e: Entity, _) -> list[Line]:
    if e.get("openings"):
        raise MeasurementError("slab openings are not supported yet")
    length, width, t = num(e, "length"), num(e, "width"), num(e, "thickness")
    area = length * width
    edges = 2 * (length + width) * t
    soffit = 0 if e.get("ground_bearing") is True else area
    return [
        Line("E.SLAB.AREA", "E", "Slab plan area (for information)", area, "m2", informational=True),
        concrete(e, area * t),
        formwork("slab", soffit + edges),
        *rebar_lines(e),
    ]


def stair(e: Entity, _) -> list[Line]:
    """One straight flight. Landings are not included."""
    n = num(e, "risers")
    if n != int(n):
        raise MeasurementError("'risers' must be a whole number")
    rise, going = num(e, "rise"), num(e, "going")
    width, waist = num(e, "width"), num(e, "waist")
    slope = n * math.hypot(rise, going)
    side = slope * waist + n * rise * going / 2
    return [concrete(e, side * width),
            formwork("stair", slope * width + n * rise * width + 2 * side),
            *rebar_lines(e)]


def roof(e: Entity, _) -> list[Line]:
    pitch = num(e, "pitch_deg", zero_ok=True)
    if pitch >= 80:
        raise MeasurementError("'pitch_deg' must be below 80")
    covering = tag(e, "covering", "iron-sheet")
    area = num(e, "plan_area") / math.cos(math.radians(pitch))
    return [Line(f"J.ROOF.{covering}", "J", f"Roof covering, {covering}", area, "m2")]


def _chamber(e: Entity, code: str, label: str) -> list[Line]:
    """Net excavation (no working space) plus an enumerated chamber."""
    length, width, depth = num(e, "length"), num(e, "width"), num(e, "depth")
    t = num(e, "wall_thickness", 0.2)
    base = num(e, "base_thickness", 0.15)
    volume = (length + 2 * t) * (width + 2 * t) * (depth + base)
    size = f"{round(length * 1000)}x{round(width * 1000)}x{round(depth * 1000)}"
    return [
        Line(f"A.EXC.{code}", "A", f"Excavation for {label.lower()}s", volume, "m3"),
        Line(f"P.{code}.{size}", "P", f"{label} {size} mm internal", 1, "nr"),
    ]


def manhole(e: Entity, _) -> list[Line]:
    return _chamber(e, "MH", "Manhole")


def septic(e: Entity, _) -> list[Line]:
    return _chamber(e, "SEPTIC", "Septic tank")


def _joinery(e: Entity, kind: str) -> list[Line]:
    size = f"{round(num(e, 'width') * 1000)}x{round(num(e, 'height') * 1000)}"
    spec = tag(e, "spec", "standard")
    return [Line(f"K.{kind.upper()}.{spec}.{size}", "K", f"{kind.title()} {size} mm, {spec}", 1, "nr")]


Takeoff = Callable[[Entity, Mapping[str, Entity]], "list[Line]"]
TAKEOFFS: dict[str, Takeoff] = {
    "wall": wall, "beam": beam, "column": column, "slab": slab, "stair": stair,
    "roof": roof, "manhole": manhole, "septic": septic,
    "window": lambda e, _: _joinery(e, "window"),
    "door": lambda e, _: _joinery(e, "door"),
}


def register_takeoff(entity_type: str, fn: Takeoff) -> None:
    TAKEOFFS[entity_type] = fn


def measure(entity: Entity, entities: Mapping[str, Entity]) -> list[Line]:
    fn = TAKEOFFS.get(entity.get("type"))
    if fn is None:
        raise MeasurementError(f"unsupported entity type: {entity.get('type')!r}")
    try:
        return fn(entity, entities)
    except (AttributeError, TypeError) as exc:  # malformed nested data
        raise MeasurementError("malformed entity data") from exc
