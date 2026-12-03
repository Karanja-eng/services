"""Title-block and discipline identification for a single drawing sheet.

``identify_sheet`` reads the TEXT/MTEXT entities of a ``RawSheet`` and extracts
drawing number, title, scale, revision, date, project name and discipline.

Strategy (priority order):
    1. Title block: text located in the bottom-right 25% x 25% of the sheet's
       bounding box.
    2. Layer-name discipline inference (when the title block gives no discipline).
    3. Confidence scoring from the signals that were found.

The function never raises. Anything unexpected yields a low-confidence result
with the reason recorded in ``evidence``.

The module reads ``RawSheet`` / ``RawEntity`` objects by duck typing (attribute
or mapping access, several common field names) so it does not depend on the
exact shape of contracts.py at import time.
"""
from __future__ import annotations

import logging
import math
import re
from dataclasses import dataclass
from enum import Enum
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from contracts import RawSheet

__all__ = [
    "DrawingDiscipline",
    "SheetIdentification",
    "TextItem",
    "identify_sheet",
    "extract_text_items",
    "extract_layer_counts",
    "extract_layer_names",
    "compute_sheet_bbox",
    "mm_per_unit",
    "clean_text",
]

logger = logging.getLogger(__name__)


class DrawingDiscipline(str, Enum):
    STRUCTURAL = "structural"
    ARCHITECTURAL = "architectural"
    MECHANICAL = "mechanical"
    ELECTRICAL = "electrical"
    PLUMBING = "plumbing"
    CIVIL = "civil"
    SURVEY = "survey"
    UNKNOWN = "unknown"


@dataclass
class SheetIdentification:
    sheet_id: str
    source_doc_id: str
    drawing_number: str | None
    drawing_title: str | None
    discipline: DrawingDiscipline
    scale_denominator: int | None  # 50 for 1:50, 100 for 1:100
    revision: str | None
    project_name: str | None
    date_str: str | None
    title_block_found: bool
    confidence: float
    evidence: list[str]
    boundary_mm: tuple | None  # sheet extents (xmin, ymin, xmax, ymax) in mm


@dataclass(frozen=True)
class TextItem:
    """A cleaned TEXT/MTEXT entity with its insertion point."""

    text: str
    x: float | None
    y: float | None
    layer: str
    ref: str


# --------------------------------------------------------------------------- #
# Patterns
# --------------------------------------------------------------------------- #

_DRAWING_NO_RE = re.compile(r"(?<![A-Z0-9])[A-Z]{2,4}-\d{3,4}-([A-Z])-\d{2,4}(?![A-Z0-9])")
_SCALE_RE = re.compile(r"(?<![\d.])1\s*([:/])\s*(\d{1,5})(?!\d)")
_SCALE_ONLY_RE = re.compile(r"^\s*(?:SCALE\s*[:=]?\s*)?1\s*[:/]\s*\d{1,5}\s*$", re.IGNORECASE)
_REVISION_RE = re.compile(r"\b(?:Rev(?:ision)?|REV(?:ISION)?)(\.?[ \t:]*)([A-Z0-9]{1,3})\b")
_DATE_RE = re.compile(
    r"(?<!\d)(?:\d{2}[/\-.]\d{2}[/\-.]\d{2,4}|\d{4}-\d{2}-\d{2})(?!\d)"
)
_PROJECT_RE = re.compile(
    r"^\s*PROJECT(?:\s*(?:NAME|TITLE))?\s*[:\-]\s*(.+?)\s*$", re.IGNORECASE
)
_TITLE_LABEL_RE = re.compile(r"^\s*(?:DRAWING\s+)?TITLE\s*[:\-]\s*", re.IGNORECASE)
_NON_TITLE_LABEL_RE = re.compile(
    r"^\s*(?:DRAWING\s*NO|DWG\.?\s*NO|PROJECT|SCALE|DATE|REV(?:ISION)?|DRAWN|CHECKED|SHEET)\b",
    re.IGNORECASE,
)
_DRAWING_WORDS_RE = re.compile(
    r"\b(?:PLANS?|LAYOUTS?|SECTIONS?|ELEVATIONS?|DETAILS?|SCHEDULES?|FOUNDATIONS?|"
    r"FRAMING|REINFORCEMENT|ROOF)\b"
)
_COMPANY_WORDS_RE = re.compile(
    r"\b(?:ENGINEERS?|CONSULTANTS?|CONSULTING|LTD|LIMITED|LLC|INC|ASSOCIATES|"
    r"PARTNERS|PARTNERSHIP|SURVEYORS?|ARCHITECTS?)\b|& CO\b"
)

