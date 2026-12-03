"""Cross-sheet element linking for Fundi Studio's drawing intelligence system.

A building is described by many drawings. The same column appears on the
ground floor plan, the first floor plan and the structural layout, yet it must
carry ONE stable identity. :func:`link_across_sheets` groups structural
proposals from different sheets that describe the same physical element and
assigns each group a single ``canonical_id``.

Two strategies are applied in order:

1. **Grid reference matching** (confidence 0.90). Proposals that carry a grid
   reference (``"B3"``) are grouped by ``element_type + grid_ref``. The
   canonical id is deterministic (``uuid5``), so re-running the linker on the
   same drawings yields the same ids.
2. **Position matching** (confidence 0.70). Remaining proposals are matched by
   X/Y position within ``position_tolerance_m``.

   * Columns and walls continue vertically, so they match across *different*
     storeys.
   * Beams, slabs and every other element type do not continue vertically, so
     they match only within the *same* storey (across different sheets).

Discipline filter: by default proposals from sheets of different disciplines
may still be linked, but the link then carries the warning
``"Cross-discipline match — verify element identity"`` and a reduced
confidence. Pass ``allow_cross_discipline=False`` to forbid such links
entirely.

Input shapes
------------
The module is deliberately tolerant about the exact shape of its inputs
(dataclasses, ``SimpleNamespace`` objects or plain dicts all work):

* proposal: ``proposal_id`` (or ``id``), ``element_type`` (or ``type``),
  ``confidence``, optional ``grid_ref``, and a position given as
  ``position_m`` ``{"x", "y"}`` (or ``position`` / ``centroid`` / ``x`` + ``y``).
* sheet identification: ``discipline`` and, optionally, ``storey`` /
  ``storey_name`` / ``level`` (a name or an object with a ``name``) or
  ``storeys`` (a list of those).
* detected storey: ``name`` (or ``storey_name`` / ``label``), optional
  ``elevation_m``, optional ``sheet_id`` / ``sheet_ids`` it was detected on.
* detected grid: ``label`` (or ``name``), ``orientation`` (``"vertical"`` for a
  line of constant X, ``"horizontal"`` for constant Y) and ``position_m``
  (the constant coordinate). Grids are only used to *report* a ``grid_ref`` on
  position-matched links; they never influence matching.
"""

from __future__ import annotations

import logging
import math
import uuid
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Iterable, Optional

logger = logging.getLogger(__name__)

__all__ = [
    "SheetAppearance",
    "CrossSheetLink",
    "link_across_sheets",
    "GRID_MATCH_CONFIDENCE",
    "POSITION_MATCH_CONFIDENCE",
    "CROSS_DISCIPLINE_WARNING",
]

GRID_MATCH_CONFIDENCE = 0.90
POSITION_MATCH_CONFIDENCE = 0.70
CROSS_DISCIPLINE_FACTOR = 0.85
CROSS_DISCIPLINE_WARNING = "Cross-discipline match — verify element identity"

# Element types that continue from storey to storey.
_VERTICAL_TYPES = frozenset({"column", "wall"})
_UNKNOWN_DISCIPLINE = "unknown"
_EPS = 1e-9

_VERTICAL_GRID_TOKENS = frozenset({"vertical", "v", "x", "north-south", "ns"})
_HORIZONTAL_GRID_TOKENS = frozenset({"horizontal", "h", "y", "east-west", "ew"})


# --------------------------------------------------------------------------- #
# Public data model
# --------------------------------------------------------------------------- #
@dataclass
class SheetAppearance:
    sheet_id: str
    proposal_id: str
    confidence: float
    position_m: dict  # {"x": float, "y": float}


@dataclass
class CrossSheetLink:
    link_id: str
    element_type: str  # "column", "wall", "beam", "slab"
    canonical_id: str  # ONE stable UUID across all sheets
    grid_ref: Optional[str]  # e.g. "B3" if determinable
    storey_range: list[str]  # storeys where element appears
    sheet_appearances: list[SheetAppearance]
    primary_sheet_id: str  # highest-confidence sheet appearance
    link_confidence: float
    warnings: list[str] = field(default_factory=list)


# --------------------------------------------------------------------------- #
# Internal helpers
# --------------------------------------------------------------------------- #
def _get(obj: Any, *names: str, default: Any = None) -> Any:
    """Return the first non-None attribute/key among ``names``."""
    if obj is None:
        return default
    for name in names:
        if isinstance(obj, dict):
            value = obj.get(name)
        else:
            value = getattr(obj, name, None)
        if value is not None:
            return value
    return default


