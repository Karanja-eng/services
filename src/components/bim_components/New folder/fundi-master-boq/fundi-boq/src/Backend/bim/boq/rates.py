"""Embedded KES rate table (2024 Nairobi). Lives in the service, not the database."""
from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Iterator, Optional

from .csmm import SECTION_CODES
from .models import RateTableInfo

DEFAULT_RATE_TABLE_PATH = Path(__file__).parent / "data" / "rate_table.json"


@dataclass(frozen=True)
class RateItem:
    key: str
    section: str
    description: str
    unit: str
    rate: float


class RateTable:
    def __init__(self, data: dict) -> None:
        meta = data["meta"]
        self.info = RateTableInfo(
            version=meta["version"],
            currency=meta["currency"],
            market=meta["market"],
            effective_year=meta["effective_year"],
            basis=meta["basis"],
        )
        self.preliminaries_pct: float = float(meta["preliminaries_pct"])
        self._items: dict[str, RateItem] = {}
        for key, raw in data["rates"].items():
            if raw["section"] not in SECTION_CODES:
                raise ValueError(f"rate '{key}' has unknown CSMM section '{raw['section']}'")
            if raw["rate"] <= 0:
                raise ValueError(f"rate '{key}' must be positive")
            self._items[key] = RateItem(
                key=key,
                section=raw["section"],
                description=raw["description"],
                unit=raw["unit"],
                rate=float(raw["rate"]),
            )

    @classmethod
    def load(cls, path: Optional[Path] = None) -> "RateTable":
        with open(path or DEFAULT_RATE_TABLE_PATH, encoding="utf-8") as fh:
            return cls(json.load(fh))

    def __len__(self) -> int:
        return len(self._items)

    def __contains__(self, key: str) -> bool:
        return key in self._items

    def __iter__(self) -> Iterator[RateItem]:
        return iter(self._items.values())

    def item(self, key: str) -> RateItem:
        try:
            return self._items[key]
        except KeyError:
            raise KeyError(f"no rate '{key}' in rate table {self.info.version}") from None

    def rate(self, key: str) -> float:
        return self.item(key).rate

    def order(self, key: str) -> int:
        """Position in the table, used to order items inside a section."""
        return list(self._items).index(key)


@lru_cache(maxsize=1)
def get_rate_table() -> RateTable:
    return RateTable.load()
