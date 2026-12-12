"""Full-project BOQ: measure every entity, apply KES rates, group by CSMM section."""
from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterable, Optional, Protocol

from pydantic import ValidationError

from .csmm import SECTION_CODES, SECTIONS, sheet_name
from .measure import RULES, MeasureContext, MeasureError, opening_area
from .models import (
    Boq,
    BoqItem,
    BoqSection,
    BoqWarning,
    CanonicalEntity,
    MeasuredLine,
    ProjectInfo,
)
from .rates import RateTable, get_rate_table

OPENING_TYPES = ("door", "window")
PRELIMS_KEY = "preliminaries_general"


class EntityRepository(Protocol):
    """Where canonical model entities come from."""

    def get_project(self, project_id: str) -> Optional[ProjectInfo]: ...

    def list_entities(self, project_id: str) -> list[dict]:
        """Flat dicts: id, type, storey plus the entity's measurement properties."""
        ...


class MeasureResult:
    def __init__(self) -> None:
        self.lines: list[MeasuredLine] = []
        self.warnings: list[BoqWarning] = []
        self.storeys: list[str] = []
        self.entity_count = 0
        self.measured_entity_count = 0


def _dec(x: float) -> Decimal:
    return Decimal(str(x))


def round2(x: Decimal | float) -> float:
    return float((x if isinstance(x, Decimal) else _dec(x)).quantize(Decimal("0.01"), ROUND_HALF_UP))


def round3(x: float) -> float:
    return float(_dec(x).quantize(Decimal("0.001"), ROUND_HALF_UP))


def measure_entities(raw_entities: Iterable[dict]) -> MeasureResult:
    """Validate entities and run the measurement rule for each. Never raises for bad
    entities: a bad one is skipped and reported as a warning."""
    result = MeasureResult()
    entities: list[CanonicalEntity] = []
    for raw in raw_entities:
        result.entity_count += 1
        try:
            entities.append(CanonicalEntity.model_validate(raw))
        except ValidationError as exc:
            first = exc.errors()[0]
            where = ".".join(str(p) for p in first["loc"]) or "entity"
            result.warnings.append(
                BoqWarning(entity_id=str(raw.get("id")) if isinstance(raw, dict) else None,
                           message=f"skipped, invalid {where}: {first['msg']}")
            )

    ctx = MeasureContext()
    for e in entities:
        if e.type in OPENING_TYPES and e.host_id:
            try:
                ctx.opening_area_by_host[e.host_id] = ctx.opening_area_by_host.get(e.host_id, 0.0) + opening_area(e)
            except MeasureError:
                result.warnings.append(
                    BoqWarning(entity_id=e.id, message=f"{e.type} has host '{e.host_id}' but no width and height; no deduction made")
                )

    unsupported: dict[str, int] = defaultdict(int)
    storeys: list[str] = []
    for e in entities:
        rule = RULES.get(e.type)
        if rule is None:
            unsupported[e.type] += 1
            continue
        try:
            measured = rule(e, ctx)
        except MeasureError as exc:
            result.warnings.append(BoqWarning(entity_id=e.id, message=str(exc)))
            continue
        produced = False
        for key, qty in measured:
            if round3(qty) <= 0:
                continue
            result.lines.append(MeasuredLine(entity_id=e.id, storey=e.storey, rate_key=key, quantity=qty))
            produced = True
        if produced:
            result.measured_entity_count += 1
            if e.storey not in storeys:
                storeys.append(e.storey)
    for etype, n in sorted(unsupported.items()):
        result.warnings.append(BoqWarning(message=f"{n} '{etype}' entit{'y' if n == 1 else 'ies'} not measured: no rule for this type"))
    result.storeys = storeys
    return result


def _make_item(ref: str, section: str, rate_key: str, description: str, unit: str,
               quantity: float, rate: float, storey: str, entity_ids: list[str]) -> BoqItem:
    qty = round3(quantity)
    return BoqItem(
        ref=ref, section=section, rate_key=rate_key, description=description, unit=unit,
        quantity=qty, rate_KES=rate, amount_KES=round2(_dec(qty) * _dec(rate)),
        storey=storey, entity_ids=entity_ids,
    )


