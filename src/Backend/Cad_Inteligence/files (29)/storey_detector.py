"""Storey detection for a single drawing sheet.

Detection priority:
    1. Level markers in TEXT/MTEXT ("+3.600", "\u00b10.000", "-0.450"), clustered
       within 0.05 m. Ordinals are assigned 0..n-1 from the lowest level.
    2. Storey-height annotations (2500-5000 mm) attached to the nearest marker.
    3. Layer-name signals (GF, FIRST, ROOF, B1, L2 ...). Ordinals follow the
       floor number (BASEMENT/B1 = -1, GF/GROUND = 0, FF/FIRST = 1, ...). Levels
       are estimated from the ordinal and the annotated height (3.0 m default).
    4. A floor named in the drawing title ("FIRST FLOOR PLAN").
    5. Default: a single inferred "Ground Floor".

``detect_storeys`` never raises. Storey ids are deterministic (uuid5 of the
document, sheet, ordinal and level), so re-running on the same sheet yields the
same ids and an upsert is idempotent.
"""
from __future__ import annotations

import logging
import math
import re
import statistics
import uuid
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

try:
    from .sheet_identifier import (
        TextItem,
        extract_layer_names,
        extract_text_items,
    )
except ImportError:  # modules imported as top-level scripts
    from sheet_identifier import (  # type: ignore[no-redef]
        TextItem,
        extract_layer_names,
        extract_text_items,
    )

if TYPE_CHECKING:
    from contracts import RawSheet
    from sheet_identifier import SheetIdentification

__all__ = ["DetectedStorey", "detect_storeys"]

logger = logging.getLogger(__name__)

_NAMESPACE = uuid.UUID("5b1f1c1e-6d0a-4c53-9d8e-3c2f7a9e4b10")
_CLUSTER_TOLERANCE_M = 0.05
_FLOAT_SLACK = 1e-9
_MAX_ABS_LEVEL_M = 200.0
_DEFAULT_STOREY_HEIGHT_M = 3.0
_HEIGHT_RANGE_MM = (2500, 5000)

_MARKER_RE = re.compile(r"(?<![\d.])([+\-\u00b1]?)(\d+\.\d{2,3})(?!\d|\.\d)")
_LEVEL_KEYWORD_RE = re.compile(r"\b(?:FFL|SSL|FL|RL|GL|LEVEL|LVL|TOS|FFE)\b")
_HEIGHT_RE = re.compile(r"^\d{3,4}$")
_TOKEN_SPLIT_RE = re.compile(r"[^A-Z0-9]+")
_LEVEL_TOKEN_RE = re.compile(r"^(?:L|LVL|LEVEL)(\d)$")
_BASEMENT_TOKEN_RE = re.compile(r"^B(\d)$")
_ORDINAL_TOKEN_RE = re.compile(r"^(\d)(?:ST|ND|RD|TH)(?:FLOOR|FLR|FL)?$")

_ROOF = "ROOF"
_WORD_ORDINALS = {
    "BASEMENT": -1, "GROUND": 0, "FIRST": 1, "SECOND": 2, "THIRD": 3,
    "FOURTH": 4, "FIFTH": 5,
}
_SHORT_ORDINALS = {"GF": 0, "FF": 1, "SF": 2}
_WORD_SUFFIXES = {"", "FLOOR", "FLR", "FL", "PLAN", "LEVEL", "LVL", "SLAB"}
_ORDINAL_WORDS = [
    "", "First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh",
    "Eighth", "Ninth", "Tenth",
]


@dataclass
class DetectedStorey:
    storey_id: str
    name: str
    level_m: float
    height_m: float | None
    ordinal: int  # 0 = lowest for marker-derived storeys; floor number for layer-derived
    source: str  # "level_marker", "layer_name", "ifc_storey", "inferred"
    confidence: float
    source_refs: list[str]


@dataclass
class _Marker:
    value: float
    raw: str
    x: float | None
    y: float | None
    ref: str
    explicit: bool


