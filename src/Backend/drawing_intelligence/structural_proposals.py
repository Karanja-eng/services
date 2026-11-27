"""
Structural proposal generator.
Derives column positions, beam paths, slab boundaries, and support locations
from a reviewed SpatialDocument.  Rule-based, deterministic — no AI / ML.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from .spatial import SpatialDocument, Wall, Room, Column, StructuralGrid

# ---------------------------------------------------------------------------
# Data types
# ---------------------------------------------------------------------------

@dataclass
class ProposedColumn:
    id: str
    position: tuple[float, float]
    source: str             # 'junction' | 'grid-intersection' | 'explicit'
    evidence: list[str] = field(default_factory=list)
    width: float = 0.3
    depth: float = 0.3


@dataclass
class ProposedBeam:
    id: str
    start: tuple[float, float]
    end:   tuple[float, float]
    source: str             # 'grid-line' | 'wall-centreline' | 'room-span'
    evidence: list[str] = field(default_factory=list)
    width: float = 0.3
    depth: float = 0.5


@dataclass
class ProposedSlab:
    id: str
    boundary: list[tuple[float, float]]
    area: float
    source_room_id: str = ""
    evidence: list[str] = field(default_factory=list)
    thickness: float = 0.2


@dataclass
class ProposedSupport:
    id: str
    node_id: str
    kind: str              # 'fixed' | 'pinned' | 'roller'
    evidence: list[str] = field(default_factory=list)


@dataclass
class StructuralProposalDocument:
    columns: list[ProposedColumn]
    beams: list[ProposedBeam]
    slabs: list[ProposedSlab]
    supports: list[ProposedSupport]
    assumptions: list[str]
    warnings: list[str]
    metadata: dict[str, Any] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def _dist(a: tuple, b: tuple) -> float:
    return math.hypot(b[0] - a[0], b[1] - a[1])


def _near(a: tuple, b: tuple, tol: float = 0.3) -> bool:
    return _dist(a, b) < tol


def _seg_endpoints(wall: Wall):
    return wall.start, wall.end


def _wall_junctions(walls: list[Wall], tol: float = 0.5) -> list[tuple[float, float]]:
    """
    Return points where ≥ 2 walls meet end-to-end (T/L/X junctions).
    Columns are assumed at every junction of structural walls.
    """
    endpoints: list[tuple[float, float]] = []
    for w in walls:
        endpoints.append(w.start)
        endpoints.append(w.end)

    junctions: list[tuple[float, float]] = []
    n = len(endpoints)
    hit_count: list[int] = [0] * n
    for i in range(n):
        for j in range(i + 1, n):
            if _near(endpoints[i], endpoints[j], tol):
                hit_count[i] += 1
                hit_count[j] += 1
    for i, (pt, cnt) in enumerate(zip(endpoints, hit_count)):
        if cnt >= 1:            # touched by another wall endpoint
            # deduplicate
            if not any(_near(pt, j, tol) for j in junctions):
                junctions.append(pt)
    return junctions


def _snap_to_existing(pt: tuple, existing: list[tuple], tol: float = 0.3) -> bool:
    return any(_near(pt, e, tol) for e in existing)


# ---------------------------------------------------------------------------
# Column proposals
# ---------------------------------------------------------------------------

def _propose_columns(spatial: SpatialDocument) -> list[ProposedColumn]:
    cols: list[ProposedColumn] = []
    taken: list[tuple] = []

    # 1. Explicitly detected columns from classifier / spatial pass
    for c in spatial.columns:
        cols.append(ProposedColumn(
            id=f"PC{len(cols):04d}",
            position=c.position,
            source="explicit",
            evidence=["column detected in drawing (layer/block name match)"],
            width=c.width, depth=c.depth,
        ))
        taken.append(c.position)

    # 2. Structural wall junctions
    struct_walls = [w for w in spatial.walls if w.is_structural]
    all_walls = spatial.walls
    junctions = _wall_junctions(struct_walls or all_walls, tol=0.5)
    for jx, jy in junctions:
        pt = (jx, jy)
        if not _snap_to_existing(pt, taken):
            cols.append(ProposedColumn(
                id=f"PC{len(cols):04d}",
                position=pt,
                source="junction",
                evidence=["wall junction with ≥2 incoming walls → column assumed"],
            ))
            taken.append(pt)

    # 3. Grid intersections (if grid detected)
    if spatial.grid:
        for x in spatial.grid.x_lines:
            for y in spatial.grid.y_lines:
                pt = (x, y)
                if not _snap_to_existing(pt, taken, tol=0.4):
                    cols.append(ProposedColumn(
                        id=f"PC{len(cols):04d}",
                        position=pt,
                        source="grid-intersection",
                        evidence=["structural grid intersection → column assumed"],
                    ))
                    taken.append(pt)

    return cols


# ---------------------------------------------------------------------------
# Beam proposals
# ---------------------------------------------------------------------------

def _propose_beams(spatial: SpatialDocument,
                    columns: list[ProposedColumn]) -> list[ProposedBeam]:
    beams: list[ProposedBeam] = []
    col_pts = [c.position for c in columns]

    def add_beam(start, end, source, evidence):
        beams.append(ProposedBeam(
            id=f"PB{len(beams):04d}",
            start=start, end=end, source=source, evidence=evidence,
        ))

    # 1. Connect adjacent columns along structural wall centre-lines
    struct_walls = [w for w in spatial.walls if w.is_structural] or spatial.walls
    for w in struct_walls:
        # find columns on or near this wall
        nearby = []
        for c in columns:
            pt = c.position
            # project onto wall segment
            dx, dy = w.end[0] - w.start[0], w.end[1] - w.start[1]
            L2 = dx * dx + dy * dy
            if L2 < 1e-9:
                continue
            t = max(0.0, min(1.0, ((pt[0] - w.start[0]) * dx +
                                    (pt[1] - w.start[1]) * dy) / L2))
            proj = (w.start[0] + t * dx, w.start[1] + t * dy)
            if _dist(pt, proj) < 0.6:
                nearby.append((t, c))
        nearby.sort(key=lambda x: x[0])
        for i in range(len(nearby) - 1):
            _, ca = nearby[i]
            _, cb = nearby[i + 1]
            add_beam(ca.position, cb.position, "wall-centreline",
                     [f"beam along structural wall W between columns {ca.id} and {cb.id}"])

    # 2. Grid-line beams
    if spatial.grid:
        # horizontal beams along x_lines connecting column pairs
        for y in spatial.grid.y_lines:
            on_line = sorted(
                [c for c in columns if abs(c.position[1] - y) < 0.4],
                key=lambda c: c.position[0],
            )
            for i in range(len(on_line) - 1):
                ca, cb = on_line[i], on_line[i + 1]
                add_beam(ca.position, cb.position, "grid-line",
                         [f"grid beam at y={y:.2f}m between {ca.id} and {cb.id}"])
        for x in spatial.grid.x_lines:
            on_line = sorted(
                [c for c in columns if abs(c.position[0] - x) < 0.4],
                key=lambda c: c.position[1],
            )
            for i in range(len(on_line) - 1):
                ca, cb = on_line[i], on_line[i + 1]
                add_beam(ca.position, cb.position, "grid-line",
                         [f"grid beam at x={x:.2f}m between {ca.id} and {cb.id}"])

    return beams


# ---------------------------------------------------------------------------
# Slab proposals
# ---------------------------------------------------------------------------

def _propose_slabs(spatial: SpatialDocument) -> list[ProposedSlab]:
    slabs: list[ProposedSlab] = []
    for room in spatial.rooms:
        if room.area < 1.0:        # ignore tiny regions
            continue
        slabs.append(ProposedSlab(
            id=f"PS{len(slabs):04d}",
            boundary=room.boundary,
            area=room.area,
            source_room_id=room.id,
            evidence=[f"slab over room '{room.label or room.id}', area={room.area:.2f} m²"],
        ))
    return slabs


# ---------------------------------------------------------------------------
# Support proposals
# ---------------------------------------------------------------------------

def _propose_supports(columns: list[ProposedColumn]) -> list[ProposedSupport]:
    """
    Ground-floor columns without a slab beneath → fixed supports.
    (Requires storey info not yet available; assume all proposed columns
    are at ground level for now → all fixed.)
    """
    return [
        ProposedSupport(
            id=f"PP{i:04d}",
            node_id=col.id,
            kind="fixed",
            evidence=["all column bases assumed fixed pending storey configuration"],
        )
        for i, col in enumerate(columns)
    ]


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def generate_proposals(spatial: SpatialDocument) -> StructuralProposalDocument:
    """
    From a SpatialDocument produce a StructuralProposalDocument.
    All logic is deterministic and rule-based.
    """
    assumptions = [
        "Column thickness threshold for 'structural' classification: > 150 mm.",
        "Columns placed at every wall junction of structural walls.",
        "Columns placed at every structural grid intersection if grid is detected.",
        "Beams run along structural wall centre-lines connecting detected columns.",
        "Slabs assumed over every enclosed room with area ≥ 1 m².",
        "All column bases assumed fixed supports (review required when storey data available).",
        "Wall thickness > 150 mm → structural; ≤ 150 mm → partition.",
        "No live/dead loads assigned here; load cases must be specified by engineer.",
    ]
    warnings = list(spatial.warnings)

    columns = _propose_columns(spatial)
    beams = _propose_beams(spatial, columns)
    slabs = _propose_slabs(spatial)
    supports = _propose_supports(columns)

    if not columns:
        warnings.append("No columns proposed — drawing may lack structural layer naming or wall junctions.")
    if not beams:
        warnings.append("No beams proposed — no structural wall connections or grid found.")

    return StructuralProposalDocument(
        columns=columns,
        beams=beams,
        slabs=slabs,
        supports=supports,
        assumptions=assumptions,
        warnings=warnings,
        metadata={
            "column_count": len(columns),
            "beam_count": len(beams),
            "slab_count": len(slabs),
        },
    )