def _norm(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        value = value.value
    return str(value).strip().lower()


def _to_float(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _position(proposal: Any) -> Optional[tuple[float, float]]:
    raw = _get(proposal, "position_m", "position", "centroid", "location")
    if isinstance(raw, dict):
        x, y = _to_float(raw.get("x")), _to_float(raw.get("y"))
    elif isinstance(raw, (list, tuple)) and len(raw) >= 2:
        x, y = _to_float(raw[0]), _to_float(raw[1])
    elif raw is not None:
        x, y = _to_float(getattr(raw, "x", None)), _to_float(getattr(raw, "y", None))
    else:
        x, y = _to_float(_get(proposal, "x")), _to_float(_get(proposal, "y"))
    if x is None or y is None:
        return None
    return (x, y)


def _grid_ref(proposal: Any) -> Optional[str]:
    raw = _get(proposal, "grid_ref", "grid_reference")
    if raw is None:
        return None
    text = str(raw).strip().upper()
    return text or None


def _is_vertical(element_type: str) -> bool:
    return element_type in _VERTICAL_TYPES or element_type.rsplit("_", 1)[-1] in _VERTICAL_TYPES


def _storey_name(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        return str(value.value).strip()
    if isinstance(value, str):
        return value.strip()
    return str(_get(value, "name", "storey_name", "label", "storey_id", default="")).strip()


@dataclass
class _Candidate:
    sheet_id: str
    proposal_id: str
    element_type: str
    grid_ref: Optional[str]
    confidence: float
    position: Optional[tuple[float, float]]
    discipline: str
    storey_key: str
    storey_order: int


@dataclass
class _Cluster:
    element_type: str
    anchor: tuple[float, float]
    members: list[_Candidate] = field(default_factory=list)

    @property
    def sheets(self) -> set[str]:
        return {m.sheet_id for m in self.members}

    @property
    def storey_keys(self) -> set[str]:
        return {m.storey_key for m in self.members}

    @property
    def discipline(self) -> str:
        return self.members[0].discipline

    @property
    def grid_ref(self) -> Optional[str]:
        for member in self.members:
            if member.grid_ref:
                return member.grid_ref
        return None


class _StoreyContext:
    """Resolves which storey(s) each sheet shows, and their vertical order."""

    def __init__(self, sheet_identifications: dict, detected_storeys: Iterable) -> None:
        self._order: dict[str, int] = {}
        self._sheet_storeys: dict[str, list[str]] = {}

        storeys = list(detected_storeys or [])
        parsed: list[tuple[str, Optional[float], list[str]]] = []
        for storey in storeys:
            name = _storey_name(storey)
            if not name:
                continue
            elevation = _to_float(_get(storey, "elevation_m", "elevation", "level_m"))
            sheets: list[str] = []
            raw_sheets = _get(storey, "sheet_ids", "sheets")
            if isinstance(raw_sheets, (list, tuple, set)):
                sheets.extend(str(s) for s in raw_sheets)
            single = _get(storey, "sheet_id", "source_sheet_id")
            if single is not None:
                sheets.append(str(single))
            parsed.append((name, elevation, sheets))

        if parsed and all(p[1] is not None for p in parsed):
            parsed.sort(key=lambda p: p[1])  # type: ignore[arg-type,return-value]
        for index, (name, _elev, sheets) in enumerate(parsed):
            self._order.setdefault(name, index)
            for sheet_id in sheets:
                names = self._sheet_storeys.setdefault(sheet_id, [])
                if name not in names:
                    names.append(name)

        # Sheet identification wins over storey->sheet back references.
        for sheet_id, ident in (sheet_identifications or {}).items():
            names = self._names_from_identification(ident)
            if names:
                self._sheet_storeys[str(sheet_id)] = names
                for name in names:
                    self._order.setdefault(name, len(self._order))

    @staticmethod
    def _names_from_identification(ident: Any) -> list[str]:
        many = _get(ident, "storeys", "storey_names", "levels")
        names: list[str] = []
        if isinstance(many, (list, tuple, set)):
            names = [n for n in (_storey_name(v) for v in many) if n]
        if not names:
            single = _storey_name(_get(ident, "storey", "storey_name", "level", "floor_level", "storey_label"))
            if single:
                names = [single]
        return names

    def names(self, sheet_id: str) -> list[str]:
        return sorted(self._sheet_storeys.get(sheet_id, []), key=lambda n: self._order.get(n, 10**6))

    def key(self, sheet_id: str) -> str:
        names = self.names(sheet_id)
        return "|".join(names) if names else f"sheet:{sheet_id}"

    def order(self, sheet_id: str) -> int:
        names = self.names(sheet_id)
        if not names:
            return 10**6
        return min(self._order.get(n, 10**6) for n in names)

    def range_for(self, sheet_ids: Iterable[str]) -> list[str]:
        seen: dict[str, None] = {}
        for sheet_id in sheet_ids:
            for name in self.names(sheet_id):
                seen.setdefault(name, None)
        return sorted(seen, key=lambda n: self._order.get(n, 10**6))


class _GridResolver:
    """Derives a grid reference such as ``"B3"`` from a position."""

    def __init__(self, detected_grids: Iterable, tolerance_m: float) -> None:
        self._tol = tolerance_m
        self._vertical: list[tuple[str, float]] = []  # constant X
        self._horizontal: list[tuple[str, float]] = []  # constant Y
        for grid in detected_grids or []:
            label = str(_get(grid, "label", "name", "grid_ref", "id", default="")).strip().upper()
            orientation = _norm(_get(grid, "orientation", "direction", "axis"))
            coordinate = _to_float(_get(grid, "position_m", "position", "offset_m", "coordinate_m"))
            if not label or coordinate is None:
                continue
            if orientation in _VERTICAL_GRID_TOKENS:
                self._vertical.append((label, coordinate))
            elif orientation in _HORIZONTAL_GRID_TOKENS:
                self._horizontal.append((label, coordinate))

    def resolve(self, position: Optional[tuple[float, float]]) -> Optional[str]:
        if position is None or not self._vertical or not self._horizontal:
            return None
        x_label = self._nearest(self._vertical, position[0])
        y_label = self._nearest(self._horizontal, position[1])
        if x_label is None or y_label is None:
            return None
        # Conventional order: alphabetic axis first, numeric axis second.
        if x_label.isdigit() and not y_label.isdigit():
            return f"{y_label}{x_label}"
        return f"{x_label}{y_label}"

    def _nearest(self, lines: list[tuple[str, float]], value: float) -> Optional[str]:
        best_label, best_dist = None, self._tol + _EPS
        for label, coordinate in lines:
            dist = abs(coordinate - value)
            if dist <= best_dist:
                best_label, best_dist = label, dist
        return best_label


def _collect_candidates(
    proposals_by_sheet: dict[str, list],
    sheet_identifications: dict[str, object],
    storeys: _StoreyContext,
) -> list[_Candidate]:
    candidates: list[_Candidate] = []
    for sheet_id, proposals in (proposals_by_sheet or {}).items():
        sheet_id = str(sheet_id)
        discipline = _norm(_get((sheet_identifications or {}).get(sheet_id), "discipline")) or _UNKNOWN_DISCIPLINE
        storey_key = storeys.key(sheet_id)
        storey_order = storeys.order(sheet_id)
        for index, proposal in enumerate(proposals or []):
            element_type = _norm(_get(proposal, "element_type", "type", "proposed_type"))
            if not element_type:
                logger.debug("Skipping proposal %s on %s: no element type", index, sheet_id)
                continue
            proposal_id = str(_get(proposal, "proposal_id", "id", default=f"{sheet_id}#{index}"))
            confidence = _to_float(_get(proposal, "confidence", default=0.0)) or 0.0
            candidates.append(
                _Candidate(
                    sheet_id=sheet_id,
                    proposal_id=proposal_id,
                    element_type=element_type,
                    grid_ref=_grid_ref(proposal),
                    confidence=min(max(confidence, 0.0), 1.0),
                    position=_position(proposal),
                    discipline=discipline,
                    storey_key=storey_key,
                    storey_order=storey_order,
                )
            )
    return candidates


def _is_cross_discipline(members: Iterable[_Candidate]) -> bool:
    known = {m.discipline for m in members if m.discipline != _UNKNOWN_DISCIPLINE}
    return len(known) > 1


def _build_link(
    element_type: str,
    members: list[_Candidate],
    canonical_id: str,
    grid_ref: Optional[str],
    base_confidence: float,
    storeys: _StoreyContext,
) -> CrossSheetLink:
    ordered = sorted(members, key=lambda m: (m.storey_order, m.sheet_id, m.proposal_id))
    appearances = [
        SheetAppearance(
            sheet_id=m.sheet_id,
            proposal_id=m.proposal_id,
            confidence=m.confidence,
            position_m=({"x": m.position[0], "y": m.position[1]} if m.position else {}),
        )
        for m in ordered
    ]
    primary = max(appearances, key=lambda a: a.confidence)
    warnings: list[str] = []
    confidence = base_confidence
    if _is_cross_discipline(members):
        warnings.append(CROSS_DISCIPLINE_WARNING)
        confidence *= CROSS_DISCIPLINE_FACTOR
    return CrossSheetLink(
        link_id=str(uuid.uuid4()),
        element_type=element_type,
        canonical_id=canonical_id,
        grid_ref=grid_ref,
        storey_range=storeys.range_for(a.sheet_id for a in appearances),
        sheet_appearances=appearances,
        primary_sheet_id=primary.sheet_id,
        link_confidence=round(confidence, 4),
        warnings=warnings,
    )


# --------------------------------------------------------------------------- #
# Strategy 1 — grid reference matching
# --------------------------------------------------------------------------- #
def _link_by_grid_reference(
    candidates: list[_Candidate],
    storeys: _StoreyContext,
    allow_cross_discipline: bool,
) -> tuple[list[CrossSheetLink], set[int]]:
    groups: dict[tuple[str, str], list[_Candidate]] = {}
    for cand in candidates:
        if cand.grid_ref:
            groups.setdefault((cand.element_type, cand.grid_ref), []).append(cand)

    links: list[CrossSheetLink] = []
    consumed: set[int] = set()
    for (element_type, grid_ref), group in sorted(groups.items()):
        partitions: list[tuple[str, list[_Candidate]]]
        disciplines = {c.discipline for c in group}
        if allow_cross_discipline or len(disciplines) == 1:
            partitions = [("", group)]
        else:
            partitions = [(d, [c for c in group if c.discipline == d]) for d in sorted(disciplines)]

        for discipline, part in partitions:
            best_per_sheet: dict[str, _Candidate] = {}
            for cand in sorted(part, key=lambda c: (-c.confidence, c.proposal_id)):
                best_per_sheet.setdefault(cand.sheet_id, cand)
            if len(best_per_sheet) < 2:
                continue
            name = f"{element_type}:{grid_ref}" + (f":{discipline}" if discipline else "")
            canonical_id = str(uuid.uuid5(uuid.NAMESPACE_DNS, name))
            links.append(
                _build_link(
                    element_type,
                    list(best_per_sheet.values()),
                    canonical_id,
                    grid_ref,
                    GRID_MATCH_CONFIDENCE,
                    storeys,
                )
            )
            consumed.update(id(c) for c in part)
    return links, consumed


# --------------------------------------------------------------------------- #
# Strategy 2 — position matching
# --------------------------------------------------------------------------- #
class _ClusterIndex:
    """Spatial hash over cluster anchors so matching stays near-linear."""

    def __init__(self, tolerance_m: float) -> None:
        self._cell = max(tolerance_m, 1e-6)
        self._cells: dict[tuple[int, int], list[_Cluster]] = {}

    def _cell_of(self, position: tuple[float, float]) -> tuple[int, int]:
        return (math.floor(position[0] / self._cell), math.floor(position[1] / self._cell))

    def nearby(self, position: tuple[float, float]) -> Iterable[_Cluster]:
        cx, cy = self._cell_of(position)
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                yield from self._cells.get((cx + dx, cy + dy), ())

    def add(self, cluster: _Cluster) -> None:
        self._cells.setdefault(self._cell_of(cluster.anchor), []).append(cluster)


def _can_join(
    cluster: _Cluster,
    cand: _Candidate,
    tolerance_m: float,
    vertical: bool,
    allow_cross_discipline: bool,
) -> bool:
    assert cand.position is not None
    if cand.sheet_id in cluster.sheets:
        return False
    if cand.grid_ref and cluster.grid_ref and cand.grid_ref != cluster.grid_ref:
        return False
    if vertical:
        if cand.storey_key in cluster.storey_keys:
            return False
    elif cluster.storey_keys != {cand.storey_key}:
        return False
    if not allow_cross_discipline and cand.discipline != cluster.discipline:
        return False
    return (
        abs(cand.position[0] - cluster.anchor[0]) <= tolerance_m + _EPS
        and abs(cand.position[1] - cluster.anchor[1]) <= tolerance_m + _EPS
    )


def _link_by_position(
    candidates: list[_Candidate],
    storeys: _StoreyContext,
    grids: _GridResolver,
    tolerance_m: float,
    allow_cross_discipline: bool,
) -> list[CrossSheetLink]:
    by_type: dict[str, list[_Candidate]] = {}
    for cand in candidates:
        if cand.position is not None:
            by_type.setdefault(cand.element_type, []).append(cand)

    links: list[CrossSheetLink] = []
    for element_type, group in sorted(by_type.items()):
        vertical = _is_vertical(element_type)
        index = _ClusterIndex(tolerance_m)
        clusters: list[_Cluster] = []
        for cand in sorted(group, key=lambda c: (c.storey_order, -c.confidence, c.sheet_id, c.proposal_id)):
            assert cand.position is not None
            best: Optional[_Cluster] = None
            best_dist = math.inf
            for cluster in index.nearby(cand.position):
                if not _can_join(cluster, cand, tolerance_m, vertical, allow_cross_discipline):
                    continue
                dist = math.hypot(cand.position[0] - cluster.anchor[0], cand.position[1] - cluster.anchor[1])
                if dist < best_dist:
                    best, best_dist = cluster, dist
            if best is None:
                best = _Cluster(element_type=element_type, anchor=cand.position)
                clusters.append(best)
                index.add(best)
            best.members.append(cand)

        for cluster in clusters:
            if len(cluster.members) < 2:
                continue
            primary = max(cluster.members, key=lambda m: m.confidence)
            grid_ref = cluster.grid_ref or grids.resolve(primary.position)
            links.append(
                _build_link(
                    element_type,
                    cluster.members,
                    str(uuid.uuid4()),
                    grid_ref,
                    POSITION_MATCH_CONFIDENCE,
                    storeys,
                )
            )
    return links


# --------------------------------------------------------------------------- #
# Public entry point
# --------------------------------------------------------------------------- #
def link_across_sheets(
    proposals_by_sheet: dict[str, list],  # sheet_id → proposals list
    sheet_identifications: dict[str, object],  # sheet_id → SheetIdentification
    detected_storeys: list,
    detected_grids: list,
    position_tolerance_m: float = 0.050,  # 50mm position match tolerance
    allow_cross_discipline: bool = True,
) -> list[CrossSheetLink]:
    """Link proposals describing the same physical element across sheets.

    Only elements that appear on at least two sheets produce a link. Elements
    seen on a single sheet are left alone.

    Args:
        proposals_by_sheet: ``sheet_id`` → list of structural proposals.
        sheet_identifications: ``sheet_id`` → sheet identification (discipline,
            storey).
        detected_storeys: storeys detected for the drawing set.
        detected_grids: grid lines detected for the drawing set (used only to
            report ``grid_ref`` on position-matched links).
        position_tolerance_m: maximum X and Y offset (metres) for a position
            match.
        allow_cross_discipline: when ``True`` (default) a match between sheets
            of different disciplines is linked with a warning; when ``False``
            such matches are never made.

    Returns:
        Links in deterministic order (element type, grid reference, storey).
    """
    if position_tolerance_m < 0:
        raise ValueError("position_tolerance_m must be >= 0")

    storeys = _StoreyContext(sheet_identifications, detected_storeys)
    grids = _GridResolver(detected_grids, position_tolerance_m)
    candidates = _collect_candidates(proposals_by_sheet, sheet_identifications, storeys)

    grid_links, consumed = _link_by_grid_reference(candidates, storeys, allow_cross_discipline)
    remaining = [c for c in candidates if id(c) not in consumed]
    position_links = _link_by_position(remaining, storeys, grids, position_tolerance_m, allow_cross_discipline)

    links = grid_links + position_links
    links.sort(
        key=lambda l: (
            l.element_type,
            l.grid_ref or "",
            l.sheet_appearances[0].sheet_id,
            l.canonical_id,
        )
    )
    logger.info(
        "Cross-sheet linking: %d grid-reference links, %d position links across %d sheets",
        len(grid_links),
        len(position_links),
        len(proposals_by_sheet or {}),
    )
    return links