def assemble(
    measured: MeasureResult,
    project: ProjectInfo,
    rates: RateTable,
    *,
    storeys: Optional[list[str]] = None,
    sections: Optional[list[str]] = None,
    preliminaries_pct: Optional[float] = None,
    now: Optional[datetime] = None,
) -> Boq:
    """Apply rates, group, total. Storey filter -> preliminaries -> section filter."""
    wanted_sections = [s.upper() for s in sections] if sections else []
    bad = [s for s in wanted_sections if s not in SECTION_CODES]
    if bad:
        raise ValueError(f"unknown CSMM section(s): {', '.join(bad)}")
    wanted_storeys = list(storeys) if storeys else []
    pct = rates.preliminaries_pct if preliminaries_pct is None else preliminaries_pct

    # Group measured lines by (section, rate key, storey).
    storey_order = {s: i for i, s in enumerate(measured.storeys)}
    groups: dict[tuple[str, str, str], tuple[float, set[str]]] = {}
    for line in measured.lines:
        if wanted_storeys and line.storey not in wanted_storeys:
            continue
        rate_item = rates.item(line.rate_key)
        k = (rate_item.section, line.rate_key, line.storey)
        qty, ids = groups.get(k, (0.0, set()))
        ids.add(line.entity_id)
        groups[k] = (qty + line.quantity, ids)

    by_section: dict[str, list[BoqItem]] = {code: [] for code in SECTION_CODES}
    ordered = sorted(groups, key=lambda k: (SECTION_CODES.index(k[0]), rates.order(k[1]), storey_order.get(k[2], 0)))
    for (section, key, storey) in ordered:
        qty, ids = groups[(section, key, storey)]
        if round3(qty) <= 0:
            continue
        ri = rates.item(key)
        by_section[section].append(
            _make_item("", section, key, ri.description, ri.unit, qty, ri.rate, storey, sorted(ids))
        )

    # Preliminaries: a percentage of all measured works in the selected storeys.
    works = sum((_dec(i.amount_KES) for items in by_section.values() for i in items), Decimal(0))
    if pct > 0 and works > 0:
        amount = round2(works * _dec(pct) / Decimal(100))
        by_section["A"] = [
            BoqItem(
                ref="", section="A", rate_key=PRELIMS_KEY,
                description=f"General preliminaries, site establishment and supervision ({pct:g}% of measured works)",
                unit="sum", quantity=1.0, rate_KES=amount, amount_KES=amount, storey="All", entity_ids=[],
            )
        ]

    out_sections: list[BoqSection] = []
    grand = Decimal(0)
    for code, title in SECTIONS:
        items = by_section[code] if (not wanted_sections or code in wanted_sections) else []
        items = [i.model_copy(update={"ref": f"{code}{n:03d}"}) for n, i in enumerate(items, start=1)]
        total = sum((_dec(i.amount_KES) for i in items), Decimal(0))
        grand += total
        out_sections.append(BoqSection(code=code, title=title, sheet_name=sheet_name(code), items=items, total_KES=round2(total)))

    return Boq(
        project=project,
        generated_at=now or datetime.now(timezone.utc),
        rate_table=rates.info,
        preliminaries_pct=pct,
        storeys=measured.storeys,
        applied_storeys=wanted_storeys,
        applied_sections=wanted_sections,
        sections=out_sections,
        grand_total_KES=round2(grand),
        entity_count=measured.entity_count,
        measured_entity_count=measured.measured_entity_count,
        warnings=measured.warnings,
    )


class ProjectNotFound(LookupError):
    pass


def build_full_boq(
    repo: EntityRepository,
    project_id: str,
    *,
    storeys: Optional[list[str]] = None,
    sections: Optional[list[str]] = None,
    preliminaries_pct: Optional[float] = None,
    rates: Optional[RateTable] = None,
    now: Optional[datetime] = None,
) -> Boq:
    """Load the project's canonical entities and recalculate the whole BOQ."""
    project = repo.get_project(project_id)
    if project is None:
        raise ProjectNotFound(project_id)
    measured = measure_entities(repo.list_entities(project_id))
    return assemble(
        measured, project, rates or get_rate_table(),
        storeys=storeys, sections=sections, preliminaries_pct=preliminaries_pct, now=now,
    )
