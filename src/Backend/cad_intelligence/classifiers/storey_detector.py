"""Rule-based storey detection across a multi-sheet drawing set.

Signals, applied in order (each only fills what earlier ones left open):

1. Title block / sheet name keywords ("ground floor", "level 01", "basement 2").
   If a title names several storeys the left-most one is used.
2. Elevation markers (``+3.000``, ``-3.150``, ``±0.000``). A sheet contributes
   an elevation only when one value clearly dominates (sections/elevations that
   show many levels are ignored). Sheets with an elevation but no title label
   get a best-effort label derived from the elevation.
3. Grid bubble cross-reference: sheets that are still unresolved and share the
   same grid-label set are treated as stacked floors of one building and are
   labelled in sheet order. Unresolved sheets whose grid matches an already
   resolved sheet are NOT given a new storey (they are most likely another
   discipline's drawing of a known storey, and inventing a storey is worse
   than skipping one).
4. Nothing detected: a single sheet becomes storey "G" at 0.0 m; a multi-sheet
   set yields no storeys (``detection_method="undetected"``).

Elevations are never invented: ``elevation_m`` is ``None`` unless a marker or
the single-sheet default supplied it.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from pydantic import BaseModel, ConfigDict, Field

from .sheet_classifier import DrawingView, build_view, clean_text

__all__ = ["Storey", "StoreyStack", "detect_storeys"]

METHOD_TITLE: Final = "title_block"
METHOD_ELEVATION: Final = "elevation_markers"
METHOD_GRID: Final = "grid_cross_reference"
METHOD_SINGLE: Final = "single_sheet_default"
METHOD_NONE: Final = "undetected"
_METHOD_ORDER: Final = (METHOD_TITLE, METHOD_ELEVATION, METHOD_GRID)


class Storey(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    label: str
    elevation_m: float | None = None
    source_sheet_index: int = Field(ge=0)


class StoreyStack(BaseModel):
    model_config = ConfigDict(frozen=True)

    storeys: list[Storey] = Field(default_factory=list)
    detection_method: str


# --------------------------------------------------------------------------- #
# Title-block patterns
# --------------------------------------------------------------------------- #
_ORDINALS: Final[dict[str, int]] = {
    "first": 1, "second": 2, "third": 3, "fourth": 4, "fifth": 5,
    "sixth": 6, "seventh": 7, "eighth": 8, "ninth": 9, "tenth": 10,
}
_ORD_WORDS = "|".join(_ORDINALS)
_FLOOR_NOUN = r"(?:floor|level|storey|story)"
_SEP = r"[\s_\-]*"


def _num_label(n: int) -> str:
    return "G" if n == 0 else f"{n:02d}"


def _basement_label(n: int) -> str:
    return f"B{max(n, 1)}"


# (pattern, label builder taking the match). Matching is done on cleaned text
# with underscores replaced by spaces; all but the bare "B1" pattern are
# case-insensitive.
_LABEL_PATTERNS: Final[tuple[tuple[re.Pattern[str], Any], ...]] = (
    (re.compile(r"\blower[\s\-]+ground\b", re.I), lambda m: "LG"),
    (
        re.compile(rf"\b({_ORD_WORDS})[\s\-]+basement\b", re.I),
        lambda m: _basement_label(_ORDINALS[m.group(1).lower()]),
    ),
    (
        re.compile(rf"\bbasement(?:{_SEP}(?:level|floor)?{_SEP}(\d{{1,2}}))?\b", re.I),
        lambda m: _basement_label(int(m.group(1)) if m.group(1) else 1),
    ),
    (re.compile(rf"\bground[\s\-]+{_FLOOR_NOUN}\b", re.I), lambda m: "G"),
    (
        re.compile(rf"\b({_ORD_WORDS})[\s\-]+{_FLOOR_NOUN}\b", re.I),
        lambda m: _num_label(_ORDINALS[m.group(1).lower()]),
    ),
    (
        re.compile(rf"\b(\d{{1,2}})(?:st|nd|rd|th)[\s\-]+{_FLOOR_NOUN}\b", re.I),
        lambda m: _num_label(int(m.group(1))),
    ),
    (
        re.compile(rf"\b(?:level|lvl|floor|storey|story){_SEP}(\d{{1,2}})\b", re.I),
        lambda m: _num_label(int(m.group(1))),
    ),
    (re.compile(r"\broof[\s\-]+(?:plan|level|floor|slab)\b", re.I), lambda m: "R"),
    (re.compile(r"\bB(\d)\b"), lambda m: _basement_label(int(m.group(1)))),
)


def _label_from_text(text: str) -> str | None:
    """Left-most storey label named in ``text`` (None if none)."""
    best: tuple[int, int, str] | None = None  # (start, -length, label)
    for pattern, build in _LABEL_PATTERNS:
        match = pattern.search(text)
        if match is None:
            continue
        key = (match.start(), -(match.end() - match.start()), str(build(match)))
        if best is None or key < best:
            best = key
    return None if best is None else best[2]


def _label_from_title(view: DrawingView) -> str | None:
    parts = [*view.title_block_text, view.sheet_name]
    text = clean_text(" \n ".join(p for p in parts if p)).replace("_", " ")
    return _label_from_text(text)


# --------------------------------------------------------------------------- #
# Elevation markers
# --------------------------------------------------------------------------- #
_ELEVATION_RE: Final = re.compile(
    r"(?<![\w.])(?P<sign>±|\+/-|\+-|[+\-\u2212\u2013])\s?(?P<val>\d{1,3}\.\d{3})(?!\d)"
)
_PLUS_MINUS: Final = frozenset({"±", "+/-", "+-"})
_ELEVATION_TOLERANCE_M: Final = 0.005


def _elevation_values(text: str) -> list[float]:
    values: list[float] = []
    for m in _ELEVATION_RE.finditer(text):
        sign, magnitude = m.group("sign"), float(m.group("val"))
        if sign in _PLUS_MINUS:
            if magnitude == 0.0:
                values.append(0.0)
            continue  # "±0.005" style tolerances are not levels
        values.append(-magnitude if sign in {"-", "\u2212", "\u2013"} else magnitude)
    return values


def _sheet_elevation(view: DrawingView) -> float | None:
    """The sheet's dominant level marker, or None if absent/ambiguous."""
    title = set(view.title_block_text)
    counter: Counter[float] = Counter()
    for item in view.text_items:
        if item.text in title:
            continue
        for value in _elevation_values(item.text):
            value = round(value, 3)
            counter[value] += 1
    if not counter:
        return None
    ranked = counter.most_common()
    if len(ranked) == 1:
        return ranked[0][0]
    if ranked[0][1] > ranked[1][1]:
        return ranked[0][0]
    return None