_DISCIPLINE_KEYWORDS: tuple[tuple[DrawingDiscipline, re.Pattern[str]], ...] = (
    (DrawingDiscipline.STRUCTURAL, re.compile(r"\bSTRUCTURAL\b")),
    (DrawingDiscipline.ARCHITECTURAL, re.compile(r"\bARCHITECTURAL\b")),
    (DrawingDiscipline.MECHANICAL, re.compile(r"\bMECHANICAL\b")),
    (DrawingDiscipline.ELECTRICAL, re.compile(r"\bELECTRICAL\b")),
    (DrawingDiscipline.PLUMBING, re.compile(r"\bPLUMBING\b")),
    (DrawingDiscipline.CIVIL, re.compile(r"\bCIVIL\b")),
    (DrawingDiscipline.SURVEY, re.compile(r"\bSURVEY\b")),
)

_DRAWING_NUMBER_LETTERS: dict[str, DrawingDiscipline] = {
    "S": DrawingDiscipline.STRUCTURAL,
    "A": DrawingDiscipline.ARCHITECTURAL,
    "M": DrawingDiscipline.MECHANICAL,
    "E": DrawingDiscipline.ELECTRICAL,
    "P": DrawingDiscipline.PLUMBING,
    "C": DrawingDiscipline.CIVIL,
}

# Ordered by tie-break priority.
_LAYER_PATTERNS: tuple[tuple[DrawingDiscipline, tuple[str, ...]], ...] = (
    (DrawingDiscipline.STRUCTURAL, ("STRUCT", "STR-", "S-COL", "S-BM", "S-WALL", "S-SLAB")),
    (DrawingDiscipline.ARCHITECTURAL, ("ARCH", "WALL", "ROOM", "A-WALL", "A-DOOR")),
    (DrawingDiscipline.ELECTRICAL, ("ELEC", "E-LIGHT", "E-POWER", "LIGHTING")),
    (DrawingDiscipline.MECHANICAL, ("MECH", "HVAC", "M-DUCT", "VENTILATION")),
    (DrawingDiscipline.PLUMBING, ("PLUMB", "DRAIN", "SOIL", "WASTE", "P-PIPE")),
    (DrawingDiscipline.CIVIL, ("CIVIL", "ROAD", "DRAIN", "SURVEY")),
)

_TEXT_ENTITY_TYPES = {"TEXT", "MTEXT", "ATTRIB", "ATTDEF", "ANNOTATION", "LABEL"}
_TEXT_KEYS = ("text", "content", "value", "plain_text", "string", "label")
_POINT_KEYS = (
    "insert", "insertion_point", "position", "location", "origin", "point",
    "anchor", "pos", "xy", "center", "centroid", "start", "end",
)
_TEXT_POSITION_KEYS = (
    "insert", "insertion_point", "position", "location", "origin", "point",
    "anchor", "pos", "xy", "center", "centroid",
)
_POINT_LIST_KEYS = ("vertices", "points", "path", "coords", "coordinates", "polyline")
_SHEET_BBOX_KEYS = ("bbox", "bounds", "extents", "bounding_box", "extent")
_BBOX_NAME_SETS = (
    ("xmin", "ymin", "xmax", "ymax"),
    ("min_x", "min_y", "max_x", "max_y"),
    ("x_min", "y_min", "x_max", "y_max"),
    ("left", "bottom", "right", "top"),
)
_UNIT_TO_MM = {
    "mm": 1.0, "millimeter": 1.0, "millimeters": 1.0, "millimetre": 1.0, "millimetres": 1.0,
    "cm": 10.0, "centimeter": 10.0, "centimeters": 10.0, "centimetre": 10.0, "centimetres": 10.0,
    "m": 1000.0, "meter": 1000.0, "meters": 1000.0, "metre": 1000.0, "metres": 1000.0,
    "in": 25.4, "inch": 25.4, "inches": 25.4,
    "ft": 304.8, "foot": 304.8, "feet": 304.8,
}

