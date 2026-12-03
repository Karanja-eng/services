"""Structural entity classifier (layer name > block name > text > geometry).

Geometry is only ever supporting evidence: a geometry-only result is capped at 0.50 confidence and
always has ``is_structural = None``.

Entity geometry arrives in *raw drawing units*; geometry checks convert to metres with the resolved
sheet units (explicit ``units`` argument, else the sheet units, else ``detect_units``, else millimetres
with a calibration warning), the same resolution order spatial.py uses.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Iterable, Mapping
from uuid import UUID

import structlog

from .contracts import DrawingUnits, RawEntity, RawSheet
from .units import detect_units, metres_per_unit, scale_geometry

log = structlog.get_logger(__name__)

ENTITY_TYPES = ("WALL", "COLUMN", "BEAM", "SLAB", "FOUNDATION", "GRID", "OPENING", "UNKNOWN")

# (entity_type, is_structural) -> layer tokens
LAYER_MAP: dict[tuple[str, bool], list[str]] = {
    ("COLUMN", True): ["S-COL", "STR-COL", "COLUMN", "RC-COL", "COL"],
    ("BEAM", True): ["S-BM", "STR-BM", "BEAM", "RC-BM", "BM", "FRAMING"],
    ("WALL", True): ["S-WALL", "STR-WALL", "SW", "SHEAR"],
    ("SLAB", True): ["S-SLAB", "STR-SLAB", "SLAB", "FLOOR"],
    ("FOUNDATION", True): ["S-FOUN", "STR-FOUN", "FOUND", "FOOTING", "PAD", "RAFT"],
    ("WALL", False): ["WALL", "A-WALL", "ARCH-WALL", "PARTITION"],
    ("GRID", True): ["GRID", "S-GRID", "COLUMN-GRID", "GRID-LINE"],  # grids are structural setting-out
    ("OPENING", False): ["DOOR", "WINDOW", "OPENING", "A-DOOR", "A-GLAZ"],
}

# Block-name regexes -> (entity_type, confidence)
BLOCK_PATTERNS: list[tuple[re.Pattern[str], str, float]] = [
    (re.compile(r"^UC\d+X\d+", re.I), "COLUMN", 0.78),
    (re.compile(r"^RC[-_ ]?COL", re.I), "COLUMN", 0.78),
    (re.compile(r"^COLUMN[-_ ]?\d+", re.I), "COLUMN", 0.75),
    (re.compile(r"^COL([-_ ]?\d+[A-Z]?)?$", re.I), "COLUMN", 0.72),
    (re.compile(r"^(RC[-_ ]?BM|BEAM[-_ ]?\d*|UB\d+X\d+)", re.I), "BEAM", 0.65),
    (re.compile(r"^(FOOTING|PAD)[-_ ]?\d*$", re.I), "FOUNDATION", 0.68),
    (re.compile(r"^(DOOR|WINDOW|WIN|DR)[-_ ]?\d*", re.I), "OPENING", 0.70),
]

TEXT_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\b(COLUMN|COL)\b", re.I), "COLUMN"),
    (re.compile(r"\b(BEAM|BM)\b", re.I), "BEAM"),
    (re.compile(r"\b(SLAB)\b", re.I), "SLAB"),
    (re.compile(r"\b(FOOTING|PAD|RAFT|PILE)\b", re.I), "FOUNDATION"),
    (re.compile(r"\b(SHEAR WALL|RC WALL)\b", re.I), "WALL"),
]

ANNOTATION_TYPES = {"TEXT", "MTEXT", "DIMENSION"}

# Geometry plausibility limits in metres / m2.
COLUMN_MIN_M, COLUMN_MAX_M, COLUMN_MAX_ASPECT = 0.10, 1.50, 4.0
WALL_MIN_LENGTH_M = 0.30
BEAM_MIN_LENGTH_M, BEAM_MAX_LENGTH_M = 0.50, 25.0
SLAB_MIN_AREA_M2 = 1.0
FOUNDATION_MIN_M, FOUNDATION_MAX_M = 0.40, 8.0
GRID_MIN_LENGTH_M = 3.0

GEOMETRY_ONLY_COLUMN_CONFIDENCE = 0.40
NO_SIGNAL_CONFIDENCE = 0.10
NON_STRUCTURAL_LAYER_CONFIDENCE = 0.80


@dataclass
class ClassificationResult:
    entity_id: UUID
    entity_type: str
    is_structural: bool | None
    confidence: float
    evidence: list[str] = field(default_factory=list)
    primary_signal: str = "geometry"
    warnings: list[str] = field(default_factory=list)


@dataclass(frozen=True)
class LayerMatch:
    entity_type: str
    is_structural: bool
    token: str
    layer: str

    @property
    def specific(self) -> bool:
        """Discipline-prefixed tokens (S-COL, STR-BM, RC-COL, A-WALL...) are more specific than bare words."""
        return bool(re.match(r"^(S|STR|RC|A|ARCH)-", self.token))


@dataclass
class GeometryCheck:
    """Outcome of an entity-level geometry plausibility check (metres)."""

    status: str  # "confirms" | "conflicts" | "not_checked"
    note: str


# ----------------------------------------------------------------------------
# Layer matching
# ----------------------------------------------------------------------------
def _token_pattern(token: str) -> re.Pattern[str]:
    alnum = re.sub(r"[^A-Z0-9]", "", token.upper())
    esc = re.escape(token.upper())
    if len(alnum) <= 4:
        # short tokens match on token boundaries (optional plural S): COL must not match COLOUR
        return re.compile(rf"(?<![A-Z0-9]){esc}S?(?![A-Z0-9])")
    return re.compile(esc)


_PATTERN_CACHE: dict[str, re.Pattern[str]] = {}


def match_layer(layer: str | None, layer_map: Mapping[tuple[str, bool], list[str]] | None = None) -> tuple[LayerMatch | None, list[str]]:
    """Best (longest) layer match plus ambiguity warnings. Case-insensitive; ``S-WALL`` beats ``WALL``."""
    if not layer:
        return None, []
    name = layer.upper()
    best: list[LayerMatch] = []
    best_len = 0
    for (etype, structural), tokens in (layer_map or LAYER_MAP).items():
        for token in tokens:
            pat = _PATTERN_CACHE.setdefault(token, _token_pattern(token))
            if pat.search(name):
                n = len(token)
                if n > best_len:
                    best, best_len = [LayerMatch(etype, structural, token, layer)], n
                elif n == best_len:
                    best.append(LayerMatch(etype, structural, token, layer))
    if not best:
        return None, []
    warnings: list[str] = []
    kinds = {(m.entity_type, m.is_structural) for m in best}
    if len(kinds) > 1:
        warnings.append(
            f"layer '{layer}' matches several categories equally ({sorted(f'{t}/{s}' for t, s in kinds)}); first taken")
    return best[0], warnings


def match_block(block_name: str | None) -> tuple[str, float, str] | None:
    """(entity_type, confidence, pattern) for a recognised block name."""
    if not block_name:
        return None
    for pat, etype, conf in BLOCK_PATTERNS:
        if pat.search(block_name.strip()):
            return etype, conf, pat.pattern
    return None


# ----------------------------------------------------------------------------
# Units and geometry helpers
# ----------------------------------------------------------------------------
def resolve_sheet_factor(sheet: RawSheet | None, units: DrawingUnits | str | None = None) -> tuple[float | None, list[str]]:
    """Metres per drawing unit (None when geometry cannot be converted).

    Order: explicit ``units`` -> sheet units -> ``detect_units`` -> assume mm with a warning.
    PDF sheets (``"pt"``, scale = drawing denominator): 1 pt = 1/72 in, times scale. Raster (``"px"``): None.
    """
    warnings: list[str] = []
    candidate = units if units is not None else (sheet.units if sheet is not None else None)
    if candidate is not None:
        key = candidate.value if isinstance(candidate, DrawingUnits) else str(candidate)
        if key == "pt" and sheet is not None:
            return 0.0254 / 72.0 * (sheet.scale or 1.0), warnings
        if key == "px":
            warnings.append("raster sheet: geometry checks skipped (pixel units, no scale)")
            return None, warnings
        try:
            return metres_per_unit(key), warnings
        except ValueError:
            pass
    if sheet is not None:
        try:
            det = detect_units([sheet])
            if det.detected != DrawingUnits.UNKNOWN:
                if det.requires_calibration:
                    warnings.append(f"units detected as {det.detected.value} with low confidence ({det.confidence:.2f}); calibration advised")
                return metres_per_unit(det.detected), warnings
        except Exception as exc:  # noqa: BLE001  detection must never break classification
            log.warning("classifier.unit_detection_failed", error=str(exc))
    warnings.append("drawing units unknown; assuming millimetres (calibration required)")
    return 0.001, warnings


def _xy_points(geometry: dict) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    if "points" in geometry:
        pts = [(float(p[0]), float(p[1])) for p in geometry["points"]]
    elif "start" in geometry and "end" in geometry:
        pts = [(float(geometry["start"][0]), float(geometry["start"][1])), (float(geometry["end"][0]), float(geometry["end"][1]))]
    elif "center" in geometry and "radius" in geometry:
        cx, cy, r = float(geometry["center"][0]), float(geometry["center"][1]), float(geometry["radius"])
        pts = [(cx - r, cy - r), (cx + r, cy + r)]
    elif "bounding_box" in geometry:
        bb = geometry["bounding_box"]
        pts = [(float(bb["min"][0]), float(bb["min"][1])), (float(bb["max"][0]), float(bb["max"][1]))]
    return pts


def _polygon_area(pts: list[tuple[float, float]]) -> float:
    return abs(sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts)))) / 2.0


def entity_bbox_m(entity: RawEntity, factor: float | None) -> list[float] | None:
    """Axis-aligned bbox [minx, miny, maxx, maxy] of an entity in metres (None if unavailable)."""
    if factor is None:
        return None
    pts = _xy_points(scale_geometry(entity.geometry, factor))
    if not pts:
        return None
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return [min(xs), min(ys), max(xs), max(ys)]


def check_geometry(entity: RawEntity, expected_type: str, factor: float | None) -> GeometryCheck:
    """Does the entity's geometry look like ``expected_type``? Supporting evidence only."""
    if factor is None:
        return GeometryCheck("not_checked", "geometry not checked: sheet units unavailable")
    if entity.entity_type == "INSERT":
        return GeometryCheck("not_checked", "geometry not checked: block reference (extents unknown)")
    g = scale_geometry(entity.geometry, factor)
    pts = _xy_points(g)
    if not pts:
        return GeometryCheck("not_checked", f"geometry not checked: {entity.entity_type} has no measurable extents")
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    w, d = max(xs) - min(xs), max(ys) - min(ys)
    is_closed = bool(g.get("closed")) or entity.entity_type == "CIRCLE"
    length = math.hypot(w, d)

    if expected_type == "COLUMN":
        if not is_closed:
            return GeometryCheck("not_checked", "geometry not checked: open entity cannot be a column outline on its own")
        short, long_ = min(w, d), max(w, d)
        if long_ < COLUMN_MIN_M:
            return GeometryCheck("conflicts", f"geometry too small for a column ({long_ * 1000:.0f} mm across)")
        if long_ > COLUMN_MAX_M:
            return GeometryCheck("conflicts", f"geometry too large for a column ({long_:.2f} m across)")
        if short > 0 and long_ / short > COLUMN_MAX_ASPECT:
            return GeometryCheck("conflicts", f"aspect ratio {long_ / short:.1f} too elongated for a column")
        return GeometryCheck("confirms", f"closed outline {w * 1000:.0f} x {d * 1000:.0f} mm is column-sized")
    if expected_type == "WALL":
        if is_closed:
            return GeometryCheck("not_checked", "geometry not checked: closed outline")
        if length < WALL_MIN_LENGTH_M:
            return GeometryCheck("conflicts", f"geometry too short for a wall edge ({length * 1000:.0f} mm)")
        return GeometryCheck("confirms", f"edge length {length:.2f} m is wall-scale")
    if expected_type == "BEAM":
        if length < BEAM_MIN_LENGTH_M:
            return GeometryCheck("conflicts", f"geometry too short for a beam ({length * 1000:.0f} mm)")
        if length > BEAM_MAX_LENGTH_M:
            return GeometryCheck("conflicts", f"geometry too long for a single beam ({length:.1f} m)")
        return GeometryCheck("confirms", f"length {length:.2f} m is beam-scale")
    if expected_type == "SLAB":
        if not is_closed or len(pts) < 3:
            return GeometryCheck("not_checked", "geometry not checked: slab outline is not a closed polygon")
        area = _polygon_area(pts)
        if area < SLAB_MIN_AREA_M2:
            return GeometryCheck("conflicts", f"area {area:.2f} m2 too small for a slab")
        return GeometryCheck("confirms", f"closed outline area {area:.1f} m2 is slab-scale")
    if expected_type == "FOUNDATION":
        if not is_closed:
            return GeometryCheck("not_checked", "geometry not checked: open entity")
        long_ = max(w, d)
        if long_ < FOUNDATION_MIN_M or long_ > FOUNDATION_MAX_M:
            return GeometryCheck("conflicts", f"outline size {long_:.2f} m is outside typical footing range")
        return GeometryCheck("confirms", f"closed outline {w:.2f} x {d:.2f} m is footing-sized")
    if expected_type == "GRID":
        if length < GRID_MIN_LENGTH_M:
            return GeometryCheck("conflicts", f"line length {length:.2f} m too short for a grid line")
        return GeometryCheck("confirms", f"line length {length:.1f} m is grid-scale")
    return GeometryCheck("not_checked", f"no geometry rule for {expected_type}")