# --------------------------------------------------------------------------- #
# Grid bubbles
# --------------------------------------------------------------------------- #
_GRID_LAYER_TOKENS: Final = frozenset({"GRID", "GRIDS", "AXIS", "AXES"})
_GRID_LABEL_RE: Final = re.compile(r"^(?:[A-Za-z]{1,2}|\d{1,2})$")
_MIN_GRID_LABELS: Final = 3
_GRID_MATCH_JACCARD: Final = 0.8


def _grid_signature(view: DrawingView) -> frozenset[str]:
    labels: set[str] = set()
    for item in view.text_items:
        tokens = {t for t in re.split(r"[^A-Z0-9]+", item.layer.upper()) if t}
        if tokens & _GRID_LAYER_TOKENS and _GRID_LABEL_RE.match(item.text):
            labels.add(item.text.upper())
    return frozenset(labels) if len(labels) >= _MIN_GRID_LABELS else frozenset()


def _same_grid(a: frozenset[str], b: frozenset[str]) -> bool:
    if not a or not b:
        return False
    return len(a & b) / len(a | b) >= _GRID_MATCH_JACCARD


# --------------------------------------------------------------------------- #
# Candidates and ordering
# --------------------------------------------------------------------------- #
@dataclass(slots=True)
class _Candidate:
    sheet_index: int
    label: str
    elevation: float | None
    methods: set[str] = field(default_factory=set)


def _label_rank(label: str) -> float:
    if label == "LG":
        return -0.5
    if label == "G":
        return 0.0
    if label == "R":
        return 10_000.0
    if re.fullmatch(r"B\d+", label):
        return -float(label[1:])
    if label.isdigit():
        return float(label)
    return 5_000.0


def _next_free_label(start: int, used: set[str], *, basement: bool) -> tuple[str, int]:
    n = start
    while True:
        label = _basement_label(n) if basement else _num_label(n)
        if label not in used:
            return label, n
        n += 1


