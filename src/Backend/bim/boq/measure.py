"""Measurement rules: canonical entity -> measured quantities keyed by rate_table key.

These rules are self-contained (metric, net-of-openings, CSMM-style). Each rule
returns (rate_key, quantity) pairs; the service attaches storey / entity id,
looks up the section and rate, and groups.

To make BIM-ENG-11 the source of truth, register its measurer for a type with
`register_rule(type, fn)`; the signature is `fn(entity, ctx) -> list[(key, qty)]`.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

from .models import CanonicalEntity

Measure = list[tuple[str, float]]

BLINDING_THICKNESS = 0.05  # m, plain concrete under footings
HARDCORE_THICKNESS = 0.15  # m, under ground slabs

# Default reinforcement densities, kg per m³ of concrete, and bar diameters.
REBAR_DEFAULTS = {
    "column": (180.0, 16),
    "beam": (150.0, 16),
    "suspended_slab": (100.0, 12),
    "ground_slab": (40.0, 10),
    "footing": (90.0, 12),
    "concrete_wall": (80.0, 12),
}
REBAR_DIAMETERS = (8, 10, 12, 16, 20)
CONCRETE_GRADE_KEYS = {"G20": "concrete_grade20", "G25": "concrete_grade25", "G30": "concrete_grade30"}
BLOCK_THICKNESSES = {100: "blockwork_100", 150: "blockwork_150", 200: "blockwork_200"}


class MeasureError(ValueError):
    """The entity cannot be measured as given (missing or unsupported property)."""


@dataclass
class MeasureContext:
    """Cross-entity information a rule may need."""

    opening_area_by_host: dict[str, float] = field(default_factory=dict)


def _need(e: CanonicalEntity, *names: str) -> list[float]:
    values = []
    for name in names:
        v = getattr(e, name)
        if v is None:
            raise MeasureError(f"{e.type} '{e.id}' needs '{name}'")
        values.append(v)
    return values


def _concrete_key(e: CanonicalEntity) -> str:
    try:
        return CONCRETE_GRADE_KEYS[e.grade.upper()]
    except KeyError:
        raise MeasureError(
            f"{e.type} '{e.id}': unsupported concrete grade '{e.grade}' "
            f"(supported: {', '.join(CONCRETE_GRADE_KEYS)})"
        ) from None


def _rebar(e: CanonicalEntity, volume: float, default_name: str) -> Measure:
    per_m3, dia = REBAR_DEFAULTS[default_name]
    if e.rebar_kg_per_m3 is not None:
        per_m3 = e.rebar_kg_per_m3
    dia = e.rebar_dia or dia
    if dia not in REBAR_DIAMETERS:
        raise MeasureError(
            f"{e.type} '{e.id}': unsupported bar size Y{dia} "
            f"(supported: {', '.join('Y' + str(d) for d in REBAR_DIAMETERS)})"
        )
    kg = volume * per_m3
    return [(f"reinforcement_y{dia}", kg)] if kg > 0 else []


def _plan_area(e: CanonicalEntity) -> float:
    if e.area is not None:
        return e.area
    length, width = _need(e, "length", "width")
    return length * width


def _volume(e: CanonicalEntity) -> float:
    if e.volume is not None:
        return e.volume
    length, width, depth = _need(e, "length", "width", "depth")
    return length * width * depth


# ---- structure ---------------------------------------------------------------


def column(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    (height,) = _need(e, "height")
    if e.diameter is not None:
        area = math.pi * e.diameter**2 / 4
        perimeter = math.pi * e.diameter
    else:
        width, depth = _need(e, "width", "depth")
        area = width * depth
        perimeter = 2 * (width + depth)
    vol = area * height * e.count
    return [
        (_concrete_key(e), vol),
        *_rebar(e, vol, "column"),
        ("formwork_columns", perimeter * height * e.count),
    ]


def beam(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    length, width, depth = _need(e, "length", "width", "depth")
    vol = length * width * depth * e.count
    return [
        (_concrete_key(e), vol),
        *_rebar(e, vol, "beam"),
        ("formwork_soffit", length * width * e.count),
        ("formwork_sides", 2 * length * depth * e.count),
    ]


def slab(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    (thickness,) = _need(e, "thickness")
    area = _plan_area(e) * e.count
    kind = (e.kind or "suspended").lower()
    if kind not in ("suspended", "ground"):
        raise MeasureError(f"slab '{e.id}': kind must be 'suspended' or 'ground', got '{e.kind}'")
    vol = area * thickness
    if kind == "suspended":
        return [
            (_concrete_key(e), vol),
            *_rebar(e, vol, "suspended_slab"),
            ("formwork_soffit", area),
        ]
    return [
        ("anti_termite", area),
        ("hardcore_filling", area * HARDCORE_THICKNESS),
        ("dpm_1000g", area),
        (_concrete_key(e), vol),
        *_rebar(e, vol, "ground_slab"),
    ]


def footing(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    length, width, depth = _need(e, "length", "width", "depth")
    kind = (e.kind or "pad").lower()
    if kind not in ("pad", "strip"):
        raise MeasureError(f"footing '{e.id}': kind must be 'pad' or 'strip', got '{e.kind}'")
    n = e.count
    plan = length * width * n
    concrete_vol = plan * depth
    blinding_vol = plan * BLINDING_THICKNESS
    excavation = plan * (depth + BLINDING_THICKNESS)
    # Strip footings are formed on the two long edges; the ends are not formed.
    form_perimeter = 2 * length if kind == "strip" else 2 * (length + width)
    return [
        ("excavate_foundation_trench", excavation),
        ("concrete_blinding_g10", plan),
        (_concrete_key(e), concrete_vol),
        *_rebar(e, concrete_vol, "footing"),
        ("formwork_sides", form_perimeter * depth * n),
        ("backfill_selected", max(excavation - concrete_vol - blinding_vol, 0.0)),
    ]


# ---- walls and openings ---------------------------------------------------------


def wall(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    length, height, thickness = _need(e, "length", "height", "thickness")
    gross = length * height * e.count
    net = max(gross - ctx.opening_area_by_host.get(e.id, 0.0), 0.0)
    material = (e.material or "blockwork").lower()
    out: Measure = []
    if material == "blockwork":
        mm = round(thickness * 1000)
        match = [t for t in BLOCK_THICKNESSES if abs(t - mm) <= 5]
        if not match:
            raise MeasureError(
                f"wall '{e.id}': no block rate for {mm}mm walls (supported: "
                f"{', '.join(str(t) for t in BLOCK_THICKNESSES)}mm)"
            )
        out.append((BLOCK_THICKNESSES[match[0]], net))
    elif material == "concrete":
        vol = net * thickness
        out += [
            (_concrete_key(e), vol),
            *_rebar(e, vol, "concrete_wall"),
            ("formwork_sides", net * 2),
        ]
    else:
        raise MeasureError(f"wall '{e.id}': material must be 'blockwork' or 'concrete', got '{e.material}'")
    if e.finished_faces:
        out.append(("plaster_and_paint", net * e.finished_faces))
    return out


def opening_area(e: CanonicalEntity) -> float:
    """Area an opening (door or window) deducts from its host wall."""
    width, height = _need(e, "width", "height")
    return width * height * e.count


def door(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    keys = {"flush": "door_internal_flush", "hardwood": "door_external_hardwood", "steel": "door_steel_security"}
    material = (e.material or "flush").lower()
    if material not in keys:
        raise MeasureError(f"door '{e.id}': material must be one of {', '.join(keys)}, got '{e.material}'")
    return [(keys[material], float(e.count))]


def window(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    keys = {"aluminium": "window_aluminium", "steel": "window_steel"}
    material = (e.material or "aluminium").lower()
    if material not in keys:
        raise MeasureError(f"window '{e.id}': material must be one of {', '.join(keys)}, got '{e.material}'")
    return [(keys[material], opening_area(e))]


# ---- finishes, roof ------------------------------------------------------------


def roof(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    return [("roof_timber_truss", _plan_area(e) * e.count)]


def room(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    area = _plan_area(e) * e.count
    finish = e.floor_finish.lower()
    if finish not in ("tiles", "screed", "none"):
        raise MeasureError(f"room '{e.id}': floor_finish must be tiles, screed or none, got '{e.floor_finish}'")
    out: Measure = []
    if finish in ("tiles", "screed"):
        out.append(("floor_screed_25", area))
    if finish == "tiles":
        out.append(("floor_tiles_ceramic", area))
    out.append(("plaster_and_paint", area))  # ceiling
    return out


# ---- steel, services ------------------------------------------------------------


def steel_member(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    if e.mass_kg is not None:
        return [("structural_steel", e.mass_kg * e.count)]
    if e.mass_per_m is not None and e.length is not None:
        return [("structural_steel", e.mass_per_m * e.length * e.count)]
    raise MeasureError(f"steel_member '{e.id}' needs 'mass_kg', or both 'mass_per_m' and 'length'")


def pipe(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    (length,) = _need(e, "length")
    (dia,) = _need(e, "diameter_mm")
    material = (e.material or "upvc").lower()
    if material == "upvc":
        key = {50: "pipe_upvc_50", 110: "pipe_upvc_110"}.get(round(dia))
    elif material == "ppr":
        key = {20: "pipe_ppr_20", 25: "pipe_ppr_25"}.get(round(dia))
    else:
        raise MeasureError(f"pipe '{e.id}': material must be 'upvc' or 'ppr', got '{e.material}'")
    if key is None:
        raise MeasureError(f"pipe '{e.id}': no rate for {material.upper()} {dia:g}mm")
    return [(key, length * e.count)]


def fixture(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    keys = {"wc": "wc_suite", "basin": "wash_hand_basin", "sink": "kitchen_sink", "manhole": "manhole_900x600"}
    kind = (e.kind or "").lower()
    if kind not in keys:
        raise MeasureError(f"fixture '{e.id}': kind must be one of {', '.join(keys)}, got '{e.kind}'")
    return [(keys[kind], float(e.count))]


def electrical(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    keys = {"socket": "elec_socket_13a", "light": "elec_light_point", "switch": "elec_switch_1g", "db": "elec_db_8way"}
    kind = (e.kind or "").lower()
    if kind not in keys:
        raise MeasureError(f"electrical '{e.id}': kind must be one of {', '.join(keys)}, got '{e.kind}'")
    return [(keys[kind], float(e.count))]


# ---- groundworks, demolition, external ---------------------------------------------


def excavation(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    kind = (e.kind or "trench").lower()
    if kind == "topsoil":
        return [("excavate_topsoil", _plan_area(e) * e.count)]
    if kind in ("trench", "backfill", "hardcore"):
        key = {"trench": "excavate_foundation_trench", "backfill": "backfill_selected", "hardcore": "hardcore_filling"}[kind]
        return [(key, _volume(e) * e.count)]
    raise MeasureError(f"excavation '{e.id}': kind must be trench, topsoil, backfill or hardcore, got '{e.kind}'")


def demolition(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    material = (e.material or "masonry").lower()
    key = {"masonry": "demolish_masonry_wall", "concrete": "demolish_concrete"}.get(material)
    if key is None:
        raise MeasureError(f"demolition '{e.id}': material must be masonry or concrete, got '{e.material}'")
    if e.volume is not None:
        return [(key, e.volume * e.count)]
    length, height = _need(e, "length", "height")
    thickness = e.thickness or e.width
    if thickness is None:
        raise MeasureError(f"demolition '{e.id}' needs 'volume', or 'length', 'height' and 'thickness'")
    return [(key, length * height * thickness * e.count)]


def underpinning(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    vol = _volume(e) * e.count
    return [("underpinning_excavation", vol), ("underpinning_concrete", vol)]


def rubble_wall(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    length, height, thickness = _need(e, "length", "height", "thickness")
    return [("rubble_walling", length * height * thickness * e.count)]


def asphalt(e: CanonicalEntity, ctx: MeasureContext) -> Measure:
    if e.thickness is not None and abs(e.thickness - 0.05) > 1e-9:
        raise MeasureError(f"asphalt '{e.id}': only 50mm wearing course is priced, got {e.thickness * 1000:g}mm")
    area = _plan_area(e) * e.count
    return [("asphalt_tack_coat", area), ("asphalt_50mm", area)]


RULES: dict[str, Callable[[CanonicalEntity, MeasureContext], Measure]] = {
    "column": column,
    "beam": beam,
    "slab": slab,
    "footing": footing,
    "wall": wall,
    "door": door,
    "window": window,
    "roof": roof,
    "room": room,
    "steel_member": steel_member,
    "pipe": pipe,
    "fixture": fixture,
    "electrical": electrical,
    "excavation": excavation,
    "demolition": demolition,
    "underpinning": underpinning,
    "rubble_wall": rubble_wall,
    "asphalt": asphalt,
}


def register_rule(entity_type: str, fn: Callable[[CanonicalEntity, MeasureContext], Measure]) -> None:
    """Replace or add the measurement rule for an entity type."""
    RULES[entity_type] = fn
