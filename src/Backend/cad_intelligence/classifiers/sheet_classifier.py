"""Rule-based sheet (discipline) classifier for parsed CAD drawings.

Evidence sources, combined as additive scores per discipline:

1. Title block text scan (strongest) plus the sheet name and, with low weight,
   free text on the sheet.
2. Layer-name frequency analysis (entity-count weighted; AIA-style prefixes
   such as ``A-``/``S-``/``E-`` are understood).
3. Entity-type ratios (hatch-heavy, dimension-heavy, block-heavy). Ratios are
   supporting evidence only and can never classify a sheet on their own.
4. Fallback: ``UNKNOWN`` with confidence ``0.0``.

``ParsedDrawing`` is read through a duck-typed adapter (:func:`build_view`) so
this module only depends on attribute names, not on the contracts import. If
the real contract uses different attribute names, extend the ``_*_ATTRS``
tuples below; nothing else needs to change.
"""

from __future__ import annotations

import os
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from enum import Enum, StrEnum
from typing import Any, Final, NamedTuple

from pydantic import BaseModel, ConfigDict, Field

__all__ = [
    "DrawingView",
    "SheetClassification",
    "SheetType",
    "TextItem",
    "build_view",
    "classify_sheet",
    "clean_text",
    "normalize_text",
]


# --------------------------------------------------------------------------- #
# Output models
# --------------------------------------------------------------------------- #
class SheetType(StrEnum):
    ARCHITECTURAL = "ARCHITECTURAL"
    STRUCTURAL = "STRUCTURAL"
    ELECTRICAL = "ELECTRICAL"
    PLUMBING = "PLUMBING"
    MECHANICAL = "MECHANICAL"
    FIRE = "FIRE"
    CIVIL = "CIVIL"
    SURVEY = "SURVEY"
    DETAIL = "DETAIL"
    UNKNOWN = "UNKNOWN"


class SheetClassification(BaseModel):
    model_config = ConfigDict(frozen=True)

    sheet_type: SheetType
    confidence: float = Field(ge=0.0, le=1.0)
    evidence: list[str] = Field(default_factory=list)


# --------------------------------------------------------------------------- #
# Duck-typed adapter over ParsedDrawing
# --------------------------------------------------------------------------- #
_NAME_ATTRS: Final = ("sheet_name", "name", "title", "filename", "file_name", "source_path", "path")
_TITLE_BLOCK_ATTRS: Final = ("title_block", "titleblock", "title_block_text", "title_info")
_TYPE_ATTRS: Final = ("entity_type", "type", "kind", "dxftype", "dxf_type")
_LAYER_ATTRS: Final = ("layer", "layer_name")
_TEXT_ATTRS: Final = ("text", "content", "value", "string", "plain_text")
_LAYER_COLLECTION_ATTRS: Final = ("layers", "layer_names", "layer_table")
_COUNT_DICT_ATTRS: Final = ("entity_type_counts", "entity_counts", "type_counts")

# (attribute on ParsedDrawing, implied entity type when the item has none)
_ENTITY_SOURCES: Final[tuple[tuple[str, str | None], ...]] = (
    ("entities", None),
    ("lines", "LINE"),
    ("polylines", "LWPOLYLINE"),
    ("arcs", "ARC"),
    ("circles", "CIRCLE"),
    ("hatches", "HATCH"),
    ("hatch", "HATCH"),
    ("inserts", "INSERT"),
    ("block_references", "INSERT"),
    ("dimensions", "DIMENSION"),
    ("texts", "TEXT"),
    ("text_entities", "TEXT"),
    ("mtexts", "MTEXT"),
    ("annotations", "TEXT"),
)

TEXT_TYPES: Final = frozenset({"TEXT", "MTEXT", "ATTRIB", "ATTDEF"})
_TITLE_LAYER_TOKENS: Final = frozenset({"TITLE", "TITLEBLOCK", "TBLK", "TTLB"})

_MTEXT_TOGGLES = re.compile(r"\\[LlOoKk]")
_MTEXT_CODES = re.compile(r"\\[A-Za-z][^;\\]*;")


class TextItem(NamedTuple):
    text: str
    layer: str