_REGION_FRACTION = 0.25
_EPS = 1e-9


# --------------------------------------------------------------------------- #
# Duck-typed accessors (shared with storey_detector)
# --------------------------------------------------------------------------- #

def _get(obj: Any, *names: str) -> Any:
    """First non-None, non-callable value among ``names`` (attribute or mapping)."""
    if obj is None:
        return None
    for name in names:
        if isinstance(obj, dict):
            value = obj.get(name)
        else:
            value = getattr(obj, name, None)
        if value is not None and not callable(value):
            return value
    return None


def _as_str(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        return str(value.value)
    return str(value)


def _to_float(value: Any) -> float | None:
    if value is None or isinstance(value, (str, bytes, bool)):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _xy(value: Any) -> tuple[float, float] | None:
    if value is None or isinstance(value, (str, bytes)):
        return None
    try:
        if isinstance(value, dict):
            x, y = value.get("x"), value.get("y")
        elif hasattr(value, "x") and hasattr(value, "y"):
            x, y = value.x, value.y
        else:
            x, y = value[0], value[1]
    except (TypeError, IndexError, KeyError):
        return None
    fx, fy = _to_float(x), _to_float(y)
    if fx is None or fy is None:
        return None
    return fx, fy


def _bbox_from(value: Any) -> tuple[float, float, float, float] | None:
    if value is None or isinstance(value, (str, bytes)):
        return None
    for names in _BBOX_NAME_SETS:
        parts = [_to_float(_get(value, key)) for key in names]
        if all(p is not None for p in parts):
            x0, y0, x1, y1 = parts  # type: ignore[misc]
            return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)
    low = _xy(_get(value, "min", "lower", "p1"))
    high = _xy(_get(value, "max", "upper", "p2"))
    if low and high:
        return (
            min(low[0], high[0]), min(low[1], high[1]),
            max(low[0], high[0]), max(low[1], high[1]),
        )
    try:
        seq = list(value)
    except TypeError:
        return None
    if len(seq) == 4:
        nums = [_to_float(v) for v in seq]
        if all(n is not None for n in nums):
            x0, y0, x1, y1 = nums  # type: ignore[misc]
            return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)
    if len(seq) == 2:
        a, b = _xy(seq[0]), _xy(seq[1])
        if a and b:
            return min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])
    return None


def _entity_points(entity: Any, depth: int = 0) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []
    for key in _POINT_KEYS:
        point = _xy(_get(entity, key))
        if point:
            points.append(point)
    for key in _POINT_LIST_KEYS:
        seq = _get(entity, key)
        if isinstance(seq, (list, tuple)):
            for item in seq:
                point = _xy(item)
                if point:
                    points.append(point)
    own = _xy(entity)
    if own:
        points.append(own)
    box = _bbox_from(_get(entity, "bbox", "bounds", "extents"))
    if box:
        points.extend([(box[0], box[1]), (box[2], box[3])])
    if depth == 0:
        geometry = _get(entity, "geometry", "geom", "data")
        if geometry is not None and geometry is not entity:
            points.extend(_entity_points(geometry, 1))
    return points