def _derive_from_elevations(
    pending: list[tuple[int, float]], used: set[str], taken: list[float]
) -> list[_Candidate]:
    """Best-effort labels for sheets that only have an elevation."""
    out: list[_Candidate] = []
    seen: list[float] = list(taken)

    def known(elev: float) -> bool:
        return any(abs(elev - s) <= _ELEVATION_TOLERANCE_M for s in seen)

    unique: list[tuple[int, float]] = []
    for index, elev in sorted(pending):
        if known(elev):
            continue
        seen.append(elev)
        unique.append((index, elev))

    positives = sorted((u for u in unique if u[1] > _ELEVATION_TOLERANCE_M), key=lambda u: u[1])
    negatives = sorted((u for u in unique if u[1] < -_ELEVATION_TOLERANCE_M), key=lambda u: -u[1])
    zeros = [u for u in unique if abs(u[1]) <= _ELEVATION_TOLERANCE_M]

    for index, elev in zeros:
        if "G" not in used:
            used.add("G")
            out.append(_Candidate(index, "G", elev, {METHOD_ELEVATION}))
    n = 1
    for index, elev in positives:
        label, n = _next_free_label(n, used, basement=False)
        used.add(label)
        out.append(_Candidate(index, label, elev, {METHOD_ELEVATION}))
        n += 1
    n = 1
    for index, elev in negatives:
        label, n = _next_free_label(n, used, basement=True)
        used.add(label)
        out.append(_Candidate(index, label, elev, {METHOD_ELEVATION}))
        n += 1
    return out


def _stack_by_grid(
    unresolved: list[int],
    signatures: list[frozenset[str]],
    resolved_signatures: list[frozenset[str]],
    used: set[str],
) -> list[_Candidate]:
    groups: list[list[int]] = []
    for index in unresolved:
        sig = signatures[index]
        if not sig:
            continue
        for group in groups:
            if _same_grid(signatures[group[0]], sig):
                group.append(index)
                break
        else:
            groups.append([index])

    out: list[_Candidate] = []
    for group in groups:
        if len(group) < 2:
            continue
        if any(_same_grid(signatures[group[0]], r) for r in resolved_signatures):
            continue
        n = 0
        for index in sorted(group):
            while _num_label(n) in used:
                n += 1
            label = _num_label(n)
            used.add(label)
            out.append(_Candidate(index, label, None, {METHOD_GRID}))
            n += 1
    return out


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #
def detect_storeys(drawings: Sequence[Any]) -> StoreyStack:
    """Detect the storeys covered by a set of parsed drawing sheets."""
    if len(drawings) == 0:
        return StoreyStack(storeys=[], detection_method=METHOD_NONE)

    views = [build_view(d) for d in drawings]
    titles = [_label_from_title(v) for v in views]
    elevations = [_sheet_elevation(v) for v in views]
    signatures = [_grid_signature(v) for v in views]

    candidates: list[_Candidate] = []
    used: set[str] = set()

    # 1. Title block keywords (elevation from markers is attached when present).
    for i, label in enumerate(titles):
        if label is None:
            continue
        methods = {METHOD_TITLE}
        if elevations[i] is not None:
            methods.add(METHOD_ELEVATION)
        candidates.append(_Candidate(i, label, elevations[i], methods))
        used.add(label)

    # 2. Elevation-only sheets.
    taken = [c.elevation for c in candidates if c.elevation is not None]
    pending = [
        (i, elev) for i, elev in enumerate(elevations) if titles[i] is None and elev is not None
    ]
    candidates.extend(_derive_from_elevations(pending, used, taken))

    # 3. Grid cross-reference for sheets still unresolved.
    resolved_idx = {c.sheet_index for c in candidates}
    unresolved = [i for i in range(len(views)) if i not in resolved_idx]
    resolved_sigs = [signatures[i] for i in sorted(resolved_idx)]
    candidates.extend(_stack_by_grid(unresolved, signatures, resolved_sigs, used))

    if not candidates:
        if len(views) == 1:
            only = Storey(id="storey_g", label="G", elevation_m=0.0, source_sheet_index=0)
            return StoreyStack(storeys=[only], detection_method=METHOD_SINGLE)
        return StoreyStack(storeys=[], detection_method=METHOD_NONE)

    # De-duplicate by label (several disciplines drawing the same storey).
    merged: dict[str, _Candidate] = {}
    for cand in sorted(candidates, key=lambda c: c.sheet_index):
        kept = merged.get(cand.label)
        if kept is None:
            merged[cand.label] = cand
            continue
        kept.methods |= cand.methods
        if kept.elevation is None and cand.elevation is not None:
            kept.elevation = cand.elevation
            kept.methods.add(METHOD_ELEVATION)

    ordered = sorted(merged.values(), key=lambda c: (_label_rank(c.label), c.sheet_index))
    storeys = [
        Storey(
            id=f"storey_{c.label.lower()}",
            label=c.label,
            elevation_m=c.elevation,
            source_sheet_index=c.sheet_index,
        )
        for c in ordered
    ]
    used_methods = set().union(*(c.methods for c in ordered))
    method = "+".join(m for m in _METHOD_ORDER if m in used_methods)
    return StoreyStack(storeys=storeys, detection_method=method)
