"""Drawing unit detection and conversion to metres.

A DXF's ``$INSUNITS`` header is frequently missing, unitless or simply wrong, so units are
inferred from several independent signals and the result carries a calibrated confidence:

    header + text agree          0.9
    header only                  0.7
    text only                    0.5
    heuristic only               0.3

* Text signals    : dimension text / DIMENSION measurements, and title-block wording.
* Heuristic signals: typical wall thickness (parallel line gaps) and overall drawing extent.

When signals conflict, a heuristic that sides with one of them breaks the tie at 0.6;
otherwise the header is kept at 0.4. Anything below 0.7 sets ``requires_calibration``.

Also provides ``convert_to_metres`` / ``convert_geometry`` and the shared
``extract_line_segments`` helper used by both this module and ``spatial``.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from typing import Any, Iterable, Sequence
from uuid import UUID

import numpy as np
import logging
from scipy.spatial import cKDTree

from ..contracts.drawing_contract import DrawingUnits, RawEntity, RawSheet, UnitDetectionResult

log = logging.getLogger(__name__)

METRES_PER_UNIT: dict[DrawingUnits, float] = {
    DrawingUnits.MM: 0.001,
    DrawingUnits.CM: 0.01,
    DrawingUnits.M: 1.0,
    DrawingUnits.INCH: 0.0254,
    DrawingUnits.FEET: 0.3048,
}

_INSUNITS_CODES: dict[int, DrawingUnits] = {
    1: DrawingUnits.INCH,
    2: DrawingUnits.FEET,
    4: DrawingUnits.MM,
    5: DrawingUnits.CM,
    6: DrawingUnits.M,
}

# Geometry keys that hold angles, flags or ratios and must never be length-scaled.
_UNSCALED_KEYS = frozenset(
    {"rotation", "start_angle", "end_angle", "bulges", "closed", "scale", "width_px", "height_px"}
)

# Wall thickness band (metres) covering RC (150-300 mm) and brick (110-230 mm) walls.
_WALL_BAND_M = (0.11, 0.30)
_MIN_WALL_LINES = 4  # i.e. at least two wall pairs
_PARALLEL_TOLERANCE_DEG = 2.0
_MIN_OVERLAP_RATIO = 0.6
_MAX_SEGMENTS_FOR_GAP_SCAN = 4000
_NEIGHBOURS = 12

_CONFIDENCE_HEADER_AND_TEXT = 0.9
_CONFIDENCE_HEADER_ONLY = 0.7
_CONFIDENCE_TEXT_ONLY = 0.5
_CONFIDENCE_HEURISTIC_ONLY = 0.3
_CONFIDENCE_CONFLICT_RESOLVED = 0.6
_CONFIDENCE_CONFLICT_UNRESOLVED = 0.4
_CALIBRATION_THRESHOLD = 0.7


# --------------------------------------------------------------------------- #
# Conversion
# --------------------------------------------------------------------------- #


def metres_per_unit(units: DrawingUnits) -> float:
    """Metres in one drawing unit. Raises ``ValueError`` for ``UNKNOWN``."""
    try:
        return METRES_PER_UNIT[units]
    except KeyError:
        raise ValueError(f"cannot convert from units '{units.value}': calibrate the drawing first") from None


def convert_to_metres(value: float, from_units: DrawingUnits) -> float:
    """Convert a length to metres."""
    return value * metres_per_unit(from_units)


def scale_geometry(geometry: dict, factor: float) -> dict:
    """Return a deep copy of ``geometry`` with every length multiplied by ``factor``.

    Angles, flags, bulges and INSERT scale factors are left untouched.
    """
    return {
        key: value if key in _UNSCALED_KEYS else _scale_value(value, factor)
        for key, value in geometry.items()
    }


def convert_geometry(entity_geometry: dict, from_units: DrawingUnits) -> dict:
    """Normalise an entity geometry dict to metres."""
    return scale_geometry(entity_geometry, metres_per_unit(from_units))


def _scale_value(value: Any, factor: float) -> Any:
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return value * factor
    if isinstance(value, (list, tuple)):
        return [_scale_value(item, factor) for item in value]
    if isinstance(value, dict):
        return scale_geometry(value, factor)
    return value


# --------------------------------------------------------------------------- #
# Shared geometry helpers
# --------------------------------------------------------------------------- #


@dataclass(frozen=True)
class LineSegment:
    """A straight segment taken from a LINE or one edge of an LWPOLYLINE."""

    entity_id: UUID
    x0: float
    y0: float
    x1: float
    y1: float
    in_closed_polyline: bool = False

    @property
    def length(self) -> float:
        return math.hypot(self.x1 - self.x0, self.y1 - self.y0)

    @property
    def direction(self) -> tuple[float, float]:
        length = self.length
        return ((self.x1 - self.x0) / length, (self.y1 - self.y0) / length)

    @property
    def angle_deg(self) -> float:
        """Undirected orientation in [0, 180)."""
        return math.degrees(math.atan2(self.y1 - self.y0, self.x1 - self.x0)) % 180.0


def extract_line_segments(
    entities: Iterable[RawEntity], factor: float = 1.0
) -> list[LineSegment]:
    """Straight segments from LINE and LWPOLYLINE entities, scaled by ``factor``.

    Bulged (arc) polyline edges and zero-length segments are skipped.
    """
    segments: list[LineSegment] = []
    for entity in entities:
        geometry = entity.geometry
        if entity.entity_type == "LINE":
            try:
                start, end = geometry["start"], geometry["end"]
                segment = LineSegment(
                    entity.id,
                    float(start[0]) * factor,
                    float(start[1]) * factor,
                    float(end[0]) * factor,
                    float(end[1]) * factor,
                )
            except (KeyError, IndexError, TypeError, ValueError):
                continue
            if segment.length > 0:
                segments.append(segment)
        elif entity.entity_type == "LWPOLYLINE":
            points = geometry.get("points")
            if not points or len(points) < 2:
                continue
            bulges = geometry.get("bulges") or [0.0] * len(points)
            closed = bool(geometry.get("closed"))
            count = len(points) if closed else len(points) - 1
            for index in range(count):
                if bulges[index]:
                    continue
                a, b = points[index], points[(index + 1) % len(points)]
                segment = LineSegment(
                    entity.id,
                    float(a[0]) * factor,
                    float(a[1]) * factor,
                    float(b[0]) * factor,
                    float(b[1]) * factor,
                    in_closed_polyline=closed,
                )
                if segment.length > 0:
                    segments.append(segment)
    return segments


def collect_xy(geometry: dict) -> list[tuple[float, float]]:
    """All XY coordinates in a geometry dict (arc/circle radii expand the extent)."""
    points: list[tuple[float, float]] = []

    def add(value: Any) -> None:
        if isinstance(value, (list, tuple)) and len(value) >= 2 and all(
            isinstance(v, (int, float)) and not isinstance(v, bool) for v in value[:2]
        ):
            points.append((float(value[0]), float(value[1])))

    for key in ("start", "end", "center", "insertion", "defpoint", "text_midpoint"):
        add(geometry.get(key))
    for vertex in geometry.get("points") or []:
        add(vertex)
    box = geometry.get("bounding_box")
    if isinstance(box, dict):
        add(box.get("min"))
        add(box.get("max"))
    center, radius = geometry.get("center"), geometry.get("radius")
    if center is not None and isinstance(radius, (int, float)):
        try:
            cx, cy = float(center[0]), float(center[1])
            points.extend([(cx - radius, cy - radius), (cx + radius, cy + radius)])
        except (TypeError, IndexError, ValueError):
            pass
    return points


# --------------------------------------------------------------------------- #
# Signal 1: $INSUNITS
# --------------------------------------------------------------------------- #


def _header_signal(
    sheets: Sequence[RawSheet], insunits: int | None, doc: Any
) -> tuple[DrawingUnits | None, str | None]:
    code = insunits
    if code is None and doc is not None:
        try:
            code = int(doc.header["$INSUNITS"])
        except (KeyError, TypeError, ValueError, AttributeError):
            code = None
    if code is not None:
        unit = _INSUNITS_CODES.get(int(code))
        if unit is None:
            return None, f"$INSUNITS={code} is unitless or unsupported"
        return unit, f"$INSUNITS={code} declares {unit.value}"

    for sheet in sheets:  # ingestion already mapped $INSUNITS onto the sheet
        try:
            unit = DrawingUnits(sheet.units)
        except ValueError:
            continue
        if unit is not DrawingUnits.UNKNOWN:
            return unit, f"sheet '{sheet.sheet_name}' declares {unit.value} (from $INSUNITS)"
    return None, None


# --------------------------------------------------------------------------- #
# Signal 2: dimension text
# --------------------------------------------------------------------------- #

_EXPLICIT_METRIC = re.compile(
    r"(?<![\w.])(\d+(?:\.\d+)?)\s*(mm|cm|m|metres?|meters?)\b", re.IGNORECASE
)
_EXPLICIT_FEET_INCHES = re.compile(r"""(?<![\w.])\d+\s*'""")
_EXPLICIT_FEET_WORD = re.compile(r"(?<![\w.])\d+(?:\.\d+)?\s*(?:ft|feet)\b", re.IGNORECASE)
_EXPLICIT_INCH = re.compile(
    r"""(?<![\w.'])\d+(?:\.\d+)?\s*(?:"|inch(?:es)?\b)""", re.IGNORECASE
)
_BARE_NUMBER = re.compile(r"^\d+(?:\.\d+)?$")
_METRIC_WORD_UNITS = {
    "mm": DrawingUnits.MM,
    "cm": DrawingUnits.CM,
    "m": DrawingUnits.M,
}
_MIN_BARE_VOTES = 3
_BARE_AGREEMENT = 0.7