def _iter_entities(raw_sheet: Any) -> list[Any]:
    entities = _get(raw_sheet, "entities", "raw_entities", "items")
    if entities is None:
        return []
    if isinstance(entities, dict):
        entities = entities.values()
    try:
        return list(entities)
    except TypeError:
        return []


def _entity_type(entity: Any) -> str:
    raw = _as_str(_get(entity, "entity_type", "type", "kind", "dxftype", "dxf_type"))
    return raw.split(".")[-1].strip().upper()


def clean_text(raw: Any) -> str:
    """Strip MTEXT formatting codes and normalise AutoCAD %% symbols."""
    text = str(raw)
    text = re.sub(r"\\[Pp]", " ", text)
    text = re.sub(r"\\S([^;^]*)[\^/#]([^;]*);", r"\1/\2", text)
    text = re.sub(r"\\[fFcCtTqQwWhHaAkK][^;]*;", "", text)
    text = re.sub(r"\\[LlOo]", "", text)
    text = text.replace("\\~", " ").replace("\\\\", "\\")
    text = text.replace("{", "").replace("}", "")
    text = re.sub(r"%%[pP]", "\u00b1", text)
    text = re.sub(r"%%[cC]", "\u00d8", text)
    text = re.sub(r"%%[dD]", "\u00b0", text)
    text = re.sub(r"%%[uUoO]", "", text)
    return " ".join(text.replace("\r", " ").replace("\n", " ").split())


def _text_position(entity: Any) -> tuple[float | None, float | None]:
    for key in _TEXT_POSITION_KEYS:
        point = _xy(_get(entity, key))
        if point:
            return point
    geometry = _get(entity, "geometry", "geom", "data")
    if geometry is not None and geometry is not entity:
        for key in _TEXT_POSITION_KEYS:
            point = _xy(_get(geometry, key))
            if point:
                return point
    own = _xy(entity)
    if own:
        return own
    points = _entity_points(entity)
    if points:
        return points[0]
    return None, None


def extract_text_items(raw_sheet: Any) -> list[TextItem]:
    """All non-empty TEXT/MTEXT items of the sheet, cleaned, with positions."""
    items: list[TextItem] = []
    for entity in _iter_entities(raw_sheet):
        try:
            etype = _entity_type(entity)
            raw = _get(entity, *_TEXT_KEYS)
            if raw is None:
                continue
            if isinstance(raw, bool) or not isinstance(raw, (str, int, float)):
                continue
            if etype:
                if etype not in _TEXT_ENTITY_TYPES:
                    continue
            elif not isinstance(raw, str):
                continue
            text = clean_text(raw)
            if not text:
                continue
            x, y = _text_position(entity)
            ref = _as_str(_get(entity, "entity_id", "id", "handle", "uid"))
            layer = _as_str(_get(entity, "layer", "layer_name"))
            items.append(TextItem(text=text, x=x, y=y, layer=layer, ref=ref))
        except Exception:  # noqa: BLE001 - one bad entity must not stop the sheet
            logger.debug("skipping unreadable entity", exc_info=True)
    return items


def extract_layer_counts(raw_sheet: Any) -> dict[str, int]:
    """Entity count per layer name."""
    counts: dict[str, int] = {}
    for entity in _iter_entities(raw_sheet):
        try:
            layer = _as_str(_get(entity, "layer", "layer_name"))
        except Exception:  # noqa: BLE001
            continue
        if layer:
            counts[layer] = counts.get(layer, 0) + 1
    return counts


def extract_layer_names(raw_sheet: Any) -> list[str]:
    """Layer names used by entities plus any declared in a ``layers`` collection."""
    names: dict[str, None] = dict.fromkeys(extract_layer_counts(raw_sheet))
    declared = _get(raw_sheet, "layers", "layer_names")
    if declared is not None:
        try:
            iterable = declared.values() if isinstance(declared, dict) else declared
            for layer in iterable:
                name = layer if isinstance(layer, str) else _as_str(_get(layer, "name", "layer"))
                if name:
                    names.setdefault(name, None)
            if isinstance(declared, dict):
                for key in declared:
                    if isinstance(key, str) and key:
                        names.setdefault(key, None)
        except TypeError:
            pass
    return list(names)