@dataclass(frozen=True, slots=True)
class DrawingView:
    """Plain, discipline-agnostic digest of one ParsedDrawing."""

    sheet_name: str
    title_block_text: tuple[str, ...]
    text_items: tuple[TextItem, ...]
    layer_weights: dict[str, int]
    entity_type_counts: dict[str, int]

    @property
    def texts(self) -> tuple[str, ...]:
        return tuple(item.text for item in self.text_items)

    @property
    def total_entities(self) -> int:
        return sum(self.entity_type_counts.values())


def clean_text(raw: str) -> str:
    """Strip MTEXT formatting codes and collapse whitespace."""
    s = raw.replace("\\P", " ").replace("\\~", " ")
    s = _MTEXT_TOGGLES.sub("", s)
    s = _MTEXT_CODES.sub("", s)
    s = s.replace("{", "").replace("}", "")
    return " ".join(s.split())


def normalize_text(raw: str) -> str:
    """Lower-case, MTEXT-clean text with underscores treated as spaces."""
    return clean_text(raw).lower().replace("_", " ")


def _get(obj: Any, names: Iterable[str]) -> Any:
    if obj is None:
        return None
    for name in names:
        value = obj.get(name) if isinstance(obj, Mapping) else getattr(obj, name, None)
        if value is not None:
            return value
    return None


def _as_list(value: Any) -> list[Any]:
    if value is None or isinstance(value, (str, bytes)):
        return []
    if isinstance(value, Mapping):
        return list(value.values())
    if isinstance(value, Iterable):
        return list(value)
    return []


