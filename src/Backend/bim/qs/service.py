"""Keeps each project's elements and derives the BOQ from them.

The BOQ is always recomputed from the stored elements, so modify/delete cannot
drift and a window change also updates its host wall.

Storage is in memory: single process only, lost on restart. Replace with a DB.
"""
from __future__ import annotations

import threading
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Callable

from .measure import SECTIONS, MeasurementError, measure

# (item_code, unit) -> KES rate, or None when there is no rate.
RateProvider = Callable[[str, str], "float | None"]


def no_rates(item_code: str, unit: str) -> None:
    return None


def money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


class QSService:
    def __init__(self, rate_provider: RateProvider = no_rates):
        self.rate_provider = rate_provider
        self._projects: dict[str, dict[str, dict]] = {}
        self._lock = threading.Lock()

    def sync(self, project_id: str, delta: list[dict[str, Any]]) -> dict:
        """Apply a batch atomically: any invalid entry rejects the whole batch."""
        with self._lock:
            before_entities = self._projects.get(project_id, {})
            entities = dict(before_entities)
            deleted: set[str] = set()
            for change in delta:
                op, entity = change.get("op"), change.get("entity") or {}
                eid = entity.get("id")
                if not isinstance(eid, str) or not eid:
                    raise MeasurementError("every entity needs a string 'id'")
                if op in ("add", "modify"):
                    entities[eid] = dict(entity)
                    deleted.discard(eid)
                elif op == "delete":
                    entities.pop(eid, None)  # idempotent
                    deleted.add(eid)
                else:
                    raise MeasurementError(f"unknown op: {op!r}")

            before = self._lines(before_entities)
            after = self._lines(entities)  # raises before anything is committed
            self._projects[project_id] = entities

            rows = []
            for code in sorted(before.keys() | after.keys()):
                old, new = before.get(code), after.get(code)
                if old and new and old["quantity"] == new["quantity"] \
                        and old["entity_ids"] == new["entity_ids"]:
                    continue
                removed_here = bool(old) and bool(deleted & set(old["entity_ids"]))
                row = dict(new) if new else {**old, "quantity": 0.0,
                                             "amount_KES": 0.0 if old["rate_KES"] is not None else None,
                                             "entity_ids": []}
                row["change"] = "removed" if not new else "updated" if old else "added"
                row["flash"] = "delete" if (not new or removed_here) else "add"
                rows.append(row)
            rows.sort(key=lambda r: (r["section"], r["item_code"]))
            return {"boq_delta": rows, **self._totals(after)}

    def boq(self, project_id: str) -> dict:
        with self._lock:
            lines = self._lines(self._projects.get(project_id, {}))
        rows = sorted(lines.values(), key=lambda r: (r["section"], r["item_code"]))
        return {"items": rows, **self._totals(lines)}

    def _lines(self, entities: dict[str, dict]) -> dict[str, dict]:
        agg: dict[str, dict] = {}
        for eid, entity in entities.items():
            try:
                measured = measure(entity, entities)
            except MeasurementError as exc:
                raise MeasurementError(f"entity '{eid}': {exc}") from exc
            for line in measured:
                row = agg.setdefault(line.item_code, {"line": line, "qty": 0.0, "ids": set()})
                if row["line"].unit != line.unit:
                    raise MeasurementError(f"unit clash on {line.item_code}")
                row["qty"] += line.quantity
                row["ids"].add(eid)

        out = {}
        for code, row in agg.items():
            line = row["line"]
            qty = Decimal(str(round(row["qty"], 6))).quantize(Decimal("0.01"), ROUND_HALF_UP)
            rate = None if line.informational else self.rate_provider(code, line.unit)
            amount = None if rate is None else money(qty * Decimal(str(rate)))
            out[code] = {
                "item_code": code, "section": line.section,
                "section_title": SECTIONS.get(line.section, line.section),
                "description": line.description, "quantity": float(qty), "unit": line.unit,
                "rate_KES": None if rate is None else float(rate),
                "amount_KES": None if amount is None else float(amount),
                "informational": line.informational,
                "entity_ids": sorted(row["ids"]),
            }
        return out

    @staticmethod
    def _totals(lines: dict[str, dict]) -> dict:
        total = sum((Decimal(str(r["amount_KES"])) for r in lines.values()
                     if r["amount_KES"] is not None), Decimal("0"))
        unrated = sum(1 for r in lines.values() if r["rate_KES"] is None and not r["informational"])
        return {"total_KES": float(total), "unrated_count": unrated}
