"""CSMM / SMM7 trade code mapper from NRM2 codes."""

from __future__ import annotations

from collections import defaultdict
from typing import Iterable

from cad_intelligence.boq.boq_generator import BOQItem

CSMM_TRADES: dict[str, str] = {
    "A": "Preliminaries",
    "B": "Demolitions/alterations",
    "C": "Earthwork",
    "D": "Concrete work",
    "E": "Brickwork/blockwork",
    "F": "Roofing",
    "G": "Woodwork/ironmongery",
    "H": "Steel/metalwork",
    "J": "Plumbing/drainage",
    "K": "Electrical",
    "L": "Finishings",
    "M": "Glazing",
    "N": "Painting/decorating",
    "P": "External works",
}

MAPPING: dict[str, tuple[str, str]] = {
    "11.3.1.1": ("D", "Reinforced concrete slabs"),
    "14.1.1.1": ("D", "Concrete walls"),
    "14.2.1.1": ("E", "Masonry walls"),
    "20.1.1.1": ("L", "Floor screeds"),
    "25.1.1.1": ("L", "Floor finishes"),
    "22.1.1.1": ("G", "Doors"),
    "22.1.2.1": ("G", "Door frames"),
    "22.5.1.1": ("M", "Windows/glazing"),
    "53.1.1.1": ("J", "Plumbing installations"),
    "58.1.1.1": ("J", "Mechanical installations"),
    "63.1.1.1": ("K", "Electrical installations"),
    "00.0.0.0": ("P", "Unclassified works"),
}


class CSMMMapper:
    """Maps NRM2 BOQ items into Kenya CSMM trade sections."""

    def map(self, nrm2_code: str) -> tuple[str, str]:
        if nrm2_code in MAPPING:
            return MAPPING[nrm2_code]
        prefix = nrm2_code.split(".")[0] if nrm2_code else ""
        if prefix in ("01", "A"):
            return ("A", "Preliminaries")
        if prefix in ("05", "C"):
            return ("C", "Earthwork")
        if prefix in ("11", "14", "D"):
            return ("D", "Concrete work")
        if prefix in ("15", "E"):
            return ("E", "Brickwork/blockwork")
        if prefix in ("17", "F"):
            return ("F", "Roofing")
        if prefix in ("22", "G"):
            return ("G", "Woodwork/ironmongery")
        if prefix in ("53", "J"):
            return ("J", "Plumbing/drainage")
        if prefix in ("63", "K"):
            return ("K", "Electrical")
        if prefix in ("20", "25", "L"):
            return ("L", "Finishings")
        return ("P", "External works")

    def group_by_trade(self, items: Iterable[BOQItem]) -> dict[str, list[BOQItem]]:
        grouped: dict[str, list[BOQItem]] = defaultdict(list)
        for item in items:
            letter, _ = self.map(item.nrm2_code)
            grouped[letter].append(item)
        return dict(sorted(grouped.items()))