def _norm_type(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        value = value.value if isinstance(value.value, str) else value.name
    return str(value).rsplit(".", 1)[-1].strip().upper()


def _as_str(value: Any) -> str:
    if isinstance(value, (str, os.PathLike)):
        return str(value).strip()
    return ""


def _gather_strings(value: Any, out: list[str], depth: int = 0) -> None:
    if value is None or depth > 4 or isinstance(value, (bool, int, float, bytes)):
        return
    if isinstance(value, str):
        cleaned = clean_text(value)
        if cleaned:
            out.append(cleaned)
    elif isinstance(value, Mapping):
        for item in value.values():
            _gather_strings(item, out, depth + 1)
    elif isinstance(value, (list, tuple, set, frozenset)):
        for item in value:
            _gather_strings(item, out, depth + 1)
    elif hasattr(value, "model_dump"):
        _gather_strings(value.model_dump(), out, depth + 1)
    elif hasattr(value, "__dict__"):
        _gather_strings(vars(value), out, depth + 1)


def _layer_tokens(name: str) -> list[str]:
    return [t for t in re.split(r"[^A-Z0-9]+", name.upper()) if t]


def _declared_layers(drawing: Any) -> dict[str, int]:
    raw = _get(drawing, _LAYER_COLLECTION_ATTRS)
    out: dict[str, int] = {}
    if raw is None:
        return out
    pairs: list[tuple[Any, Any]]
    if isinstance(raw, Mapping):
        pairs = list(raw.items())
    else:
        pairs = [(item, item) for item in _as_list(raw)]
    for key, val in pairs:
        name = key if isinstance(key, str) else _as_str(_get(val, _NAME_ATTRS))
        if not name:
            continue
        count: Any = val if isinstance(val, int) and not isinstance(val, bool) else None
        if count is None:
            count = _get(val, ("entity_count", "count", "n_entities"))
        out[name] = count if isinstance(count, int) and count > 0 else 1
    return out


def build_view(drawing: Any) -> DrawingView:
    """Digest a ParsedDrawing-like object into a :class:`DrawingView`."""
    sheet_name = ""
    for attr in _NAME_ATTRS:
        sheet_name = _as_str(_get(drawing, (attr,)))
        if sheet_name:
            break

    layer_weights: Counter[str] = Counter()
    type_counts: Counter[str] = Counter()
    text_items: list[TextItem] = []
    title_texts: list[str] = []

    for attr, implied in _ENTITY_SOURCES:
        for item in _as_list(_get(drawing, (attr,))):
            if isinstance(item, str):
                etype, layer, raw_text = implied or "", "", item
            else:
                etype = _norm_type(_get(item, _TYPE_ATTRS)) or (implied or "")
                layer = _as_str(_get(item, _LAYER_ATTRS))
                raw_text = _get(item, _TEXT_ATTRS)
            if etype:
                type_counts[etype] += 1
            if layer:
                layer_weights[layer] += 1
            if isinstance(raw_text, str) and (etype in TEXT_TYPES or not etype):
                cleaned = clean_text(raw_text)
                if cleaned:
                    text_items.append(TextItem(cleaned, layer))
                    if _TITLE_LAYER_TOKENS & set(_layer_tokens(layer)):
                        title_texts.append(cleaned)

    if not type_counts:
        counts = _get(drawing, _COUNT_DICT_ATTRS)
        if isinstance(counts, Mapping):
            for key, val in counts.items():
                if isinstance(val, int) and not isinstance(val, bool) and val > 0:
                    type_counts[_norm_type(key)] += val
    if not layer_weights:
        layer_weights.update(_declared_layers(drawing))

    for attr in _TITLE_BLOCK_ATTRS:
        _gather_strings(_get(drawing, (attr,)), title_texts)

    return DrawingView(
        sheet_name=sheet_name,
        title_block_text=tuple(title_texts),
        text_items=tuple(text_items),
        layer_weights=dict(layer_weights),
        entity_type_counts=dict(type_counts),
    )


# --------------------------------------------------------------------------- #
# Keyword tables
# --------------------------------------------------------------------------- #
_DISCIPLINES: Final[tuple[SheetType, ...]] = (
    SheetType.ARCHITECTURAL,
    SheetType.STRUCTURAL,
    SheetType.ELECTRICAL,
    SheetType.PLUMBING,
    SheetType.MECHANICAL,
    SheetType.FIRE,
    SheetType.CIVIL,
    SheetType.SURVEY,
    SheetType.DETAIL,
)

# Tie-break priority (lower wins when scores are exactly equal).
_PRIORITY: Final[dict[SheetType, int]] = {
    SheetType.DETAIL: 0,
    SheetType.STRUCTURAL: 1,
    SheetType.ARCHITECTURAL: 2,
    SheetType.ELECTRICAL: 3,
    SheetType.PLUMBING: 4,
    SheetType.MECHANICAL: 5,
    SheetType.FIRE: 6,
    SheetType.CIVIL: 7,
    SheetType.SURVEY: 8,
}

_TITLE_KEYWORDS: Final[dict[SheetType, tuple[str, ...]]] = {
    SheetType.ARCHITECTURAL: (
        "architectural", "architecture", "floor plan", "ceiling plan",
        "reflected ceiling", "door schedule", "window schedule",
        "room schedule", "finishes schedule", "finishes plan", "floor finishes",
    ),
    SheetType.STRUCTURAL: (
        "structural", "foundation", "footing", "reinforcement", "rebar",
        "beam layout", "beams", "column schedule", "column layout", "slab",
        "framing plan", "bar bending", "bending schedule", "roof truss",
    ),
    SheetType.ELECTRICAL: (
        "electrical", "lighting", "small power", "power layout",
        "distribution board", "db schedule", "conduit", "cable tray",
        "socket outlet", "lighting layout",
    ),
    SheetType.PLUMBING: (
        "plumbing", "sanitary", "water supply", "soil and waste", "sewer",
        "sewerage", "drainage layout", "internal drainage", "hot and cold water",
    ),
    SheetType.MECHANICAL: (
        "mechanical", "hvac", "ventilation", "air conditioning", "ductwork",
        "chilled water", "air handling", "extract fan",
    ),
    SheetType.FIRE: (
        "fire protection", "fire fighting", "firefighting", "fire alarm",
        "fire detection", "sprinkler", "hydrant", "hose reel", "fire escape",
        "fire safety",
    ),
    SheetType.CIVIL: (
        "civil", "road", "roadworks", "earthworks", "culvert", "grading plan",
        "pavement", "kerb", "storm water", "stormwater", "site drainage",
        "access road",
    ),
    SheetType.SURVEY: (
        "survey", "topographic", "topographical", "beacon", "cadastral",
        "spot height", "contour", "traverse", "benchmark", "land parcel",
        "boundary survey",
    ),
    SheetType.DETAIL: (
        "detail", "typical detail", "section detail", "construction detail",
    ),
}


def _compile_phrase(phrase: str) -> re.Pattern[str]:
    body = r"[\s\-]+".join(re.escape(tok) for tok in phrase.split())
    return re.compile(rf"\b{body}s?\b", re.IGNORECASE)


_TITLE_PATTERNS: Final[dict[SheetType, tuple[tuple[str, re.Pattern[str]], ...]]] = {
    disc: tuple((p, _compile_phrase(p)) for p in phrases)
    for disc, phrases in _TITLE_KEYWORDS.items()
}

_LAYER_TOKENS: Final[dict[SheetType, frozenset[str]]] = {
    SheetType.ARCHITECTURAL: frozenset({
        "WALL", "WALLS", "ROOM", "ROOMS", "DOOR", "DOORS", "WINDOW", "WINDOWS",
        "STAIR", "STAIRS", "FURN", "FURNITURE", "CEILING", "FLOORING", "FINISH",
        "FINISHES", "BALCONY", "PARTITION", "GLAZING", "ARCH",
    }),
    SheetType.STRUCTURAL: frozenset({
        "BEAM", "BEAMS", "COLUMN", "COLUMNS", "SLAB", "FOOTING", "FOUNDATION",
        "REBAR", "REINF", "REINFORCEMENT", "BRACE", "TRUSS", "PILE", "LINTEL",
        "STRUCT", "STRUCTURAL", "STRUT", "JOIST",
    }),
    SheetType.ELECTRICAL: frozenset({
        "ELEC", "ELECTRICAL", "LIGHT", "LIGHTS", "LIGHTING", "POWER", "SOCKET",
        "CONDUIT", "CABLE", "TRAY", "SWITCH", "EARTHING",
    }),
    SheetType.PLUMBING: frozenset({
        "PLUMB", "PLUMBING", "PIPE", "PIPES", "SANITARY", "SEWER", "DRAIN",
        "WASTE", "SOIL",
    }),
    SheetType.MECHANICAL: frozenset({
        "MECH", "MECHANICAL", "HVAC", "DUCT", "DUCTS", "DUCTWORK", "AHU",
        "CHILLER", "VENTILATION", "VENT", "FCU", "DIFFUSER", "EXHAUST",
    }),
    SheetType.FIRE: frozenset({
        "FIRE", "SPRINKLER", "SPRINKLERS", "HYDRANT", "HOSEREEL", "ALARM",
        "SMOKE", "EXTINGUISHER",
    }),
    SheetType.CIVIL: frozenset({
        "CIVIL", "ROAD", "ROADS", "KERB", "CURB", "CULVERT", "PAVEMENT",
        "EARTHWORK", "EARTHWORKS", "GRADING", "MANHOLE", "STORMWATER", "STORM",
        "CARRIAGEWAY",
    }),
    SheetType.SURVEY: frozenset({
        "SURVEY", "CONTOUR", "CONTOURS", "TOPO", "BEACON", "BENCHMARK", "SPOT",
        "SPOTHEIGHT", "BOUNDARY", "CADASTRAL", "TRAVERSE", "PARCEL",
    }),
    SheetType.DETAIL: frozenset({"DETAIL", "DETAILS", "DTL", "TYPICAL"}),
}

_TOKEN_LOOKUP: Final[dict[str, tuple[SheetType, ...]]] = {}
for _disc, _tokens in _LAYER_TOKENS.items():
    for _tok in _tokens:
        _TOKEN_LOOKUP[_tok] = (*_TOKEN_LOOKUP.get(_tok, ()), _disc)

# AIA/NCS-style discipline prefix: "A-WALL", "S-BEAM", "FP-HYDR" ...
_LAYER_PREFIX: Final[dict[str, SheetType]] = {
    "A": SheetType.ARCHITECTURAL,
    "S": SheetType.STRUCTURAL,
    "E": SheetType.ELECTRICAL,
    "P": SheetType.PLUMBING,
    "M": SheetType.MECHANICAL,
    "FP": SheetType.FIRE,
    "F": SheetType.FIRE,
    "C": SheetType.CIVIL,
    "V": SheetType.SURVEY,
}

_GENERIC_LAYERS: Final = frozenset({"0", "DEFPOINTS"})
_GENERIC_LAYER_TOKENS: Final = frozenset(
    {"TITLE", "TITLEBLOCK", "TBLK", "TTLB", "BORDER", "VPORT", "VIEWPORT", "VIEWPORTS", "XREF"}
)

# --------------------------------------------------------------------------- #
# Scoring constants
# --------------------------------------------------------------------------- #
_TITLE_BLOCK_HIT: Final = 2.0
_TITLE_BLOCK_CAP: Final = 8.0
_SHEET_NAME_HIT: Final = 1.5
_SHEET_NAME_CAP: Final = 3.0
_FREE_TEXT_HIT: Final = 0.5
_FREE_TEXT_CAP: Final = 2.0
_MAX_FREE_TEXT_CHARS: Final = 200_000

_LAYER_TOKEN_WEIGHT: Final = 0.75
_LAYER_PREFIX_WEIGHT: Final = 1.0
_LAYER_MATCH_CAP: Final = 1.5
_LAYER_SCALE: Final = 6.0

_MIN_ENTITIES_FOR_RATIOS: Final = 20
_HATCH_HEAVY: Final = 0.15
_HATCH_MODERATE: Final = 0.05
_DIM_HEAVY: Final = 0.10
_INSERT_HEAVY: Final = 0.20

_MIN_SCORE: Final = 1.5


# --------------------------------------------------------------------------- #
# Scoring
# --------------------------------------------------------------------------- #
def _phrase_hits(text: str) -> dict[SheetType, list[str]]:
    hits: dict[SheetType, list[str]] = {}
    if not text:
        return hits
    for disc, patterns in _TITLE_PATTERNS.items():
        found = [phrase for phrase, pat in patterns if pat.search(text)]
        if found:
            hits[disc] = found
    return hits


def _add_text_evidence(
    scores: dict[SheetType, float],
    evidence: dict[SheetType, list[str]],
    text: str,
    *,
    source: str,
    hit: float,
    cap: float,
) -> None:
    for disc, phrases in _phrase_hits(text).items():
        points = min(cap, hit * len(phrases))
        scores[disc] += points
        quoted = ", ".join(f"'{p}'" for p in phrases)
        evidence[disc].append(f"{source}: matched {quoted} (+{points:.1f})")


def _add_layer_evidence(
    scores: dict[SheetType, float],
    evidence: dict[SheetType, list[str]],
    layer_weights: Mapping[str, int],
) -> None:
    accum: dict[SheetType, float] = defaultdict(float)
    examples: dict[SheetType, list[tuple[int, str]]] = defaultdict(list)
    total_weight = 0
    for layer, weight in layer_weights.items():
        if weight <= 0:
            continue
        tokens = _layer_tokens(layer)
        if layer.strip().upper() in _GENERIC_LAYERS or _GENERIC_LAYER_TOKENS & set(tokens):
            continue
        total_weight += weight
        per_disc: dict[SheetType, float] = defaultdict(float)
        for tok in set(tokens):
            for disc in _TOKEN_LOOKUP.get(tok, ()):
                per_disc[disc] += _LAYER_TOKEN_WEIGHT
        if len(tokens) >= 2 and tokens[0] in _LAYER_PREFIX:
            per_disc[_LAYER_PREFIX[tokens[0]]] += _LAYER_PREFIX_WEIGHT
        for disc, match in per_disc.items():
            accum[disc] += weight * min(match, _LAYER_MATCH_CAP)
            examples[disc].append((weight, layer))
    if total_weight == 0:
        return
    denominator = total_weight * _LAYER_MATCH_CAP
    for disc, value in accum.items():
        share = value / denominator
        points = share * _LAYER_SCALE
        scores[disc] += points
        top = [name for _, name in sorted(examples[disc], key=lambda t: (-t[0], t[1]))[:3]]
        evidence[disc].append(
            f"layers: {len(examples[disc])} layer(s) indicate {disc.value} "
            f"(e.g. {', '.join(top)}); weighted match {share:.0%} (+{points:.1f})"
        )


def _add_ratio_evidence(
    scores: dict[SheetType, float],
    evidence: dict[SheetType, list[str]],
    counts: Mapping[str, int],
) -> None:
    total = sum(counts.values())
    if total < _MIN_ENTITIES_FOR_RATIOS:
        return
    hatch = counts.get("HATCH", 0) / total
    dims = (counts.get("DIMENSION", 0) + counts.get("DIM", 0)) / total
    inserts = counts.get("INSERT", 0) / total

    if hatch >= _HATCH_MODERATE:
        heavy = hatch >= _HATCH_HEAVY
        points = 1.0 if heavy else 0.5
        label = "hatch-heavy" if heavy else "hatch-moderate"
        for disc in (SheetType.ARCHITECTURAL, SheetType.STRUCTURAL):
            scores[disc] += points
            evidence[disc].append(f"entity ratio: {label} sheet, hatches {hatch:.0%} (+{points:.1f})")
    if dims >= _DIM_HEAVY:
        for disc in (SheetType.STRUCTURAL, SheetType.DETAIL):
            scores[disc] += 0.5
            evidence[disc].append(f"entity ratio: dimension-heavy sheet, dimensions {dims:.0%} (+0.5)")
    if inserts >= _INSERT_HEAVY:
        for disc in (SheetType.ELECTRICAL, SheetType.PLUMBING, SheetType.FIRE):
            scores[disc] += 0.5
            evidence[disc].append(f"entity ratio: symbol/block-heavy sheet, inserts {inserts:.0%} (+0.5)")


def _confidence(top: float, second: float) -> float:
    saturation = top / (top + 5.0)
    margin = (top - second) / top if top > 0 else 0.0
    return round(min(1.0, max(0.0, 0.6 * saturation + 0.4 * margin)), 4)


def classify_sheet(drawing: Any) -> SheetClassification:
    """Classify one parsed drawing sheet by discipline (rule-based)."""
    view = build_view(drawing)
    scores: dict[SheetType, float] = defaultdict(float)
    evidence: dict[SheetType, list[str]] = defaultdict(list)

    _add_text_evidence(
        scores, evidence, normalize_text(" \n ".join(view.title_block_text)),
        source="title block", hit=_TITLE_BLOCK_HIT, cap=_TITLE_BLOCK_CAP,
    )
    _add_text_evidence(
        scores, evidence, normalize_text(view.sheet_name),
        source="sheet name", hit=_SHEET_NAME_HIT, cap=_SHEET_NAME_CAP,
    )
    free_text = " \n ".join(t for t in view.texts if t not in view.title_block_text)
    _add_text_evidence(
        scores, evidence, normalize_text(free_text[:_MAX_FREE_TEXT_CHARS]),
        source="sheet text", hit=_FREE_TEXT_HIT, cap=_FREE_TEXT_CAP,
    )
    _add_layer_evidence(scores, evidence, view.layer_weights)
    _add_ratio_evidence(scores, evidence, view.entity_type_counts)

    ranked = sorted(
        ((disc, round(scores.get(disc, 0.0), 6)) for disc in _DISCIPLINES),
        key=lambda kv: (-kv[1], _PRIORITY[kv[0]]),
    )
    (best, top), (runner, second) = ranked[0], ranked[1]

    if top < _MIN_SCORE:
        if top <= 0.0:
            reason = "no title block, layer or entity evidence matched any discipline"
        else:
            reason = (
                f"insufficient evidence: best candidate {best.value} scored "
                f"{top:.1f} (< {_MIN_SCORE})"
            )
        return SheetClassification(sheet_type=SheetType.UNKNOWN, confidence=0.0, evidence=[reason])

    lines = list(evidence[best])
    if second >= 0.5 * top:
        lines.append(f"competing: {runner.value} scored {second:.1f} vs {top:.1f}")
    return SheetClassification(
        sheet_type=best, confidence=_confidence(top, second), evidence=lines
    )