def compute_sheet_bbox(raw_sheet: Any) -> tuple[float, float, float, float] | None:
    """Sheet extents in drawing units: declared bbox, else extents of entity points."""
    for key in _SHEET_BBOX_KEYS:
        box = _bbox_from(_get(raw_sheet, key))
        if box and (box[2] - box[0] > _EPS or box[3] - box[1] > _EPS):
            return box
    xs: list[float] = []
    ys: list[float] = []
    for entity in _iter_entities(raw_sheet):
        try:
            for x, y in _entity_points(entity):
                xs.append(x)
                ys.append(y)
        except Exception:  # noqa: BLE001
            continue
    if not xs:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def mm_per_unit(raw_sheet: Any) -> float:
    """Millimetres per drawing unit; 1.0 when the units are unknown."""
    units = _get(raw_sheet, "units", "drawing_units", "unit")
    if units is None:
        return 1.0
    for key in ("mm_per_unit", "to_mm", "scale_to_mm", "factor_to_mm", "mm_factor"):
        factor = _to_float(_get(units, key))
        if factor and factor > 0:
            return factor
    candidates = [units, _get(units, "unit", "name", "value", "base_unit")]
    for candidate in candidates:
        name = _as_str(candidate).split(".")[-1].strip().lower()
        if name in _UNIT_TO_MM:
            return _UNIT_TO_MM[name]
    return 1.0


# --------------------------------------------------------------------------- #
# Identification
# --------------------------------------------------------------------------- #

def _find_scale(text: str) -> int | None:
    cleaned = _DATE_RE.sub(" ", text)
    for match in _SCALE_RE.finditer(cleaned):
        denominator = int(match.group(2))
        if denominator < 1:
            continue
        if match.group(1) == "/" and denominator < 5:
            continue  # "1/2" is a fraction, not a drawing scale
        return denominator
    return None


def _find_revision(text: str) -> str | None:
    for match in _REVISION_RE.finditer(text):
        code = match.group(2)
        if code.isalpha() and len(code) > 1:
            continue  # "REV BY", "REVIEW" and similar words
        return code
    return None


def _sheet_text_id(raw_sheet: Any, *names: str) -> str:
    value = _get(raw_sheet, *names)
    return str(value) if value is not None else "unknown"


def _in_region(item: TextItem, bbox: tuple[float, float, float, float]) -> bool:
    if item.x is None or item.y is None:
        return False
    xmin, ymin, xmax, ymax = bbox
    width, height = xmax - xmin, ymax - ymin
    x_ok = True if width <= _EPS else item.x >= xmin + (1 - _REGION_FRACTION) * width - _EPS
    y_ok = True if height <= _EPS else item.y <= ymin + _REGION_FRACTION * height + _EPS
    return x_ok and y_ok


def _reading_order(item: TextItem) -> tuple[float, float]:
    return (-(item.y if item.y is not None else 0.0), item.x if item.x is not None else 0.0)


def _score_discipline_keywords(texts: list[str]) -> dict[DrawingDiscipline, float]:
    scores: dict[DrawingDiscipline, float] = {}
    for text in texts:
        upper = text.upper()
        has_drawing_word = bool(_DRAWING_WORDS_RE.search(upper))
        is_company = bool(_COMPANY_WORDS_RE.search(upper))
        for discipline, pattern in _DISCIPLINE_KEYWORDS:
            if not pattern.search(upper):
                continue
            weight = 2.0 if has_drawing_word else (0.0 if is_company else 1.0)
            if weight:
                scores[discipline] = scores.get(discipline, 0.0) + weight
    return scores