def _entity_texts(sheets: Sequence[RawSheet]) -> tuple[list[str], list[float]]:
    texts: list[str] = []
    measurements: list[float] = []
    for sheet in sheets:
        for entity in sheet.entities:
            if entity.entity_type not in ("TEXT", "MTEXT", "DIMENSION"):
                continue
            text = entity.properties.get("text")
            if isinstance(text, str) and text.strip():
                texts.append(text.strip())
            if entity.entity_type == "DIMENSION":
                measurement = entity.properties.get("measurement")
                if isinstance(measurement, (int, float)) and measurement > 0:
                    measurements.append(float(measurement))
    return texts, measurements


def _unit_from_metric_token(token: str) -> DrawingUnits:
    token = token.lower()
    if token.startswith("met"):
        return DrawingUnits.M
    return _METRIC_WORD_UNITS[token]


def _dimension_text_signal(
    texts: list[str], measurements: list[float]
) -> tuple[DrawingUnits | None, list[str]]:
    signals: list[str] = []
    explicit: Counter[DrawingUnits] = Counter()
    bare: Counter[DrawingUnits] = Counter()

    for text in texts:
        found = False
        for match in _EXPLICIT_METRIC.finditer(text):
            explicit[_unit_from_metric_token(match.group(2))] += 1
            found = True
        if _EXPLICIT_FEET_INCHES.search(text) or _EXPLICIT_FEET_WORD.search(text):
            explicit[DrawingUnits.FEET] += 1
            found = True
        if _EXPLICIT_INCH.search(text):
            explicit[DrawingUnits.INCH] += 1
            found = True
        if found:
            continue
        if _BARE_NUMBER.match(text):
            value = float(text)
            if "." not in text and 100 <= value <= 100000:
                bare[DrawingUnits.MM] += 1
            elif "." in text and 0.5 <= value <= 100:
                bare[DrawingUnits.M] += 1

    for value in measurements:
        if value >= 100:
            bare[DrawingUnits.MM] += 1
        elif 0.5 <= value <= 50:
            bare[DrawingUnits.M] += 1

    if explicit:
        total = sum(explicit.values())
        top, top_votes = explicit.most_common(1)[0]
        listing = ", ".join(f"{u.value} x{n}" for u, n in explicit.most_common())
        if top_votes / total >= _BARE_AGREEMENT:
            signals.append(f"dimension text carries explicit units: {listing}")
            return top, signals
        signals.append(f"dimension text carries conflicting explicit units: {listing}")
        return None, signals

    total = sum(bare.values())
    if total >= _MIN_BARE_VOTES:
        top, top_votes = bare.most_common(1)[0]
        if top_votes / total >= _BARE_AGREEMENT:
            signals.append(
                f"dimension magnitudes ({total} values) are typical of {top.value}"
            )
            return top, signals
        signals.append(f"dimension magnitudes are mixed across {len(bare)} unit systems")
    return None, signals