@dataclass
class _Annotation:
    height_mm: int
    x: float | None
    y: float | None
    ref: str


# --------------------------------------------------------------------------- #
# Naming
# --------------------------------------------------------------------------- #

def _ordinal_word(n: int) -> str:
    if 0 < n < len(_ORDINAL_WORDS):
        return _ORDINAL_WORDS[n]
    suffix = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{suffix}"


def _floor_name(level_m: float) -> str:
    if level_m < 2.5:
        return "Ground Floor"
    if level_m < 5.0:
        number = 1
    elif level_m < 8.5:
        number = 2
    else:
        number = 3 + int((level_m - 8.5) // 3.5)
    return f"{_ordinal_word(number)} Floor"


def _assign_names(levels: list[float], overrides: dict[int, str] | None = None) -> list[str]:
    """Names for ``levels`` (ascending) following the naming convention."""
    overrides = overrides or {}
    basement_idx = sorted(
        (i for i, lv in enumerate(levels) if lv < -0.1 and i not in overrides),
        key=lambda i: -levels[i],
    )
    basement_rank = {idx: rank + 1 for rank, idx in enumerate(basement_idx)}
    names: list[str] = []
    seen: set[str] = set()
    for idx, level in enumerate(levels):
        if idx in overrides:
            name = overrides[idx]
        elif idx in basement_rank:
            name = "Basement" if len(basement_idx) == 1 else f"B{basement_rank[idx]}"
        else:
            name = _floor_name(level)
        if name in seen:
            name = f"{name} ({level:+.3f} m)"
        seen.add(name)
        names.append(name)
    return names


def _storey_id(sheet_id: Any, ordinal: int, level_m: float) -> str:
    source_doc_id = str(getattr(sheet_id, "source_doc_id", "") or "")
    sheet = str(getattr(sheet_id, "sheet_id", "") or "")
    return str(uuid.uuid5(_NAMESPACE, f"{source_doc_id}|{sheet}|{ordinal}|{level_m:.3f}"))


# --------------------------------------------------------------------------- #
# Level markers
# --------------------------------------------------------------------------- #

def _normalise_level_text(text: str) -> str:
    text = text.replace("\u2212", "-").replace("\u2013", "-")
    return text.replace("+/-", "\u00b1").replace("+-", "\u00b1")


def _find_markers(items: list[TextItem]) -> list[_Marker]:
    markers: list[_Marker] = []
    for item in items:
        text = _normalise_level_text(item.text)
        has_keyword = bool(_LEVEL_KEYWORD_RE.search(text.upper()))
        for match in _MARKER_RE.finditer(text):
            sign, digits = match.group(1), match.group(2)
            decimals = len(digits.split(".")[1])
            explicit = bool(sign) or has_keyword
            if not explicit and decimals != 3:
                continue  # "2.50" without sign or keyword is far more likely a dimension
            value = float(digits)
            if sign == "-":
                value = -value
            value += 0.0  # normalise -0.0
            if abs(value) > _MAX_ABS_LEVEL_M:
                continue
            markers.append(
                _Marker(value=value, raw=match.group(0), x=item.x, y=item.y,
                        ref=_ref(item, match.group(0)), explicit=explicit)
            )
    return markers


def _ref(item: TextItem, raw: str) -> str:
    if item.ref:
        return f"entity:{item.ref}"
    where = f"@({item.x:.0f},{item.y:.0f})" if item.x is not None and item.y is not None else ""
    return f"text:{raw}{where}"


def _cluster(markers: list[_Marker]) -> list[list[_Marker]]:
    clusters: list[list[_Marker]] = []
    for marker in sorted(markers, key=lambda m: m.value):
        if clusters and marker.value - clusters[-1][0].value <= _CLUSTER_TOLERANCE_M + _FLOAT_SLACK:
            clusters[-1].append(marker)
        else:
            clusters.append([marker])
    return clusters


def _find_annotations(items: list[TextItem]) -> list[_Annotation]:
    found: list[_Annotation] = []
    low, high = _HEIGHT_RANGE_MM
    for item in items:
        text = item.text.strip()
        if not _HEIGHT_RE.match(text):
            continue
        value = int(text)
        if low <= value <= high:
            found.append(_Annotation(value, item.x, item.y, _ref(item, text)))
    return found


def _nearest_cluster(annotation: _Annotation, clusters: list[list[_Marker]]) -> int | None:
    if len(clusters) == 1:
        return 0
    if annotation.x is None or annotation.y is None:
        return None
    best_idx: int | None = None
    best_dist = math.inf
    for idx, cluster in enumerate(clusters):
        for marker in cluster:
            if marker.x is None or marker.y is None:
                continue
            dist = math.hypot(marker.x - annotation.x, marker.y - annotation.y)
            if dist < best_dist:
                best_idx, best_dist = idx, dist
    return best_idx


def _unique(values: list[str]) -> list[str]:
    return list(dict.fromkeys(values))


def _storeys_from_markers(
    markers: list[_Marker], annotations: list[_Annotation], sheet_id: Any
) -> list[DetectedStorey]:
    clusters = _cluster(markers)
    heights: dict[int, list[int]] = {}
    height_refs: dict[int, list[str]] = {}
    for annotation in annotations:
        idx = _nearest_cluster(annotation, clusters)
        if idx is not None:
            heights.setdefault(idx, []).append(annotation.height_mm)
            height_refs.setdefault(idx, []).append(annotation.ref)

    levels = [round(statistics.median(m.value for m in cluster), 3) for cluster in clusters]
    names = _assign_names(levels)
    storeys: list[DetectedStorey] = []
    for ordinal, (cluster, level, name) in enumerate(zip(clusters, levels, names)):
        height_m = (
            round(statistics.median(heights[ordinal]) / 1000.0, 3) if ordinal in heights else None
        )
        confidence = 0.8
        if any(m.explicit for m in cluster):
            confidence += 0.05
        if height_m is not None:
            confidence += 0.05
        refs = _unique([m.ref for m in cluster] + height_refs.get(ordinal, []))
        storeys.append(
            DetectedStorey(
                storey_id=_storey_id(sheet_id, ordinal, level),
                name=name,
                level_m=level,
                height_m=height_m,
                ordinal=ordinal,
                source="level_marker",
                confidence=round(min(confidence, 0.95), 2),
                source_refs=refs,
            )
        )
    return storeys


# --------------------------------------------------------------------------- #
# Layer-name and title signals
# --------------------------------------------------------------------------- #

def _token_ordinal(token: str) -> int | str | None:
    """Floor number for a name token, ``"ROOF"`` for roofs, else None."""
    if token in _SHORT_ORDINALS:
        return _SHORT_ORDINALS[token]
    for pattern, sign in ((_LEVEL_TOKEN_RE, 1), (_BASEMENT_TOKEN_RE, -1)):
        match = pattern.match(token)
        if match:
            return sign * int(match.group(1))
    match = _ORDINAL_TOKEN_RE.match(token)
    if match:
        return int(match.group(1))
    for word, ordinal in _WORD_ORDINALS.items():
        if token.startswith(word) and token[len(word):] in _WORD_SUFFIXES:
            return ordinal
    if token.startswith(_ROOF) and token[len(_ROOF):] in _WORD_SUFFIXES | {"ING", "S"}:
        return _ROOF
    return None


def _name_ordinal(name: str) -> int | str | None:
    for token in _TOKEN_SPLIT_RE.split(name.upper()):
        if token:
            ordinal = _token_ordinal(token)
            if ordinal is not None:
                return ordinal
    return None


def _storeys_from_signals(
    signals: dict[int | str, list[str]],
    annotations: list[_Annotation],
    sheet_id: Any,
    source: str,
    confidence: float,
) -> list[DetectedStorey]:
    height_m = (
        round(statistics.median(a.height_mm for a in annotations) / 1000.0, 3)
        if annotations else None
    )
    spacing = height_m or _DEFAULT_STOREY_HEIGHT_M
    floor_numbers = [k for k in signals if isinstance(k, int)]
    roof_ordinal = (max(floor_numbers) + 1) if floor_numbers else 1

    entries: list[tuple[int, str | None, list[str]]] = []
    for key, refs in signals.items():
        if key == _ROOF:
            entries.append((roof_ordinal, "Roof", refs))
        else:
            entries.append((int(key), None, refs))
    entries.sort(key=lambda e: e[0])

    levels = [round(ordinal * spacing, 3) for ordinal, _n, _r in entries]
    overrides = {i: name for i, (_o, name, _r) in enumerate(entries) if name}
    names = _assign_names(levels, overrides)
    score = round(min(confidence + (0.05 if height_m else 0.0), 0.95), 2)
    return [
        DetectedStorey(
            storey_id=_storey_id(sheet_id, ordinal, level),
            name=name,
            level_m=level,
            height_m=height_m,
            ordinal=ordinal,
            source=source,
            confidence=score,
            source_refs=_unique(refs),
        )
        for (ordinal, _n, refs), level, name in zip(entries, levels, names)
    ]


def _layer_signals(raw_sheet: Any) -> dict[int | str, list[str]]:
    signals: dict[int | str, list[str]] = {}
    for layer in extract_layer_names(raw_sheet):
        ordinal = _name_ordinal(layer)
        if ordinal is not None:
            signals.setdefault(ordinal, []).append(f"layer:{layer}")
    return signals


def _title_signals(sheet_id: Any) -> dict[int | str, list[str]]:
    title = getattr(sheet_id, "drawing_title", None)
    if not title:
        return {}
    ordinal = _name_ordinal(str(title))
    if ordinal is None:
        return {}
    return {ordinal: [f"title:{title}"]}


# --------------------------------------------------------------------------- #
# Entry point
# --------------------------------------------------------------------------- #

def _default_storey(sheet_id: Any) -> list[DetectedStorey]:
    return [
        DetectedStorey(
            storey_id=_storey_id(sheet_id, 0, 0.0),
            name="Ground Floor",
            level_m=0.0,
            height_m=None,
            ordinal=0,
            source="inferred",
            confidence=0.25,
            source_refs=[],
        )
    ]


def _detect(raw_sheet: Any, sheet_id: Any) -> list[DetectedStorey]:
    items = extract_text_items(raw_sheet)
    annotations = _find_annotations(items)

    markers = _find_markers(items)
    if markers:
        return _storeys_from_markers(markers, annotations, sheet_id)

    signals = _layer_signals(raw_sheet)
    if signals:
        return _storeys_from_signals(signals, annotations, sheet_id, "layer_name", 0.5)

    signals = _title_signals(sheet_id)
    if signals:
        return _storeys_from_signals(signals, [], sheet_id, "inferred", 0.3)

    return _default_storey(sheet_id)


def detect_storeys(raw_sheet: RawSheet, sheet_id: SheetIdentification) -> list[DetectedStorey]:
    """Detect storeys on a sheet, sorted by ``level_m`` ascending. Never raises."""
    try:
        storeys = _detect(raw_sheet, sheet_id)
        storeys.sort(key=lambda s: (s.level_m, s.ordinal))
        return storeys
    except Exception:  # noqa: BLE001 - contract: never raise
        logger.warning("storey detection failed", exc_info=True)
        try:
            return _default_storey(sheet_id)
        except Exception:  # noqa: BLE001
            return [
                DetectedStorey(
                    storey_id=str(uuid.uuid4()), name="Ground Floor", level_m=0.0,
                    height_m=None, ordinal=0, source="inferred", confidence=0.25,
                    source_refs=[],
                )
            ]
