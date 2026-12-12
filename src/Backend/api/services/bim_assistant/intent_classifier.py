"""Deterministic intent classification for the BIM assistant. No ML, no I/O."""
from __future__ import annotations

import re
from dataclasses import dataclass, field


@dataclass(frozen=True)
class IntentResult:
    intent: str
    entities: dict = field(default_factory=dict)


def _rx(pattern: str) -> re.Pattern[str]:
    return re.compile(pattern, re.IGNORECASE)


# Matched in order. COUNT and AREA precede STOREY so that "how many columns on
# floor 1" is a count, not a storey overview.
_INTENTS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("CONCRETE_VOLUME", _rx(r"concrete.*(volume|m3|m³|cubic)|total concrete")),
    ("REBAR_QUERY", _rx(r"\b[YR]\d{1,2}\b.*\bbars?\b|\brebars?\b|reinforcement")),
    ("COMPLIANCE_CHECK", _rx(r"comply|compliance|building code|\bNCA\b|regulation")),
    ("COST_QUERY", _rx(r"\bcosts?\b|total.*\bKES\b|\bprice|budget|\bBOQ\b")),
    ("ELEMENT_SHOW", _rx(r"\bshow\b.*(column|beam|slab|wall|door|window|stair)|highlight")),
    ("ROOM_QUERY", _rx(r"room|kitchen|\bliving\b")),
    ("COUNT_QUERY", _rx(r"how many|\bcount\b")),
    ("AREA_QUERY", _rx(r"\barea\b|\bm2\b|m²|\bsquare\b")),
    ("STOREY_QUERY", _rx(r"floor \d|ground floor|first floor|storey")),
)

_ELEMENT = _rx(r"\b(column|beam|slab|wall|door|window|stair)(?:s|case|cases)?\b")
_BAR = _rx(r"\b([YR])(\d{1,2})\b")
_GRADE = _rx(r"\bgrade\s*(\d{2})\b|\bC(\d{2})(?:/\d{2})?\b")
_ORDINALS = (
    "first", "second", "third", "fourth", "fifth",
    "sixth", "seventh", "eighth", "ninth", "tenth",
)
_ORDINAL_FLOOR = _rx(rf"\b({'|'.join(_ORDINALS)})\s+(?:floor|storey)\b")
_NUMBERED_FLOOR = _rx(r"\b(?:floor|storey|level)\s*(\d{1,2})\b")
_SHORT_FLOOR = _rx(r"\b(\d{1,2})F\b")
_GROUND = _rx(r"\bground\s+(?:floor|storey)\b|\bGF\b")


def _storey_ref(question: str) -> str | None:
    if _GROUND.search(question):
        return "GF"
    if match := _ORDINAL_FLOOR.search(question):
        return f"{_ORDINALS.index(match[1].lower()) + 1}F"
    if match := _NUMBERED_FLOOR.search(question) or _SHORT_FLOOR.search(question):
        number = int(match[1])
        return "GF" if number == 0 else f"{number}F"
    return None


def extract_entities(question: str) -> dict:
    entities: dict = {}
    if storey := _storey_ref(question):
        entities["storey_ref"] = storey
    if match := _ELEMENT.search(question):
        entities["element_type"] = match[1].lower()
    if match := _BAR.search(question):
        entities["bar_size"] = f"{match[1].upper()}{int(match[2])}"
    if match := _GRADE.search(question):
        entities["grade"] = f"C{match[1] or match[2]}"
    if re.search(r"how many\s+(floors|storeys)|count.*\b(floors|storeys)\b", question, re.I):
        entities["count_target"] = "storey"
    return entities


def classify(question: str) -> IntentResult:
    intent = next((name for name, rx in _INTENTS if rx.search(question)), "NARRATIVE")
    return IntentResult(intent=intent, entities=extract_entities(question))