# --------------------------------------------------------------------------- #
# Signal 4: title block wording
# --------------------------------------------------------------------------- #

_TITLE_STATEMENT = re.compile(
    r"\b(?:all\s+)?(?:dimensions?|dims?|units?)\s*(?:are\s*)?(?:in|:|=)\s*"
    r"(millimet(?:re|er)s?|mm|centimet(?:re|er)s?|cm|metres?|meters?|m|feet|foot|ft|inch(?:es)?)\b",
    re.IGNORECASE,
)
_TITLE_KEYWORDS: list[tuple[re.Pattern[str], DrawingUnits, str]] = [
    (re.compile(r"\bmillimet(?:re|er)s?\b|\bmm\b", re.IGNORECASE), DrawingUnits.MM, "mm"),
    (re.compile(r"\bmetres\b|\bmeters\b", re.IGNORECASE), DrawingUnits.M, "metres"),
    (re.compile(r"\bfeet\b|\bimperial\b", re.IGNORECASE), DrawingUnits.FEET, "feet/imperial"),
    (re.compile(r"\bmetric\b", re.IGNORECASE), DrawingUnits.MM, "metric"),
]
_PURE_DIMENSION_TEXT = re.compile(
    r"""^[\d.,'"\s-]+\s*(?:mm|cm|m|metres?|meters?|ft|feet)?$""", re.IGNORECASE
)


