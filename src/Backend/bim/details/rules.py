"""Deterministic annotation rules. No AI calls.

Kenya bar convention: Y = high-yield deformed bar, R = mild steel plain bar.
The entity's own data wins over default text; every assumption is reported.
"""
import re

from .models import Entity, Note

DEFAULT_BLOCK = "150mm dense concrete block"
DEFAULT_REBAR = "Y16-200 B.W."
DPC_TEXT = "DPC SHEET (BITUMINOUS)"
DPC_LAYER = re.compile(r"(?<![a-z])dpc(?![a-z])|damp[\s_-]*proof", re.IGNORECASE)
MILD = {"r", "mild", "mild_steel", "250"}
HIGH_YIELD = {"y", "high_yield", "460", "500"}


def anchor(e: Entity) -> tuple[float, float]:
    if e.kind == "circle":
        return e.points[0]
    if e.closed:
        n = len(e.points)
        return (sum(p[0] for p in e.points) / n, sum(p[1] for p in e.points) / n)
    (ax, ay), (bx, by) = e.points[0], e.points[1]
    return ((ax + bx) / 2, (ay + by) / 2)


def _wall(e: Entity, warnings: list[str]) -> str | None:
    if e.category.lower() != "wall" or not e.properties.get("insulation"):
        return None
    thickness = e.properties.get("thickness_mm")
    material = (e.material_type or "").lower()
    if (thickness is not None and thickness != 150) or (material and "block" not in material):
        warnings.append(
            f"{e.id}: rule text '{DEFAULT_BLOCK}' conflicts with the entity "
            f"(thickness {thickness}, material {e.material_type}). Verify."
        )
    elif thickness is None or not material:
        warnings.append(f"{e.id}: '{DEFAULT_BLOCK}' is a default, not read from the model. Verify.")
    return DEFAULT_BLOCK


def _rebar(e: Entity, warnings: list[str]) -> str | None:
    if e.category.lower() != "rebar":
        return None
    p = e.properties
    raw = str(p.get("grade", "")).lower()
    grade = "R" if raw in MILD else "Y"
    if raw not in MILD | HIGH_YIELD:
        warnings.append(f"{e.id}: bar grade missing or unknown, assumed Y. Verify.")
    dia, spacing, count = p.get("diameter_mm"), p.get("spacing_mm"), p.get("count")
    if dia and spacing:
        suffix = " B.W." if p.get("both_ways") else ""
        return f"{grade}{dia:g}-{spacing:g}{suffix}"
    if dia and count:
        return f"{count:g}{grade}{dia:g}"
    if dia or spacing or count or grade == "R":
        warnings.append(f"{e.id}: incomplete bar data, no callout added. Annotate by hand.")
        return None
    warnings.append(f"{e.id}: no bar data, used default '{DEFAULT_REBAR}'. Verify.")
    return DEFAULT_REBAR


def _dpc(e: Entity, warnings: list[str]) -> str | None:
    if not DPC_LAYER.search(e.layer):
        return None
    material = (e.material_type or "").lower()
    if material and "bitum" not in material:
        warnings.append(f"{e.id}: DPC material is '{e.material_type}', note says bituminous. Verify.")
    return DPC_TEXT


RULES = (_wall, _rebar, _dpc)


def annotate(entities: list[Entity]) -> tuple[list[Note], list[str]]:
    """One note per distinct callout, anchored on the first matching entity."""
    notes: dict[str, Note] = {}
    warnings: list[str] = []
    for e in entities:
        for rule in RULES:
            text = rule(e, warnings)
            if text and text not in notes:
                notes[text] = Note(point=anchor(e), text=text)
    return list(notes.values()), warnings