def _pick_title(texts: list[str]) -> str | None:
    best: tuple[int, int, str] | None = None
    for text in texts:
        upper = text.upper()
        if _NON_TITLE_LABEL_RE.match(text):
            continue
        score = 0
        if _DRAWING_WORDS_RE.search(upper):
            score += 2
        if any(pattern.search(upper) for _, pattern in _DISCIPLINE_KEYWORDS):
            score += 1
        if _TITLE_LABEL_RE.match(text):
            score += 3
        if score == 0:
            continue
        candidate = (score, len(text), text)
        if best is None or candidate[:2] > best[:2]:
            best = candidate
    if best is None:
        return None
    title = _TITLE_LABEL_RE.sub("", best[2]).strip()
    return title or None


def _infer_discipline_from_layers(
    layer_counts: dict[str, int],
) -> tuple[DrawingDiscipline, dict[DrawingDiscipline, int]]:
    scores: dict[DrawingDiscipline, int] = {}
    for layer, count in layer_counts.items():
        upper = layer.upper()
        for discipline, patterns in _LAYER_PATTERNS:
            if any(pattern in upper for pattern in patterns):
                scores[discipline] = scores.get(discipline, 0) + count
    if not scores:
        return DrawingDiscipline.UNKNOWN, scores
    top = max(scores.values())
    for discipline, _patterns in _LAYER_PATTERNS:  # priority order breaks ties
        if scores.get(discipline) == top:
            return discipline, scores
    return DrawingDiscipline.UNKNOWN, scores


