"""Spatial interpretation of a raw sheet (Layer A -> Layer B intermediates).

``interpret_sheet`` normalises a sheet to metres and detects, in this order:

    1. column footprints   (closed rectangles / four-line rectangles, 200-1200 mm sides)
    2. wall pairs          (parallel, overlapping, <=500 mm apart)
    3. grid lines          (long orthogonal lines, >=40 % of drawing extent)
    4. room boundaries     (closed polylines, gap-closed polylines, wall voids, line loops)
    5. slab boundary       (outermost closed boundary at the level)

Detection order matters: entities consumed by an earlier step are excluded from later ones
(a column's four sides are not a wall pair; a wall's faces are not grid lines).
Anything never consumed is returned in ``unmatched_entities``.

Nothing here decides whether something is *structural*; that is the classifier's job.
All geometry operations use Shapely; proximity queries use scipy's cKDTree.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass
from typing import Iterable, Sequence
from uuid import UUID, uuid4

import numpy as np
import logging
from scipy.spatial import cKDTree
from shapely import STRtree
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import polygonize, unary_union

from ..contracts.drawing_contract import (
    ColumnFootprint,
    DrawingUnits,
    GridLine,
    RawEntity,
    RawSheet,
    RoomBoundary,
    SlabBoundary,
    SpatialInterpretation,
    WallPair,
)
from .units import (
    LineSegment,
    collect_xy,
    detect_units,
    extract_line_segments,
    metres_per_unit,
    scale_geometry,
)

log = logging.getLogger(__name__)

_POINTS_TO_METRES = 0.0254 / 72.0
_DEGENERATE_SEGMENT_M = 0.2
_GRID_LABEL = re.compile(r"^(?:[A-Za-z]{1,2}|\d{1,3}|[A-Za-z]\d{1,2}|\d{1,2}[A-Za-z])$")
_HAS_LETTER = re.compile(r"[A-Za-z]")


@dataclass(frozen=True)
class SpatialConfig:
    """Thresholds for spatial detection (all lengths in metres)."""

    max_wall_thickness_m: float = 0.5
    min_wall_thickness_m: float = 0.005
    parallel_tolerance_deg: float = 2.0
    min_overlap_ratio: float = 0.6
    min_wall_segment_m: float = _DEGENERATE_SEGMENT_M
    max_reuse_overlap: float = 0.2

    column_min_side_m: float = 0.2
    column_max_side_m: float = 1.2
    column_min_aspect: float = 0.5
    column_max_aspect: float = 2.0
    rectangle_area_ratio: float = 0.98
    node_snap_tolerance_m: float = 0.002

    grid_min_span_fraction: float = 0.4
    grid_orthogonal_tolerance_deg: float = 1.0
    grid_position_tolerance_m: float = 0.05

    room_gap_tolerance_m: float = 0.1
    room_min_area_m2: float = 1.0
    room_max_area_m2: float = 5000.0
    room_sliver_area_m2: float = 0.01
    room_duplicate_iou: float = 0.9


@dataclass
class _Text:
    entity_id: UUID
    text: str
    x: float
    y: float


@dataclass
class _Candidate:
    """A closed polygon that could become a room or slab."""

    polygon: Polygon
    entity_ids: list[UUID]
    source: str


# --------------------------------------------------------------------------- #
# Entry point
# --------------------------------------------------------------------------- #


def interpret_sheet(
    sheet: RawSheet,
    units: DrawingUnits | None = None,
    *,
    level: str | None = None,
    config: SpatialConfig | None = None,
) -> SpatialInterpretation:
    """Interpret one sheet spatially. Never raises for geometry problems; see ``warnings``.

    ``units`` overrides the sheet's declared units (use the calibrated value once an engineer
    has confirmed it). ``level`` names the storey for slab detection; without it the sheet
    name is used and a warning is recorded.
    """
    cfg = config or SpatialConfig()
    result = SpatialInterpretation()

    factor = _resolve_factor(sheet, units, result.warnings)
    if factor is None:
        result.unmatched_entities = [e.id for e in sheet.entities]
        return result

    entities = [
        e.model_copy(update={"geometry": scale_geometry(e.geometry, factor)})
        for e in sheet.entities
    ]
    segments = extract_line_segments(entities)
    texts = _extract_texts(entities)
    extent = _extent(entities)
    consumed: set[UUID] = set()

    result.column_footprints = _detect_columns(entities, segments, cfg, consumed, result.warnings)
    result.wall_pairs = _detect_wall_pairs(segments, cfg, consumed)
    result.grid_lines = _detect_grid_lines(segments, texts, extent, cfg, consumed)
    result.room_boundaries, room_candidates = _detect_rooms(
        entities, segments, texts, result.wall_pairs, cfg, consumed, result.warnings
    )
    result.slab_boundaries = _detect_slab(
        entities, room_candidates, result.wall_pairs, result.column_footprints,
        level or sheet.sheet_name, level is None, consumed, result.warnings,
    )
    result.unmatched_entities = [e.id for e in sheet.entities if e.id not in consumed]

    log.info(
        "spatial_interpretation_complete",
        sheet=sheet.sheet_name,
        walls=len(result.wall_pairs),
        columns=len(result.column_footprints),
        grids=len(result.grid_lines),
        rooms=len(result.room_boundaries),
        slabs=len(result.slab_boundaries),
        unmatched=len(result.unmatched_entities),
    )
    return result


def _resolve_factor(
    sheet: RawSheet, units: DrawingUnits | None, warnings: list[str]
) -> float | None:
    """Metres per sheet unit, or ``None`` when the sheet has no vector geometry."""
    if units is None:
        if sheet.units == "px":
            warnings.append("raster sheet has no vector geometry; spatial interpretation skipped")
            return None
        if sheet.units == "pt":
            if sheet.scale == 1.0:
                warnings.append(
                    "PDF sheet has no detected scale; geometry treated as 1:1 paper size "
                    "(calibration required)"
                )
            return _POINTS_TO_METRES * sheet.scale
        try:
            units = DrawingUnits(sheet.units)
        except ValueError:
            units = DrawingUnits.UNKNOWN
        if units is DrawingUnits.UNKNOWN:
            detection = detect_units(sheet)
            if detection.detected is DrawingUnits.UNKNOWN:
                warnings.append("drawing units unknown and undetectable; assuming mm (calibration required)")
                units = DrawingUnits.MM
            else:
                units = detection.detected
                warnings.append(
                    f"drawing units not declared; detected {units.value} with confidence "
                    f"{detection.confidence:.2f}"
                    + (" (calibration required)" if detection.requires_calibration else "")
                )
    return metres_per_unit(units)


# --------------------------------------------------------------------------- #
# Shared helpers
# --------------------------------------------------------------------------- #


def _extract_texts(entities: Iterable[RawEntity]) -> list[_Text]:
    texts: list[_Text] = []
    for entity in entities:
        if entity.entity_type not in ("TEXT", "MTEXT"):
            continue
        text = entity.properties.get("text")
        if not isinstance(text, str) or not text.strip():
            continue
        box = entity.geometry.get("bounding_box")
        if isinstance(box, dict):
            lo, hi = box["min"], box["max"]
            x, y = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
        else:
            insertion = entity.geometry.get("insertion")
            if not insertion:
                continue
            x, y = float(insertion[0]), float(insertion[1])
        texts.append(_Text(entity.id, text.strip(), x, y))
    return texts


def _extent(entities: Iterable[RawEntity]) -> tuple[float, float, float, float] | None:
    xs: list[float] = []
    ys: list[float] = []
    for entity in entities:
        if entity.entity_type == "RASTER_IMAGE":
            continue
        for x, y in collect_xy(entity.geometry):
            xs.append(x)
            ys.append(y)
    if not xs:
        return None
    return min(xs), min(ys), max(xs), max(ys)


def _ring(polygon: Polygon) -> list[list[float]]:
    return [[float(x), float(y)] for x, y in list(polygon.exterior.coords)[:-1]]


def _closed_polygon_points(entity: RawEntity, gap_tolerance: float = 0.0) -> list[tuple[float, float]] | None:
    """Vertices of an LWPOLYLINE that is closed, or open with endpoints within ``gap_tolerance``."""
    if entity.entity_type != "LWPOLYLINE":
        return None
    points = entity.geometry.get("points")
    if not points or len(points) < 3 or any(entity.geometry.get("bulges") or []):
        return None
    pts = [(float(p[0]), float(p[1])) for p in points]
    if math.dist(pts[0], pts[-1]) < 1e-9 and len(pts) > 3:
        return pts[:-1]
    if entity.geometry.get("closed"):
        return pts
    if gap_tolerance > 0 and math.dist(pts[0], pts[-1]) <= gap_tolerance:
        return pts
    return None


def _safe_polygon(points: Sequence[tuple[float, float]]) -> Polygon | None:
    polygon = Polygon(points)
    if not polygon.is_valid:
        polygon = polygon.buffer(0)
        if isinstance(polygon, MultiPolygon):
            polygon = max(polygon.geoms, key=lambda g: g.area)
    if polygon.is_empty or polygon.area <= 0 or not isinstance(polygon, Polygon):
        return None
    return polygon


def _snap_nodes(points: np.ndarray, tolerance: float) -> tuple[np.ndarray, np.ndarray]:
    """Cluster points closer than ``tolerance``. Returns (node_index_per_point, node_coords)."""
    count = len(points)
    parent = list(range(count))

    def find(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for a, b in cKDTree(points).query_pairs(tolerance):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    roots = np.array([find(i) for i in range(count)])
    unique, node_of_point = np.unique(roots, return_inverse=True)
    coords = np.array([points[roots == r].mean(axis=0) for r in unique])
    return node_of_point, coords


# --------------------------------------------------------------------------- #
# 4.2 Columns
# --------------------------------------------------------------------------- #


def _rectangle_metrics(polygon: Polygon, cfg: SpatialConfig) -> tuple[float, float, float] | None:
    """(edge1, edge2, rotation_deg) if ``polygon`` is a rectangle, else ``None``."""
    rect = polygon.minimum_rotated_rectangle
    if rect.area <= 0 or polygon.area / rect.area < cfg.rectangle_area_ratio:
        return None
    c = list(rect.exterior.coords)
    e1 = math.dist(c[0], c[1])
    e2 = math.dist(c[1], c[2])
    if e1 <= 0 or e2 <= 0:
        return None
    rotation = math.degrees(math.atan2(c[1][1] - c[0][1], c[1][0] - c[0][0])) % 180.0
    return e1, e2, rotation


def _column_from_polygon(
    polygon: Polygon, entity_ids: list[UUID], source: str, cfg: SpatialConfig
) -> ColumnFootprint | None:
    metrics = _rectangle_metrics(polygon, cfg)
    if metrics is None:
        return None
    width, depth, rotation = metrics
    if not (cfg.column_min_side_m <= width <= cfg.column_max_side_m):
        return None
    if not (cfg.column_min_side_m <= depth <= cfg.column_max_side_m):
        return None
    aspect = width / depth
    if not (cfg.column_min_aspect <= aspect <= cfg.column_max_aspect):
        return None
    centroid = polygon.centroid
    return ColumnFootprint(
        id=uuid4(),
        entity_ids=entity_ids,
        centroid=[float(centroid.x), float(centroid.y)],
        bbox=[float(v) for v in polygon.bounds],
        width_m=width,
        depth_m=depth,
        aspect_ratio=aspect,
        rotation_deg=rotation,
        source=source,
    )


def _detect_columns(
    entities: Sequence[RawEntity],
    segments: list[LineSegment],
    cfg: SpatialConfig,
    consumed: set[UUID],
    warnings: list[str],
) -> list[ColumnFootprint]:
    columns: list[ColumnFootprint] = []

    for entity in entities:
        points = _closed_polygon_points(entity)
        if points is None or len(points) != 4:
            continue
        polygon = _safe_polygon(points)
        if polygon is None:
            warnings.append(f"closed polyline {entity.source_ref} has invalid geometry and was ignored")
            continue
        column = _column_from_polygon(polygon, [entity.id], "polyline", cfg)
        if column:
            columns.append(column)
            consumed.add(entity.id)

    line_segments = [
        s for s in segments
        if not s.in_closed_polyline
        and cfg.column_min_side_m * 0.9 <= s.length <= cfg.column_max_side_m * 1.1
        and s.entity_id not in consumed
    ]
    columns.extend(_detect_line_rectangles(line_segments, cfg, consumed))
    return columns


def _detect_line_rectangles(
    lines: list[LineSegment], cfg: SpatialConfig, consumed: set[UUID]
) -> list[ColumnFootprint]:
    if len(lines) < 4:
        return []
    endpoints = np.array([[s.x0, s.y0] for s in lines] + [[s.x1, s.y1] for s in lines])
    node_of_point, coords = _snap_nodes(endpoints, cfg.node_snap_tolerance_m)
    count = len(lines)
    ends = [(int(node_of_point[i]), int(node_of_point[i + count])) for i in range(count)]

    adjacency: dict[int, list[int]] = {}
    for index, (a, b) in enumerate(ends):
        if a == b:
            continue
        adjacency.setdefault(a, []).append(index)
        adjacency.setdefault(b, []).append(index)

    def other(line: int, node: int) -> int:
        a, b = ends[line]
        return b if a == node else a

    found: list[ColumnFootprint] = []
    seen: set[frozenset[int]] = set()
    for a in range(count):
        n0, n1 = ends[a]
        if n0 == n1:
            continue
        for b in adjacency.get(n1, []):
            if b == a:
                continue
            n2 = other(b, n1)
            for c in adjacency.get(n2, []):
                if c in (a, b):
                    continue
                n3 = other(c, n2)
                for d in adjacency.get(n3, []):
                    if d in (a, b, c) or other(d, n3) != n0:
                        continue
                    if len({n0, n1, n2, n3}) != 4:
                        continue
                    key = frozenset((a, b, c, d))
                    if key in seen:
                        continue
                    seen.add(key)
                    polygon = Polygon([coords[n0], coords[n1], coords[n2], coords[n3]])
                    if not polygon.is_valid:
                        continue
                    ids = list(dict.fromkeys(lines[i].entity_id for i in (a, b, c, d)))
                    column = _column_from_polygon(polygon, ids, "line_group", cfg)
                    if column and not any(i in consumed for i in ids):
                        found.append(column)
                        consumed.update(ids)
    return found


# --------------------------------------------------------------------------- #
# 4.1 Wall pairs
# --------------------------------------------------------------------------- #


def _used_overlap(used: list[tuple[float, float]], lo: float, hi: float) -> float:
    covered = 0.0
    for u_lo, u_hi in used:
        covered += max(0.0, min(hi, u_hi) - max(lo, u_lo))
    return covered / (hi - lo) if hi > lo else 1.0


def _detect_wall_pairs(
    segments: list[LineSegment], cfg: SpatialConfig, consumed: set[UUID]
) -> list[WallPair]:
    candidates = [
        s for s in segments
        if s.entity_id not in consumed and s.length >= cfg.min_wall_segment_m
    ]
    if len(candidates) < 2:
        return []

    sample_points: list[tuple[float, float]] = []
    sample_owner: list[int] = []
    for index, s in enumerate(candidates):
        n = min(50, max(2, int(s.length / 0.5) + 2))
        for t in np.linspace(0.0, 1.0, n):
            sample_points.append((s.x0 + t * (s.x1 - s.x0), s.y0 + t * (s.y1 - s.y0)))
            sample_owner.append(index)
    owner = np.array(sample_owner)
    tree = cKDTree(np.array(sample_points))

    pairs: set[tuple[int, int]] = set()
    for index, s in enumerate(candidates):
        probe = [
            (s.x0 + t * (s.x1 - s.x0), s.y0 + t * (s.y1 - s.y0))
            for t in np.linspace(0.0, 1.0, min(50, max(2, int(s.length / 0.5) + 2)))
        ]
        for hits in tree.query_ball_point(probe, r=cfg.max_wall_thickness_m):
            for other in set(owner[hits].tolist()):
                if other > index:
                    pairs.add((index, other))

    sin_tol = math.sin(math.radians(cfg.parallel_tolerance_deg))
    evaluated = []
    for i, j in pairs:
        evaluation = _evaluate_pair(candidates[i], candidates[j], sin_tol, cfg)
        if evaluation:
            evaluated.append((i, j, evaluation))
    evaluated.sort(key=lambda item: (item[2]["gap"], -item[2]["overlap"]))

    used: dict[int, list[tuple[float, float]]] = {}
    wall_pairs: list[WallPair] = []
    for i, j, ev in evaluated:
        a_lo, a_hi = ev["frac_a"]
        b_lo, b_hi = ev["frac_b"]
        if _used_overlap(used.get(i, []), a_lo, a_hi) > cfg.max_reuse_overlap:
            continue
        if _used_overlap(used.get(j, []), b_lo, b_hi) > cfg.max_reuse_overlap:
            continue
        used.setdefault(i, []).append((a_lo, a_hi))
        used.setdefault(j, []).append((b_lo, b_hi))
        a, b = candidates[i], candidates[j]
        midline: LineString = ev["midline"]
        wall_pairs.append(
            WallPair(
                id=uuid4(),
                entity_ids=[a.entity_id, b.entity_id],
                thickness_m=ev["gap"],
                midline=[[float(x), float(y)] for x, y in midline.coords],
                length_m=float(midline.length),
                overlap_ratio=ev["ratio"],
                angle_deg=a.angle_deg,
            )
        )
        consumed.update((a.entity_id, b.entity_id))
    return wall_pairs


def _evaluate_pair(a: LineSegment, b: LineSegment, sin_tol: float, cfg: SpatialConfig) -> dict | None:
    ux, uy = a.direction
    vx, vy = b.direction
    if abs(ux * vy - uy * vx) > sin_tol:
        return None

    nx, ny = -uy, ux
    t0 = (b.x0 - a.x0) * ux + (b.y0 - a.y0) * uy
    t1 = (b.x1 - a.x0) * ux + (b.y1 - a.y0) * uy
    d0 = (b.x0 - a.x0) * nx + (b.y0 - a.y0) * ny
    d1 = (b.x1 - a.x0) * nx + (b.y1 - a.y0) * ny
    if abs(t1 - t0) < 1e-12:
        return None

    lo = max(0.0, min(t0, t1))
    hi = min(a.length, max(t0, t1))
    overlap = hi - lo
    if overlap <= 0:
        return None
    ratio = overlap / min(a.length, b.length)
    if ratio < cfg.min_overlap_ratio:
        return None

    def offset_at(t: float) -> float:
        return d0 + (t - t0) * (d1 - d0) / (t1 - t0)

    d_lo, d_hi = offset_at(lo), offset_at(hi)
    gap = abs((d_lo + d_hi) / 2)
    if not (cfg.min_wall_thickness_m <= gap <= cfg.max_wall_thickness_m):
        return None
    if (d_lo > 0) != (d_hi > 0) and min(abs(d_lo), abs(d_hi)) > 1e-9:
        return None  # lines cross each other: not the two faces of one wall

    midline = LineString(
        [
            (a.x0 + lo * ux + nx * d_lo / 2, a.y0 + lo * uy + ny * d_lo / 2),
            (a.x0 + hi * ux + nx * d_hi / 2, a.y0 + hi * uy + ny * d_hi / 2),
        ]
    )
    s_lo, s_hi = sorted(((lo - t0) / (t1 - t0), (hi - t0) / (t1 - t0)))
    return {
        "gap": gap,
        "overlap": overlap,
        "ratio": ratio,
        "midline": midline,
        "frac_a": (lo / a.length, hi / a.length),
        "frac_b": (max(0.0, s_lo), min(1.0, s_hi)),
    }


# --------------------------------------------------------------------------- #
# 4.3 Grid lines
# --------------------------------------------------------------------------- #


def _detect_grid_lines(
    segments: list[LineSegment],
    texts: list[_Text],
    extent: tuple[float, float, float, float] | None,
    cfg: SpatialConfig,
    consumed: set[UUID],
) -> list[GridLine]:
    if extent is None:
        return []
    width, height = extent[2] - extent[0], extent[3] - extent[1]
    if width <= 0 and height <= 0:
        return []

    tolerance = cfg.grid_orthogonal_tolerance_deg
    horizontal: list[LineSegment] = []
    vertical: list[LineSegment] = []
    for s in segments:
        if s.entity_id in consumed or s.in_closed_polyline:
            continue
        angle = s.angle_deg
        if angle <= tolerance or angle >= 180.0 - tolerance:
            horizontal.append(s)
        elif abs(angle - 90.0) <= tolerance:
            vertical.append(s)

    max_gap = max(0.25, 0.01 * max(width, height))
    grids: list[GridLine] = []
    for orientation, group, span_extent in (
        ("horizontal", horizontal, width),
        ("vertical", vertical, height),
    ):
        if span_extent <= 0:
            continue
        grids.extend(
            _merge_grid_group(orientation, group, span_extent, max_gap, cfg)
        )

    _assign_grid_labels(grids, texts, max(1.5, 0.03 * max(width, height)), consumed)
    for grid in grids:
        consumed.update(grid.entity_ids)
    grids.sort(key=lambda g: (g.orientation, g.position_m))
    return grids


def _merge_grid_group(
    orientation: str,
    group: list[LineSegment],
    span_extent: float,
    max_gap: float,
    cfg: SpatialConfig,
) -> list[GridLine]:
    def position(s: LineSegment) -> float:
        return (s.y0 + s.y1) / 2 if orientation == "horizontal" else (s.x0 + s.x1) / 2

    def interval(s: LineSegment) -> tuple[float, float]:
        a, b = (s.x0, s.x1) if orientation == "horizontal" else (s.y0, s.y1)
        return min(a, b), max(a, b)

    ordered = sorted(group, key=position)
    clusters: list[list[LineSegment]] = []
    for s in ordered:
        if clusters and position(s) - position(clusters[-1][-1]) <= cfg.grid_position_tolerance_m:
            clusters[-1].append(s)
        else:
            clusters.append([s])

    grids: list[GridLine] = []
    for cluster in clusters:
        cluster.sort(key=lambda s: interval(s)[0])
        runs: list[list[LineSegment]] = [[cluster[0]]]
        run_end = interval(cluster[0])[1]
        for s in cluster[1:]:
            lo, hi = interval(s)
            if lo - run_end <= max_gap:
                runs[-1].append(s)
                run_end = max(run_end, hi)
            else:
                runs.append([s])
                run_end = hi
        for run in runs:
            start = min(interval(s)[0] for s in run)
            end = max(interval(s)[1] for s in run)
            if end - start >= cfg.grid_min_span_fraction * span_extent:
                grids.append(
                    GridLine(
                        id=uuid4(),
                        entity_ids=list(dict.fromkeys(s.entity_id for s in run)),
                        orientation=orientation,
                        position_m=float(np.mean([position(s) for s in run])),
                        start_m=float(start),
                        end_m=float(end),
                    )
                )
    return grids


def _assign_grid_labels(
    grids: list[GridLine], texts: list[_Text], radius: float, consumed: set[UUID]
) -> None:
    label_texts = [t for t in texts if _GRID_LABEL.match(t.text)]
    candidates: list[tuple[float, int, int]] = []
    for g_index, grid in enumerate(grids):
        if grid.orientation == "horizontal":
            ends = [(grid.start_m, grid.position_m), (grid.end_m, grid.position_m)]
        else:
            ends = [(grid.position_m, grid.start_m), (grid.position_m, grid.end_m)]
        for t_index, text in enumerate(label_texts):
            distance = min(math.dist(end, (text.x, text.y)) for end in ends)
            if distance <= radius:
                candidates.append((distance, g_index, t_index))

    candidates.sort()
    assigned_grids: set[int] = set()
    assigned_texts: set[int] = set()
    for _, g_index, t_index in candidates:
        if g_index in assigned_grids or t_index in assigned_texts:
            continue
        assigned_grids.add(g_index)
        assigned_texts.add(t_index)
        grids[g_index].label = label_texts[t_index].text
        grids[g_index].label_entity_id = label_texts[t_index].entity_id
        consumed.add(label_texts[t_index].entity_id)


# --------------------------------------------------------------------------- #
# 4.4 Rooms
# --------------------------------------------------------------------------- #


def _iou(a: Polygon, b: Polygon) -> float:
    union = a.union(b).area
    return a.intersection(b).area / union if union > 0 else 0.0


def _wall_union(wall_pairs: list[WallPair], gap: float):
    if not wall_pairs:
        return None
    shapes = [
        LineString(wp.midline).buffer(wp.thickness_m / 2, cap_style="square")
        for wp in wall_pairs
    ]
    merged = unary_union(shapes)
    closing = gap / 2
    return merged.buffer(closing, join_style="mitre").buffer(-closing, join_style="mitre")


def _polygons_of(geometry) -> list[Polygon]:
    if geometry is None or geometry.is_empty:
        return []
    if isinstance(geometry, Polygon):
        return [geometry]
    return [g for g in getattr(geometry, "geoms", []) if isinstance(g, Polygon)]


def _detect_rooms(
    entities: Sequence[RawEntity],
    segments: list[LineSegment],
    texts: list[_Text],
    wall_pairs: list[WallPair],
    cfg: SpatialConfig,
    consumed: set[UUID],
    warnings: list[str],
) -> tuple[list[RoomBoundary], list[_Candidate]]:
    candidates: list[_Candidate] = []

    # (a) closed polylines and (b) open polylines whose ends meet within the gap tolerance
    for entity in entities:
        if entity.id in consumed:
            continue
        points = _closed_polygon_points(entity, cfg.room_gap_tolerance_m)
        if points is None:
            continue
        polygon = _safe_polygon(points)
        if polygon is None:
            warnings.append(f"polyline {entity.source_ref} does not form a valid area and was ignored")
            continue
        is_closed = bool(entity.geometry.get("closed")) or math.dist(points[0], points[-1]) < 1e-9
        candidates.append(
            _Candidate(polygon, [entity.id], "closed_polyline" if is_closed else "gap_closed_polyline")
        )

    # (c) voids enclosed by wall pairs
    union = _wall_union(wall_pairs, cfg.room_gap_tolerance_m)
    wall_shapes = [
        LineString(wp.midline).buffer(wp.thickness_m / 2 + 0.05, cap_style="square")
        for wp in wall_pairs
    ]
    for polygon in _polygons_of(union):
        for interior in polygon.interiors:
            room = Polygon(interior)
            if room.area < cfg.room_sliver_area_m2:
                continue
            ids: list[UUID] = []
            for wp, shape in zip(wall_pairs, wall_shapes):
                if shape.intersects(room):
                    ids.extend(wp.entity_ids)
            candidates.append(_Candidate(room, list(dict.fromkeys(ids)), "wall_pairs"))

    # (d) loops of remaining line work, closing gaps up to the tolerance
    candidates.extend(_line_loops(segments, consumed, cfg))

    rooms: list[RoomBoundary] = []
    kept: list[_Candidate] = []
    used_labels: set[UUID] = set()
    for candidate in candidates:
        polygon = candidate.polygon
        if polygon.area < cfg.room_sliver_area_m2:
            continue
        if any(_iou(polygon, other.polygon) > cfg.room_duplicate_iou for other in kept):
            continue
        kept.append(candidate)
        label, label_id = _room_label(polygon, texts, used_labels)
        if label_id:
            used_labels.add(label_id)
            consumed.add(label_id)
        area = float(polygon.area)
        suspicious = area < cfg.room_min_area_m2 or area > cfg.room_max_area_m2
        if suspicious:
            warnings.append(
                f"suspicious room{f' {label!r}' if label else ''}: area {area:.2f} m2 is outside "
                f"{cfg.room_min_area_m2:g}-{cfg.room_max_area_m2:g} m2"
            )
        consumed.update(candidate.entity_ids)
        rooms.append(
            RoomBoundary(
                id=uuid4(),
                entity_ids=candidate.entity_ids,
                polygon=_ring(polygon),
                area_m2=area,
                label=label,
                source=candidate.source,
                suspicious=suspicious,
            )
        )
    return rooms, kept


def _line_loops(
    segments: list[LineSegment], consumed: set[UUID], cfg: SpatialConfig
) -> list[_Candidate]:
    free = [s for s in segments if s.entity_id not in consumed and not s.in_closed_polyline]
    if len(free) < 3:
        return []

    endpoints = np.array([[s.x0, s.y0] for s in free] + [[s.x1, s.y1] for s in free])
    node_of_point, coords = _snap_nodes(endpoints, cfg.room_gap_tolerance_m)
    count = len(free)
    lines: list[LineString] = []
    owners: list[UUID] = []
    for index, s in enumerate(free):
        a, b = int(node_of_point[index]), int(node_of_point[index + count])
        if a == b:
            continue
        lines.append(LineString([coords[a], coords[b]]))
        owners.append(s.entity_id)
    if len(lines) < 3:
        return []

    faces = list(polygonize(unary_union(lines)))
    if not faces:
        return []
    midpoints = [line.interpolate(0.5, normalized=True) for line in lines]
    tree = STRtree(midpoints)
    candidates: list[_Candidate] = []
    for face in faces:
        buffered = face.exterior.buffer(cfg.room_gap_tolerance_m * 1.5)
        hits = tree.query(buffered, predicate="contains")
        ids = list(dict.fromkeys(owners[int(i)] for i in hits))
        candidates.append(_Candidate(face, ids, "line_loop"))
    return candidates


def _room_label(
    polygon: Polygon, texts: list[_Text], used: set[UUID]
) -> tuple[str | None, UUID | None]:
    anchor = polygon.representative_point()
    best: tuple[float, _Text] | None = None
    for text in texts:
        if text.entity_id in used or not _HAS_LETTER.search(text.text):
            continue
        if _GRID_LABEL.match(text.text):
            continue
        point = Point(text.x, text.y)
        if not polygon.contains(point):
            continue
        distance = point.distance(anchor)
        if best is None or distance < best[0]:
            best = (distance, text)
    if best is None:
        return None, None
    return best[1].text, best[1].entity_id


# --------------------------------------------------------------------------- #
# 4.5 Slab
# --------------------------------------------------------------------------- #


def _detect_slab(
    entities: Sequence[RawEntity],
    room_candidates: list[_Candidate],
    wall_pairs: list[WallPair],
    columns: list[ColumnFootprint],
    level: str,
    level_assumed: bool,
    consumed: set[UUID],
    warnings: list[str],
) -> list[SlabBoundary]:
    column_ids = {i for c in columns for i in c.entity_ids}
    candidates: list[_Candidate] = list(room_candidates)

    for entity in entities:
        if entity.id in column_ids:
            continue
        points = _closed_polygon_points(entity)
        if points is None:
            continue
        polygon = _safe_polygon(points)
        if polygon is not None:
            candidates.append(_Candidate(polygon, [entity.id], "closed_polyline"))

    for polygon in _polygons_of(_wall_union(wall_pairs, SpatialConfig().room_gap_tolerance_m)):
        outline = Polygon(polygon.exterior)
        ids = list(dict.fromkeys(i for wp in wall_pairs for i in wp.entity_ids))
        candidates.append(_Candidate(outline, ids, "wall_outline"))

    if not candidates:
        warnings.append("no closed boundary found; slab boundary not generated")
        return []

    largest = max(candidates, key=lambda c: c.polygon.area)
    if level_assumed:
        warnings.append(
            f"no level context supplied; slab taken from the largest closed boundary on sheet '{level}'"
        )
    consumed.update(largest.entity_ids)
    return [
        SlabBoundary(
            id=uuid4(),
            entity_ids=largest.entity_ids,
            polygon=_ring(largest.polygon),
            area_m2=float(largest.polygon.area),
            level=level,
            source=largest.source,
        )
    ]
