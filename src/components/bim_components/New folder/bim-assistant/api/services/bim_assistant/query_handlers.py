"""Deterministic query handlers. Every number returned comes from a ModelSource."""
from __future__ import annotations

import asyncio
import time
from collections import Counter, OrderedDict
from typing import Any, Protocol

from pydantic import BaseModel


class AssistantResponse(BaseModel):
    answer_type: str
    payload: dict
    highlight_ids: list[str] | None = None


class ModelSource(Protocol):
    """The `db` argument of every handler: the boundary to Fundi Studio's stack.

    entities       -> [{id, entity_type, storey, material_type, grade, volume_m3, area_m2}]
                      entity_type is lower-case singular; storey is "GF", "1F", ...
    rebar_schedule -> [{bar_designation, quantity, total_length_m, total_weight_kg}]
    rooms          -> [{name, storey, area_m2, finish_type}]
    check_model    -> {score, errors, warnings, summary}
    full_boq       -> {sections: [{section, amount_KES}]}
    cached_boq     -> same shape as full_boq, or None; must never compute
    """

    async def entities(self, project_id: str) -> list[dict]: ...
    async def rebar_schedule(self, project_id: str) -> list[dict]: ...
    async def rooms(self, project_id: str) -> list[dict]: ...
    async def check_model(self, project_id: str) -> dict: ...
    async def full_boq(self, project_id: str) -> dict: ...
    async def cached_boq(self, project_id: str) -> dict | None: ...


class ProjectCache:
    """Per-process TTL + LRU cache keyed by (project_id, dataset)."""

    def __init__(self, ttl: float = 60.0, max_entries: int = 256) -> None:
        self.ttl = ttl
        self.max_entries = max_entries
        self._data: OrderedDict[tuple[str, str], tuple[float, Any]] = OrderedDict()
        self._versions: dict[str, int] = {}
        self._locks: dict[tuple[str, str], asyncio.Lock] = {}

    def peek(self, project_id: str, name: str) -> Any | None:
        item = self._data.get((project_id, name))
        if item is None or time.monotonic() >= item[0]:
            return None
        self._data.move_to_end((project_id, name))
        return item[1]

    async def get(self, project_id: str, name: str, db: ModelSource) -> Any:
        if (hit := self.peek(project_id, name)) is not None:
            return hit
        key = (project_id, name)
        async with self._locks.setdefault(key, asyncio.Lock()):
            if (hit := self.peek(project_id, name)) is not None:
                return hit
            version = self._versions.get(project_id, 0)
            value = await getattr(db, name)(project_id)
            # Do not store a result that was invalidated while it was loading.
            if version == self._versions.get(project_id, 0):
                self._data[key] = (time.monotonic() + self.ttl, value)
                self._data.move_to_end(key)
                while len(self._data) > self.max_entries:
                    self._data.popitem(last=False)
            return value

    def invalidate(self, project_id: str) -> None:
        self._versions[project_id] = self._versions.get(project_id, 0) + 1
        for key in [k for k in self._data if k[0] == project_id]:
            del self._data[key]

    def clear(self) -> None:
        self._data.clear()
        self._versions.clear()
        self._locks.clear()


cache = ProjectCache()


def _card(label: str, value: Any, **extra: Any) -> AssistantResponse:
    return AssistantResponse(
        answer_type="data_card", payload={"label": label, "value": value, **extra}
    )


def _select(rows: list[dict], entities: dict) -> list[dict]:
    kind, storey = entities.get("element_type"), entities.get("storey_ref")
    return [
        r for r in rows
        if (not kind or r.get("entity_type") == kind)
        and (not storey or r.get("storey") == storey)
    ]


def _scope(entities: dict) -> str:
    storey = entities.get("storey_ref")
    return f" ({storey})" if storey else ""


def _missing_note(count: int, what: str) -> dict:
    if not count:
        return {}
    return {"note": f"{count} item(s) have no {what} and are excluded from this total"}


def is_concrete(row: dict) -> bool:
    return "concrete" in str(row.get("material_type") or "").lower()


def _grade_key(value: Any) -> str:
    text = str(value or "").upper().replace("GRADE", "").strip().split("/")[0]
    if not text:
        return "Unspecified"
    return text if text.startswith("C") else f"C{text}"