def _identify(raw_sheet: Any) -> SheetIdentification:
    evidence: list[str] = []
    items = extract_text_items(raw_sheet)
    layer_counts = extract_layer_counts(raw_sheet)
    bbox = compute_sheet_bbox(raw_sheet)

    if bbox is None:
        region = list(items)
        evidence.append("no sheet extents available; scanned all text for a title block")
    else:
        region = [item for item in items if _in_region(item, bbox)]
    region.sort(key=_reading_order)
    region_texts = [item.text for item in region]

    drawing_number: str | None = None
    number_letter: str | None = None
    scale: int | None = None
    revision: str | None = None
    date_str: str | None = None
    project_name: str | None = None

    for text in region_texts:
        if drawing_number is None:
            match = _DRAWING_NO_RE.search(text.upper())
            if match:
                drawing_number = match.group(0)
                number_letter = match.group(1)
        if scale is None:
            scale = _find_scale(text)
        if revision is None:
            revision = _find_revision(text)
        if date_str is None:
            match = _DATE_RE.search(text)
            if match:
                date_str = match.group(0)
        if project_name is None:
            match = _PROJECT_RE.match(text)
            if match:
                project_name = match.group(1)[:120]

    keyword_scores = _score_discipline_keywords(region_texts)
    keyword_discipline = DrawingDiscipline.UNKNOWN
    if keyword_scores:
        top = max(keyword_scores.values())
        for discipline, _pattern in _DISCIPLINE_KEYWORDS:
            if keyword_scores.get(discipline) == top:
                keyword_discipline = discipline
                break

    title_block_found = any(
        (
            drawing_number, scale, revision, date_str, project_name,
            keyword_discipline is not DrawingDiscipline.UNKNOWN,
        )
    )
    drawing_title = _pick_title(region_texts) if title_block_found else None

    if title_block_found:
        evidence.append(f"title block located in bottom-right region ({len(region)} text items)")
    if drawing_number:
        evidence.append(f"drawing number '{drawing_number}' in title block")
    if scale is not None:
        evidence.append(f"scale 1:{scale} in title block")
    elif title_block_found or items:
        for item in items:
            if _SCALE_ONLY_RE.match(item.text):
                scale = _find_scale(item.text)
                if scale is not None:
                    evidence.append(f"scale 1:{scale} from drawing annotation '{item.text}'")
                    break
    if revision:
        evidence.append(f"revision '{revision}' in title block")
    if date_str:
        evidence.append(f"date '{date_str}' in title block")
    if project_name:
        evidence.append(f"project name '{project_name}' in title block")
    if drawing_title:
        evidence.append(f"drawing title '{drawing_title}'")

    layer_discipline, layer_scores = _infer_discipline_from_layers(layer_counts)
    if layer_scores:
        summary = ", ".join(
            f"{d.value}={n}" for d, n in sorted(layer_scores.items(), key=lambda kv: -kv[1])
        )
        evidence.append(f"layer-name entity counts: {summary}")

    discipline = DrawingDiscipline.UNKNOWN
    discipline_from_layers = False
    if keyword_discipline is not DrawingDiscipline.UNKNOWN:
        discipline = keyword_discipline
        evidence.append(f"discipline '{discipline.value}' from title block text")
    elif number_letter and number_letter in _DRAWING_NUMBER_LETTERS:
        discipline = _DRAWING_NUMBER_LETTERS[number_letter]
        evidence.append(
            f"discipline '{discipline.value}' from drawing number code '{number_letter}'"
        )
    elif layer_discipline is not DrawingDiscipline.UNKNOWN:
        discipline = layer_discipline
        discipline_from_layers = True
        evidence.append(f"discipline '{discipline.value}' inferred from layer names")

    if (
        not discipline_from_layers
        and layer_discipline is not DrawingDiscipline.UNKNOWN
        and discipline is not DrawingDiscipline.UNKNOWN
        and layer_discipline is not discipline
    ):
        evidence.append(
            f"layer names suggest '{layer_discipline.value}', which differs from the title block"
        )

    if title_block_found and drawing_number:
        confidence = 0.95
    elif title_block_found:
        confidence = 0.75
    elif discipline_from_layers:
        confidence = 0.55
    else:
        confidence = 0.20
        evidence.append("no title block and no recognisable layer names")

    boundary_mm: tuple | None = None
    if bbox is not None:
        factor = mm_per_unit(raw_sheet)
        boundary_mm = tuple(round(v * factor, 3) for v in bbox)

    return SheetIdentification(
        sheet_id=_sheet_text_id(raw_sheet, "sheet_id", "id"),
        source_doc_id=_sheet_text_id(raw_sheet, "source_doc_id", "document_id", "doc_id"),
        drawing_number=drawing_number,
        drawing_title=drawing_title,
        discipline=discipline,
        scale_denominator=scale,
        revision=revision,
        project_name=project_name,
        date_str=date_str,
        title_block_found=title_block_found,
        confidence=confidence,
        evidence=evidence,
        boundary_mm=boundary_mm,
    )


def identify_sheet(raw_sheet: RawSheet) -> SheetIdentification:
    """Identify drawing number, title, scale, revision, date and discipline.

    Never raises: on unexpected input a low-confidence result is returned and
    the failure is recorded in ``evidence``.
    """
    try:
        return _identify(raw_sheet)
    except Exception as exc:  # noqa: BLE001 - contract: never raise
        logger.warning("sheet identification failed", exc_info=True)
        try:
            sheet_id = _sheet_text_id(raw_sheet, "sheet_id", "id")
            source_doc_id = _sheet_text_id(raw_sheet, "source_doc_id", "document_id", "doc_id")
        except Exception:  # noqa: BLE001
            sheet_id = source_doc_id = "unknown"
        return SheetIdentification(
            sheet_id=sheet_id,
            source_doc_id=source_doc_id,
            drawing_number=None,
            drawing_title=None,
            discipline=DrawingDiscipline.UNKNOWN,
            scale_denominator=None,
            revision=None,
            project_name=None,
            date_str=None,
            title_block_found=False,
            confidence=0.20,
            evidence=[f"identification failed: {type(exc).__name__}: {exc}"],
            boundary_mm=None,
        )