def _statement_unit(token: str) -> DrawingUnits:
    token = token.lower()
    if token.startswith("milli") or token == "mm":
        return DrawingUnits.MM
    if token.startswith("centi") or token == "cm":
        return DrawingUnits.CM
    if token.startswith(("met", "m")) and token not in ("mm",):
        return DrawingUnits.M
    if token.startswith(("f", "ft")):
        return DrawingUnits.FEET
    return DrawingUnits.INCH


def _title_block_signal(texts: list[str]) -> tuple[DrawingUnits | None, list[str]]:
    votes: Counter[DrawingUnits] = Counter()
    labels: dict[DrawingUnits, str] = {}
    for text in texts:
        if _PURE_DIMENSION_TEXT.match(text):
            continue
        statement = _TITLE_STATEMENT.search(text)
        if statement:
            unit = _statement_unit(statement.group(1))
            votes[unit] += 2
            labels[unit] = f"'{statement.group(0).strip()}'"
            continue
        for pattern, unit, label in _TITLE_KEYWORDS:
            if pattern.search(text):
                votes[unit] += 1
                labels.setdefault(unit, label)
                break
    if not votes:
        return None, []
    ranked = votes.most_common()
    if len(ranked) > 1 and ranked[0][1] == ranked[1][1]:
        return None, ["title block wording names more than one unit system"]
    unit = ranked[0][0]
    return unit, [f"title block text indicates {unit.value} ({labels[unit]})"]


# --------------------------------------------------------------------------- #
# Signal 3: wall thickness
# --------------------------------------------------------------------------- #