async def handle_concrete_volume(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    rows = _select(await cache.get(project_id, "entities", db), entities)
    rows = [r for r in rows if is_concrete(r)]
    if grade := entities.get("grade"):
        rows = [r for r in rows if _grade_key(r.get("grade")) == grade]

    by_grade: dict[str, float] = {}
    missing = 0
    for row in rows:
        if row.get("volume_m3") is None:
            missing += 1
            continue
        key = _grade_key(row.get("grade"))
        by_grade[key] = by_grade.get(key, 0.0) + float(row["volume_m3"])

    label = "Total Concrete" + (f" {grade}" if grade else "") + _scope(entities)
    return _card(
        label,
        f"{sum(by_grade.values()):.2f}m³",
        breakdown=[{"grade": g, "volume_m3": round(v, 3)} for g, v in sorted(by_grade.items())],
        **_missing_note(missing, "volume"),
    )


async def handle_rebar_query(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    rows = await cache.get(project_id, "rebar_schedule", db)
    bar = entities.get("bar_size")
    if bar:
        rows = [r for r in rows if str(r.get("bar_designation", "")).upper() == bar]

    def total(field: str) -> float:
        return sum(float(r[field]) for r in rows if r.get(field) is not None)

    incomplete = sum(
        1 for r in rows
        if any(r.get(f) is None for f in ("quantity", "total_length_m", "total_weight_kg"))
    )
    return AssistantResponse(
        answer_type="data_card",
        payload={
            "label": f"Rebar {bar or '(all sizes)'}",
            "value": f"{total('total_weight_kg'):.1f} kg",
            "bar": bar or "ALL",
            "count": int(total("quantity")),
            "length_m": round(total("total_length_m"), 2),
            "weight_kg": round(total("total_weight_kg"), 2),
            **({"note": f"{incomplete} schedule row(s) are incomplete"} if incomplete else {}),
        },
    )


async def handle_compliance(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    result = await cache.get(project_id, "check_model", db)
    return AssistantResponse(
        answer_type="compliance_card",
        payload={key: result[key] for key in ("score", "errors", "warnings", "summary")},
    )


async def handle_cost(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    boq = await cache.get(project_id, "full_boq", db)
    sections = [
        {"section": s["section"], "amount_KES": s["amount_KES"]} for s in boq.get("sections", [])
    ]
    if not sections:
        return _card("Total Project Cost", "Not computed", sections=[])
    total = sum(float(s["amount_KES"]) for s in sections)
    return _card("Total Project Cost", f"KES {total:,.0f}", sections=sections)


async def handle_element_show(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    kind = entities.get("element_type")
    if not kind:
        return _card("Highlight", "Name an element type: column, beam, slab, wall, door, window or stair")
    rows = _select(await cache.get(project_id, "entities", db), entities)
    ids = [str(r["id"]) for r in rows]
    return AssistantResponse(
        answer_type="highlight",
        payload={"element_type": kind, "storey": entities.get("storey_ref"), "count": len(ids)},
        highlight_ids=ids,
    )


async def handle_room_query(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    storey = entities.get("storey_ref")
    rooms = await cache.get(project_id, "rooms", db)
    return AssistantResponse(
        answer_type="table",
        payload={
            "storey": storey,
            "rooms": [
                {k: r.get(k) for k in ("name", "area_m2", "finish_type")}
                for r in rooms
                if not storey or r.get("storey") == storey
            ],
        },
    )


async def handle_count(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    rows = await cache.get(project_id, "entities", db)
    if entities.get("count_target") == "storey":
        return _card("Storey count", len({r["storey"] for r in rows if r.get("storey")}))
    kind = entities.get("element_type")
    if not kind:
        return _card("Count", "Name an element type: column, beam, slab, wall, door, window or stair")
    return _card(f"{kind} count{_scope(entities)}", len(_select(rows, entities)))


async def handle_area(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    kind = entities.get("element_type")
    # With no element named, floor area is taken from slabs.
    rows = _select(
        await cache.get(project_id, "entities", db),
        {**entities, "element_type": kind or "slab"},
    )
    area = sum(float(r["area_m2"]) for r in rows if r.get("area_m2") is not None)
    missing = sum(1 for r in rows if r.get("area_m2") is None)
    label = (f"{kind} area" if kind else "Floor area from slabs") + _scope(entities)
    return _card(label, f"{area:.2f}m²", **_missing_note(missing, "area"))


async def handle_storey(project_id: str, entities: dict, db: ModelSource) -> AssistantResponse:
    rows = _select(await cache.get(project_id, "entities", db), entities)
    counts = Counter(r["entity_type"] for r in rows)
    return _card(
        f"Elements{_scope(entities)}",
        len(rows),
        breakdown=[{"element": k, "count": v} for k, v in sorted(counts.items())],
    )