def _looks_like_column(entity: RawEntity, factor: float | None) -> GeometryCheck:
    return check_geometry(entity, "COLUMN", factor)


# ----------------------------------------------------------------------------
# Classification
# ----------------------------------------------------------------------------
def classify_entity(
    entity: RawEntity,
    units: DrawingUnits | str | None = None,
    *,
    factor: float | None = None,
    unit_warnings: list[str] | None = None,
    layer_map: Mapping[tuple[str, bool], list[str]] | None = None,
    sheet: RawSheet | None = None,
) -> ClassificationResult:
    """Classify one entity. ``factor`` (metres per drawing unit) may be supplied to skip unit resolution."""
    warnings: list[str] = []
    evidence: list[str] = []
    if factor is None and unit_warnings is None:
        factor, unit_warnings = resolve_sheet_factor(sheet, units)
        warnings.extend(unit_warnings)

    # ---- annotations: classified from their text only ---------------------------------
    if entity.entity_type in ANNOTATION_TYPES:
        text = str(entity.properties.get("text", "") or "")
        for pat, etype in TEXT_PATTERNS:
            if pat.search(text):
                return ClassificationResult(
                    entity.id, etype, None, 0.35,
                    [f"text annotation mentions {etype.lower()}: '{text[:40]}'", "annotation only; not a structural element"],
                    "text", warnings)
        return ClassificationResult(entity.id, "UNKNOWN", None, NO_SIGNAL_CONFIDENCE,
                                    ["annotation with no classifying text"], "text", warnings)

    layer_match, layer_warn = match_layer(entity.layer, layer_map)
    warnings.extend(layer_warn)
    block = match_block(str(entity.properties.get("block_name", "") or "")) if entity.entity_type == "INSERT" else None

    # ---- 1. layer name -----------------------------------------------------------------
    if layer_match is not None:
        etype, structural = layer_match.entity_type, layer_match.is_structural
        evidence.append(f"layer '{entity.layer}' matches '{layer_match.token}' -> {etype.lower()}"
                        f" ({'structural' if structural else 'non-structural'})")
        if not structural:
            if block and block[0] != etype and block[0] in ("COLUMN", "BEAM", "FOUNDATION"):
                evidence.append(f"block '{entity.properties.get('block_name')}' suggests {block[0].lower()}, conflicting with non-structural layer")
                warnings.append("conflicting signals: non-structural layer but structural block name")
                return ClassificationResult(entity.id, "UNKNOWN", None, 0.45, evidence, "layer_name", warnings)
            return ClassificationResult(entity.id, etype, False, NON_STRUCTURAL_LAYER_CONFIDENCE, evidence, "layer_name", warnings)

        base = 0.82 if layer_match.specific else 0.74
        check = check_geometry(entity, etype, factor)
        if check.status == "confirms":
            conf = 0.90
            evidence.append(check.note)
        elif check.status == "conflicts":
            evidence.append(check.note)
            warnings.append(f"conflicting signals: structural layer '{entity.layer}' but {check.note}")
            conf = max(0.30, round(base - 0.30, 2))
            return ClassificationResult(entity.id, etype, None, conf, evidence, "layer_name", warnings)
        else:
            conf = base
            evidence.append(check.note)
        if block:
            if block[0] == etype:
                conf = min(0.95, conf + 0.04)
                evidence.append(f"block '{entity.properties.get('block_name')}' agrees ({etype.lower()})")
            else:
                evidence.append(f"block '{entity.properties.get('block_name')}' suggests {block[0].lower()}, disagreeing with layer")
                warnings.append(f"conflicting signals: layer says {etype.lower()}, block says {block[0].lower()}")
                conf = max(0.30, round(conf - 0.20, 2))
                return ClassificationResult(entity.id, etype, None, conf, evidence, "layer_name", warnings)
        return ClassificationResult(entity.id, etype, True, round(min(conf, 0.95), 4), evidence, "layer_name", warnings)

    # ---- 2. block name -------------------------------------------------------------------
    if block is not None:
        etype, conf, _ = block
        evidence.append(f"block '{entity.properties.get('block_name')}' matches {etype.lower()} naming convention")
        structural = False if etype == "OPENING" else True
        return ClassificationResult(entity.id, etype, structural, conf, evidence, "block_name", warnings)

    # ---- 3. geometry only (never structural, capped < 0.5) --------------------------------
    col = _looks_like_column(entity, factor)
    if col.status == "confirms":
        evidence.extend([col.note, "geometry only: looks like a column but no layer/block confirmation; structural status unknown"])
        return ClassificationResult(entity.id, "COLUMN", None, GEOMETRY_ONLY_COLUMN_CONFIDENCE, evidence, "geometry", warnings)

    evidence.append("no classifying layer, block, text or geometry signal")
    return ClassificationResult(entity.id, "UNKNOWN", None, NO_SIGNAL_CONFIDENCE, evidence, "geometry", warnings)


def classify_entities(
    entities: Iterable[RawEntity],
    units: DrawingUnits | str | None = None,
    *,
    sheet: RawSheet | None = None,
    layer_map: Mapping[tuple[str, bool], list[str]] | None = None,
) -> dict[UUID, ClassificationResult]:
    """Classify many entities, resolving units once.

    Unit-resolution warnings (e.g. "units unknown; assuming millimetres") are attached to every result
    that is not UNKNOWN, because their confidence depended on a geometry check.
    """
    factor, unit_warnings = resolve_sheet_factor(sheet, units)
    out: dict[UUID, ClassificationResult] = {}
    for ent in entities:
        res = classify_entity(ent, factor=factor, unit_warnings=unit_warnings, layer_map=layer_map)
        if res.entity_type != "UNKNOWN":
            res.warnings.extend(w for w in unit_warnings if w not in res.warnings)
        out[ent.id] = res
    return out


def classify_sheet(
    sheet: RawSheet,
    units: DrawingUnits | str | None = None,
    *,
    layer_map: Mapping[tuple[str, bool], list[str]] | None = None,
) -> dict[UUID, ClassificationResult]:
    """Classify every entity on a sheet."""
    return classify_entities(sheet.entities, units, sheet=sheet, layer_map=layer_map)