def _parallel_gaps(segments: list[LineSegment]) -> list[float]:
    """Nearest parallel-partner gap (raw drawing units) for each segment that has one.

    Only the nearest partner counts: a wall face pairs with the other face, not with every
    unrelated parallel line elsewhere on the sheet.
    """
    if len(segments) < 2:
        return []
    if len(segments) > _MAX_SEGMENTS_FOR_GAP_SCAN:
        step = len(segments) / _MAX_SEGMENTS_FOR_GAP_SCAN
        segments = [segments[int(i * step)] for i in range(_MAX_SEGMENTS_FOR_GAP_SCAN)]

    midpoints = np.array([[(s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2] for s in segments])
    tree = cKDTree(midpoints)
    k = min(_NEIGHBOURS, len(segments))
    _, neighbours = tree.query(midpoints, k=k)
    neighbours = np.atleast_2d(neighbours)
    sin_tolerance = math.sin(math.radians(_PARALLEL_TOLERANCE_DEG))

    nearest: dict[int, float] = {}
    for i, row in enumerate(neighbours):
        a = segments[i]
        ux, uy = a.direction
        nx, ny = -uy, ux
        for j in row:
            j = int(j)
            if j == i:
                continue
            b = segments[j]
            vx, vy = b.direction
            if abs(ux * vy - uy * vx) > sin_tolerance:
                continue
            t0 = (b.x0 - a.x0) * ux + (b.y0 - a.y0) * uy
            t1 = (b.x1 - a.x0) * ux + (b.y1 - a.y0) * uy
            lo, hi = max(0.0, min(t0, t1)), min(a.length, max(t0, t1))
            overlap = hi - lo
            if overlap <= 0 or overlap / min(a.length, b.length) < _MIN_OVERLAP_RATIO:
                continue
            d0 = (b.x0 - a.x0) * nx + (b.y0 - a.y0) * ny
            d1 = (b.x1 - a.x0) * nx + (b.y1 - a.y0) * ny
            gap = abs((d0 + d1) / 2)
            if gap > 0 and gap < nearest.get(i, math.inf):
                nearest[i] = gap
    return list(nearest.values())


def _wall_thickness_signal(
    segments: list[LineSegment],
) -> tuple[DrawingUnits | None, list[str]]:
    gaps = _parallel_gaps(segments)
    if not gaps:
        return None, []
    counts: dict[DrawingUnits, int] = {}
    for unit, factor in METRES_PER_UNIT.items():
        counts[unit] = sum(1 for g in gaps if _WALL_BAND_M[0] <= g * factor <= _WALL_BAND_M[1])
    ranked = sorted(counts.items(), key=lambda item: item[1], reverse=True)
    best_unit, best = ranked[0]
    second = ranked[1][1]
    if best < _MIN_WALL_LINES or best < 1.5 * second:
        return None, []
    return best_unit, [
        f"{best} lines have a nearest parallel partner within the typical wall thickness "
        f"band (110-300 mm) when read as {best_unit.value}"
    ]


# --------------------------------------------------------------------------- #
# Signal 5: drawing extent
# --------------------------------------------------------------------------- #


def _looks_like_building(sheets: Sequence[RawSheet]) -> bool:
    geometric = 0
    closed = 0
    for sheet in sheets:
        for entity in sheet.entities:
            if entity.entity_type in ("LINE", "LWPOLYLINE"):
                geometric += 1
                if entity.entity_type == "LWPOLYLINE" and entity.geometry.get("closed"):
                    closed += 1
    return geometric >= 20 and closed >= 1


def _extent_signal(sheets: Sequence[RawSheet]) -> tuple[DrawingUnits | None, list[str]]:
    xs: list[float] = []
    ys: list[float] = []
    for sheet in sheets:
        for entity in sheet.entities:
            if entity.entity_type == "RASTER_IMAGE":
                continue
            for x, y in collect_xy(entity.geometry):
                xs.append(x)
                ys.append(y)
    if not xs:
        return None, []
    extent = max(max(xs) - min(xs), max(ys) - min(ys))
    if not math.isfinite(extent) or extent <= 0:
        return None, []
    if 5 <= extent <= 500:
        return DrawingUnits.M, [f"drawing extent {extent:g} is typical of a building in metres"]
    if 1000 < extent <= 50000:
        return DrawingUnits.MM, [f"drawing extent {extent:g} is typical of a building in mm"]
    if 500 < extent <= 1000 and _looks_like_building(sheets):
        return DrawingUnits.MM, [
            f"drawing extent {extent:g} with building-like entities suggests mm"
        ]
    return None, []


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #


def detect_units(
    sheets: RawSheet | Sequence[RawSheet],
    *,
    insunits: int | None = None,
    doc: Any = None,
) -> UnitDetectionResult:
    """Detect drawing units from all available signals.

    ``insunits`` (a DXF ``$INSUNITS`` code) or an ezdxf ``doc`` supply the header signal
    directly; otherwise the units ingestion stored on each sheet are used.
    """
    sheet_list = [sheets] if isinstance(sheets, RawSheet) else list(sheets)
    signals: list[str] = []

    header_unit, header_note = _header_signal(sheet_list, insunits, doc)
    if header_note:
        signals.append(header_note)

    texts, measurements = _entity_texts(sheet_list)
    dimension_unit, dimension_notes = _dimension_text_signal(texts, measurements)
    title_unit, title_notes = _title_block_signal(texts)
    signals.extend(dimension_notes)
    signals.extend(title_notes)

    text_unit = dimension_unit
    if title_unit is not None:
        if dimension_unit is not None and dimension_unit != title_unit:
            signals.append(
                f"title block ({title_unit.value}) overrides dimension text ({dimension_unit.value})"
            )
        text_unit = title_unit

    all_segments = [
        segment
        for sheet in sheet_list
        for segment in extract_line_segments(sheet.entities)
    ]
    wall_unit, wall_notes = _wall_thickness_signal(all_segments)
    extent_unit, extent_notes = _extent_signal(sheet_list)
    signals.extend(wall_notes)
    signals.extend(extent_notes)
    heuristic_unit = wall_unit or extent_unit
    if wall_unit and extent_unit and wall_unit != extent_unit:
        signals.append(
            f"wall thickness ({wall_unit.value}) outweighs drawing extent ({extent_unit.value})"
        )

    detected, confidence = _combine(header_unit, text_unit, heuristic_unit, signals)
    result = UnitDetectionResult(
        detected=detected,
        confidence=confidence,
        signals=signals,
        requires_calibration=confidence < _CALIBRATION_THRESHOLD,
    )
    log.info(
        "units_detected",
        detected=detected.value,
        confidence=confidence,
        requires_calibration=result.requires_calibration,
    )
    return result


def _combine(
    header: DrawingUnits | None,
    text: DrawingUnits | None,
    heuristic: DrawingUnits | None,
    signals: list[str],
) -> tuple[DrawingUnits, float]:
    if header and text:
        if header == text:
            return header, _CONFIDENCE_HEADER_AND_TEXT
        signals.append(f"conflict: header declares {header.value} but text indicates {text.value}")
        if heuristic == text:
            return text, _CONFIDENCE_CONFLICT_RESOLVED
        if heuristic == header:
            return header, _CONFIDENCE_CONFLICT_RESOLVED
        return header, _CONFIDENCE_CONFLICT_UNRESOLVED
    if header:
        if heuristic and heuristic != header:
            signals.append(
                f"conflict: header declares {header.value} but geometry suggests {heuristic.value}"
            )
            return header, 0.5
        return header, _CONFIDENCE_HEADER_ONLY
    if text:
        return text, _CONFIDENCE_TEXT_ONLY
    if heuristic:
        return heuristic, _CONFIDENCE_HEURISTIC_ONLY
    signals.append("no unit signals found")
    return DrawingUnits.UNKNOWN, 0.0
