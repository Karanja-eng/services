"""Kenyan CSMM section map (A-P; I and O are not used) and entity -> section mapping."""
from __future__ import annotations

import re

SECTIONS: list[tuple[str, str]] = [
    ("A", "Preliminaries"),
    ("B", "Demolitions and Alterations"),
    ("C", "Earthworks"),
    ("D", "Concrete Work"),
    ("E", "Brickwork and Blockwork"),
    ("F", "Underpinning"),
    ("G", "Rubble Walling"),
    ("H", "Asphalt Work"),
    ("J", "Carpentry and Joinery"),
    ("K", "Structural Steelwork"),
    ("L", "Metalwork"),
    ("M", "Plumbing and Drainage"),
    ("N", "Electrical Work"),
    ("P", "Finishes"),
]

SECTION_CODES: list[str] = [code for code, _ in SECTIONS]
SECTION_TITLES: dict[str, str] = dict(SECTIONS)

# Section an entity type is primarily measured into. An entity can also produce
# lines in other sections (a wall adds plaster and paint in P, a slab on the
# ground adds hardcore in C); the section of every line comes from its rate.
ENTITY_PRIMARY_SECTION: dict[str, str] = {
    "demolition": "B",
    "excavation": "C",
    "footing": "D",
    "column": "D",
    "beam": "D",
    "slab": "D",
    "wall": "E",  # blockwork; a concrete wall is measured into D
    "underpinning": "F",
    "rubble_wall": "G",
    "asphalt": "H",
    "roof": "J",
    "steel_member": "K",
    "window": "L",
    "door": "J",  # flush and hardwood doors; steel doors are measured into L
    "pipe": "M",
    "fixture": "M",
    "electrical": "N",
    "room": "P",
}

_SHEET_FORBIDDEN = re.compile(r"[\[\]:*?/\\]")


def section_title(code: str) -> str:
    return SECTION_TITLES[code]


def sheet_name(code: str) -> str:
    """Excel sheet name for a section, e.g. 'D — Concrete Work' (max 31 chars)."""
    name = f"{code} — {SECTION_TITLES[code]}"
    name = _SHEET_FORBIDDEN.sub("-", name)
    if len(name) > 31:
        raise ValueError(f"sheet name too long for Excel: {name!r}")
    return name
