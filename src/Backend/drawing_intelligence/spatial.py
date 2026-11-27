"""
Spatial interpretation — walls, rooms, openings, structural grid.
Wraps the existing deterministic_cad_extractor (vector) and adds
raster flood-fill room finding inspired by NFE rooms.py (Apache-2.0).
No AI / ML.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from .ingestion import NormalisedDrawingDocument, RawEntity, RawSheet

# ---------------------------------------------------------------------------
# Public data types
# ---------------------------------------------------------------------------

@dataclass
class Wall:
    id: str
    start: tuple[float, float]
    end:   tuple[float, float]
    thickness: float = 0.0
    layer: str = "0"
    is_structural: bool = False


@dataclass
class Room:
    id: str
    boundary: list[tuple[float, float]]
    area: float
    centroid: tuple[float, float]
    label: str = ""


@dataclass
class Opening:
    id: str
    kind: str              # 'door' | 'window'
    position: tuple[float, float]
    width: float
    on_wall_id: str = ""


@dataclass
class StructuralGrid:
    x_lines: list[float]  # column-line x-coords (metres)
    y_lines: list[float]  # beam-line y-coords (metres)
    labels: dict[str, str] = field(default_factory=dict)


@dataclass
class Column:
    id: str
    position: tuple[float, float]
    width: float = 0.3
    depth: float = 0.3


@dataclass
class SpatialDocument:
    walls: list[Wall]
    rooms: list[Room]
    openings: list[Opening]
    columns: list[Column]
    grid: StructuralGrid | None
    warnings: list[str]
    metadata: dict[str, Any] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# Geometry utilities
# ---------------------------------------------------------------------------

def _length(a: tuple, b: tuple) -> float:
    return math.hypot(b[0] - a[0], b[1] - a[1])


def _midpoint(a: tuple, b: tuple) -> tuple[float, float]:
    return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)


def _angle_deg(a: tuple, b: tuple) -> float:
    return math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])) % 180


def _segments_from_sheet(sheet: RawSheet) -> list[tuple]:
    """Extract (x1,y1,x2,y2,layer) for every LINE entity."""
    segs = []
    for ent in sheet.entities:
        if ent.entity_type == "LINE":
            s, e = ent.geometry["start"], ent.geometry["end"]
            segs.append((s[0], s[1], e[0], e[1], ent.layer))
        elif ent.entity_type in ("LWPOLYLINE", "POLYLINE", "PDF_PATH"):
            pts = ent.geometry.get("points", [])
            closed = ent.geometry.get("closed", False)
            loop = pts + [pts[0]] if closed and pts else pts
            for i in range(len(loop) - 1):
                p, q = loop[i], loop[i + 1]
                segs.append((p[0], p[1], q[0], q[1], ent.layer))
    return segs


def _cluster_parallel_pairs(segs: list[tuple], tol_dist: float = 2.0,
                              tol_angle: float = 5.0) -> list[tuple[tuple, tuple]]:
    """Find pairs of parallel, close segments → candidate walls."""
    pairs = []
    n = len(segs)
    for i in range(n):
        x1, y1, x2, y2, la = segs[i]
        ang_i = _angle_deg((x1, y1), (x2, y2))
        for j in range(i + 1, n):
            x3, y3, x4, y4, lb = segs[j]
            ang_j = _angle_deg((x3, y3), (x4, y4))
            if abs(ang_i - ang_j) > tol_angle and abs(abs(ang_i - ang_j) - 180) > tol_angle:
                continue
            # midpoint distance perpendicular to segment
            mid_i = _midpoint((x1, y1), (x2, y2))
            mid_j = _midpoint((x3, y3), (x4, y4))
            dist = _length(mid_i, mid_j)
            if 0.05 < dist < tol_dist:
                pairs.append((segs[i], segs[j]))
    return pairs


def _extract_walls_from_segs(segs: list[tuple],
                               scale: float) -> list[Wall]:
    """Convert raw (pixel/unit) segments to scaled Wall objects."""
    pairs = _cluster_parallel_pairs(segs, tol_dist=0.5 / scale if scale else 0.5)
    walls: list[Wall] = []
    used = set()
    for idx, (s1, s2) in enumerate(pairs):
        x1, y1, x2, y2, la = s1
        x3, y3, x4, y4, lb = s2
        # wall centre-line = average of two midpoints
        c1 = _midpoint((x1 * scale, y1 * scale), (x2 * scale, y2 * scale))
        c2 = _midpoint((x3 * scale, y3 * scale), (x4 * scale, y4 * scale))
        thickness = _length(
            _midpoint((x1 * scale, y1 * scale), (x3 * scale, y3 * scale)),
            _midpoint((x2 * scale, y2 * scale), (x4 * scale, y4 * scale)),
        )
        walls.append(Wall(
            id=f"W{idx:04d}",
            start=(_midpoint((x1 * scale, y1 * scale), (x3 * scale, y3 * scale))),
            end=(_midpoint((x2 * scale, y2 * scale), (x4 * scale, y4 * scale))),
            thickness=round(thickness, 4),
            layer=la,
            is_structural=(thickness > 0.15),  # > 150 mm → assume structural
        ))
    return walls


# ---------------------------------------------------------------------------
# Room finding — raster flood-fill (NFE-inspired, Apache-2.0)
# ---------------------------------------------------------------------------

def _raster_rooms(sheets: list[RawSheet], scale: float,
                   warnings: list[str]) -> list[Room]:
    """
    Rasterise geometry into a PIL image, then use scipy label to find
    enclosed regions.  Adapted from NFE rooms.py (Apache-2.0).
    """
    try:
        import numpy as np
        from PIL import Image, ImageDraw
        from scipy import ndimage
        import contourpy
    except ImportError as exc:
        warnings.append(f"Room flood-fill unavailable ({exc}); skipping.")
        return []

    if not sheets:
        return []
    sheet = sheets[0]

    # Build bounding box
    xs, ys = [], []
    for ent in sheet.entities:
        for key in ("start", "end", "center", "insert"):
            if key in ent.geometry:
                xs.append(ent.geometry[key][0])
                ys.append(ent.geometry[key][1])
        for p in ent.geometry.get("points", []):
            xs.append(p[0]); ys.append(p[1])
    if not xs:
        return []

    xmin, xmax = min(xs), max(xs)
    ymin, ymax = min(ys), max(ys)
    if xmax - xmin < 1e-6 or ymax - ymin < 1e-6:
        return []

    W, H = 1024, 1024
    sx = W / (xmax - xmin)
    sy = H / (ymax - ymin)

    img = Image.new("L", (W, H), 255)
    draw = ImageDraw.Draw(img)

    def tx(x): return int((x - xmin) * sx)
    def ty(y): return H - 1 - int((y - ymin) * sy)

    for ent in sheet.entities:
        if ent.entity_type == "LINE":
            s, e = ent.geometry["start"], ent.geometry["end"]
            draw.line([(tx(s[0]), ty(s[1])), (tx(e[0]), ty(e[1]))], fill=0, width=2)
        elif ent.entity_type in ("LWPOLYLINE", "POLYLINE", "PDF_PATH"):
            pts = ent.geometry.get("points", [])
            if len(pts) >= 2:
                pix = [(tx(p[0]), ty(p[1])) for p in pts]
                draw.line(pix, fill=0, width=2)
                if ent.geometry.get("closed"):
                    draw.line([pix[-1], pix[0]], fill=0, width=2)

    arr = np.array(img) < 128  # True where lines exist
    filled = ndimage.binary_fill_holes(arr)
    region_map, n_labels = ndimage.label(filled & ~arr)

    rooms: list[Room] = []
    for lbl in range(1, n_labels + 1):
        mask = region_map == lbl
        area_px = int(mask.sum())
        if area_px < 200:          # ignore tiny fragments
            continue
        ys_px, xs_px = np.where(mask)
        # centroid in drawing coords
        cx = float(xs_px.mean()) / sx + xmin
        cy = float(H - 1 - ys_px.mean()) / sy + ymin
        area_m2 = area_px / (sx * sy) * scale * scale
        # simple convex hull as boundary
        from scipy.spatial import ConvexHull
        pts_arr = np.column_stack([xs_px, ys_px])
        try:
            hull = ConvexHull(pts_arr)
            boundary = [
                (float(pts_arr[v, 0]) / sx + xmin,
                 float(H - 1 - pts_arr[v, 1]) / sy + ymin)
                for v in hull.vertices
            ]
        except Exception:
            boundary = [(cx, cy)]
        rooms.append(Room(
            id=f"R{len(rooms):04d}",
            boundary=boundary,
            area=round(area_m2, 3),
            centroid=(round(cx * scale, 4), round(cy * scale, 4)),
        ))
    return rooms


# ---------------------------------------------------------------------------
# Grid detection
# ---------------------------------------------------------------------------

def _detect_grid(segs: list[tuple], scale: float,
                  tol: float = 0.1) -> StructuralGrid | None:
    """
    Detect regularly-spaced long horizontal / vertical lines → structural grid.
    """
    h_xs, v_ys = [], []
    for x1, y1, x2, y2, la in segs:
        L = _length((x1, y1), (x2, y2))
        if L < 1.0 / scale:        # ignore very short segments
            continue
        angle = _angle_deg((x1, y1), (x2, y2))
        if angle < 5 or angle > 175:            # horizontal
            h_xs.append(y1 * scale)
        elif 85 < angle < 95:                   # vertical
            v_ys.append(x1 * scale)

    def cluster(vals: list[float]) -> list[float]:
        vals = sorted(set(round(v, 2) for v in vals))
        if not vals:
            return []
        clusters, cur = [vals[0]], vals[0]
        for v in vals[1:]:
            if v - cur > tol:
                clusters.append(v); cur = v
        return clusters

    x_lines = cluster(h_xs)
    y_lines = cluster(v_ys)
    if len(x_lines) < 2 and len(y_lines) < 2:
        return None
    return StructuralGrid(x_lines=x_lines, y_lines=y_lines)


# ---------------------------------------------------------------------------
# Column detection
# ---------------------------------------------------------------------------

def _detect_columns(sheets: list[RawSheet], scale: float) -> list[Column]:
    """
    Columns: closed rectangular or circular entities on structural-looking layers.
    """
    cols: list[Column] = []
    structural_layers = {"column", "col", "pillar", "str", "structural", "s1", "s2"}
    for sheet in sheets:
        for ent in sheet.entities:
            lname = ent.layer.lower()
            if not any(s in lname for s in structural_layers):
                continue
            if ent.entity_type == "CIRCLE":
                c = ent.geometry["center"]
                r = ent.geometry["radius"] * scale
                cols.append(Column(
                    id=f"C{len(cols):04d}",
                    position=(c[0] * scale, c[1] * scale),
                    width=r * 2, depth=r * 2,
                ))
            elif ent.entity_type in ("LWPOLYLINE", "POLYLINE"):
                if ent.geometry.get("closed"):
                    pts = ent.geometry["points"]
                    if 3 <= len(pts) <= 6:
                        cx = sum(p[0] for p in pts) / len(pts) * scale
                        cy = sum(p[1] for p in pts) / len(pts) * scale
                        w = max(abs(p[0] - pts[0][0]) for p in pts) * scale or 0.3
                        d = max(abs(p[1] - pts[0][1]) for p in pts) * scale or 0.3
                        cols.append(Column(
                            id=f"C{len(cols):04d}",
                            position=(cx, cy),
                            width=round(w, 4), depth=round(d, 4),
                        ))
    return cols


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def interpret_spatial(doc: NormalisedDrawingDocument) -> SpatialDocument:
    """
    Run wall, room, column and grid detection on a NormalisedDrawingDocument.
    Returns a SpatialDocument with all findings and provenance warnings.
    """
    warnings: list[str] = list(doc.warnings)
    scale = doc.units_report.to_m

    all_segs: list[tuple] = []
    for sheet in doc.sheets:
        all_segs.extend(_segments_from_sheet(sheet))

    walls = _extract_walls_from_segs(all_segs, scale)
    rooms = _raster_rooms(doc.sheets, scale, warnings)
    columns = _detect_columns(doc.sheets, scale)
    grid = _detect_grid(all_segs, scale)

    # Assign labels from TEXT entities near room centroids
    texts = []
    for sheet in doc.sheets:
        for ent in sheet.entities:
            if ent.entity_type in ("TEXT", "MTEXT"):
                texts.append((ent.geometry.get("insert", [0, 0]),
                               ent.geometry.get("text", "")))

    for room in rooms:
        cx, cy = room.centroid[0] / scale, room.centroid[1] / scale
        best_dist, best_label = float("inf"), ""
        for ins, txt in texts:
            d = _length((cx, cy), (ins[0], ins[1]))
            if d < best_dist:
                best_dist = d
                best_label = txt
        if best_dist < 5.0:
            room.label = best_label

    if not walls:
        warnings.append("No double-line walls detected; plan may use single-line or hatch convention.")
    if not rooms:
        warnings.append("No enclosed rooms found; drawing may be incomplete or use unusual layer naming.")

    return SpatialDocument(
        walls=walls,
        rooms=rooms,
        openings=[],           # opening detection: Phase 2 extension
        columns=columns,
        grid=grid,
        warnings=warnings,
        metadata={
            "segment_count": len(all_segs),
            "wall_count": len(walls),
            "room_count": len(rooms),
            "column_count": len(columns),
        },
    )
