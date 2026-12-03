"""Structural feed: builds the analytical model the solver consumes.

Canonical objects (columns, beams, basement walls), detected storeys and grid
lines go in; an AnalysisModel (nodes, elements, supports, warnings, errors)
comes out. Coordinates are metres, Z-up, X=East, Y=North, ground level Z=0.

Upstream objects are read through duck typing (attribute names, enum names,
or dict keys), so this module does not import contracts.py, spatial.py or
storey_detector.py.
"""

from __future__ import annotations

import math
import uuid
from dataclasses import asdict, dataclass
from enum import Enum
from typing import Any, Optional

DEFAULT_COLUMN_SECTION = "300x300RC"
DEFAULT_BEAM_SECTION = "300x600RC"
DEFAULT_MATERIAL = "concrete"
DEFAULT_STOREY_HEIGHT_M = 3.0
GRID_SNAP_FACTOR = 5.0  # snap radius = merge tolerance x 5
BEAM_TO_COLUMN_WARN_M = 0.050
COLUMN_TO_GRID_WARN_M = 0.100
SINGLE_CONNECTION_FRACTION = 0.30
_LISTED_IDS = 10

MSG_DEFAULT_SECTION = "Default section — engineer must verify"
MSG_DEFAULT_SUPPORT = "Ground floor FIXED support assumed — verify"
MSG_NO_SUPPORTS = "No supports — structure is unrestrained"


# ---------------------------------------------------------------------------
# Data model
# ---------------------------------------------------------------------------


@dataclass
class AnalyticalNode:
    id: str
    x: float  # metres, East
    y: float  # metres, North
    z: float  # metres, Up (Z-up)


@dataclass
class EndReleases:
    # 6 DOF: Fx, Fy, Fz, Mx, My, Mz — True = released (pinned), False = fixed
    fx: bool = False
    fy: bool = False
    fz: bool = False
    mx: bool = False
    my: bool = False
    mz: bool = False


@dataclass
class AnalyticalElement:
    id: str
    node_i: str  # start node id
    node_j: str  # end node id
    element_type: str  # "column", "beam", "brace"
    section_name: str  # e.g. "300x600RC", "UC203x203x46"
    material: str  # "concrete", "steel", "timber"
    local_x_axis: tuple[float, float, float]
    releases_i: EndReleases
    releases_j: EndReleases
    canonical_object_id: Optional[str]  # source canonical object UUID


@dataclass
class Support:
    node_id: str
    # 6 DOF: True = restrained
    Fx: bool = True
    Fy: bool = True
    Fz: bool = True
    Mx: bool = True
    My: bool = True
    Mz: bool = True


@dataclass
class AnalysisModel:
    model_id: str
    nodes: list[AnalyticalNode]
    elements: list[AnalyticalElement]
    supports: list[Support]
    warnings: list[str]
    errors: list[str]
    canonical_map: dict[str, str]  # element_id → canonical_object_id

    def to_dict(self) -> dict:
        """Plain-dict form, safe for json.dumps."""
        return asdict(self)


# ---------------------------------------------------------------------------
# Duck-typing helpers
# ---------------------------------------------------------------------------


def _safe_attr(obj: Any, name: str) -> Any:
    try:
        return getattr(obj, name, None)
    except Exception:  # noqa: BLE001 - e.g. 2D shapely points raise on .z
        return None


def _get(obj: Any, *names: str, default: Any = None) -> Any:
    for name in names:
        value = obj.get(name) if isinstance(obj, dict) else _safe_attr(obj, name)
        if value is not None:
            return value
    return default


def _norm(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        value = value.name
    return str(value).strip().split(".")[-1].upper().replace(" ", "_").replace("-", "_")


def _num(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _xyz(value: Any) -> Optional[tuple[float, float, Optional[float]]]:
    """(x, y, z-or-None) from a tuple/list, dict, or object with x/y(/z)."""
    if value is None:
        return None
    if isinstance(value, dict):
        x, y, z = value.get("x"), value.get("y"), value.get("z")
    elif isinstance(value, (list, tuple)):
        if len(value) < 2:
            return None
        x, y = value[0], value[1]
        z = value[2] if len(value) > 2 else None
    else:
        x, y, z = _safe_attr(value, "x"), _safe_attr(value, "y"), _safe_attr(value, "z")
    x, y = _num(x), _num(y)
    if x is None or y is None:
        return None
    return x, y, _num(z)


def _obj_xyz(obj: Any, *names: str) -> Optional[tuple[float, float, Optional[float]]]:
    own = _xyz(obj)
    if own is not None:
        return own
    for name in names:
        found = _xyz(_get(obj, name))
        if found is not None:
            return found
    return None


def _canonical_id(obj: Any) -> Optional[str]:
    value = _get(obj, "canonical_object_id", "canonical_id", "id", "object_id", "uuid")
    return str(value) if value is not None else None


def _kind(obj: Any) -> str:
    return _norm(_get(obj, "object_type", "type", "category", "kind", "class_name"))


def _section_name(obj: Any) -> Optional[str]:
    value = _get(obj, "section_name", "section", "section_designation", "profile")
    if value is None:
        return None
    if not isinstance(value, str):
        value = _get(value, "name", "designation")
    text = str(value).strip() if value is not None else ""
    return text or None


_MATERIALS = {
    "CONCRETE": "concrete",
    "RC": "concrete",
    "REINFORCED_CONCRETE": "concrete",
    "STEEL": "steel",
    "TIMBER": "timber",
    "WOOD": "timber",
}


def _material(obj: Any, label: str, warnings: list[str]) -> str:
    raw = _get(obj, "material", "material_name")
    if raw is None:
        return DEFAULT_MATERIAL
    mapped = _MATERIALS.get(_norm(raw))
    if mapped is None:
        warnings.append(f"{label}: unrecognised material '{raw}'; concrete assumed — engineer must verify.")
        return DEFAULT_MATERIAL
    return mapped


# ---------------------------------------------------------------------------
# Storeys and grids
# ---------------------------------------------------------------------------


@dataclass
class _Storey:
    name: str
    level: float
    height: float
    keys: set
    implicit: bool = False


def _parse_storeys(detected_storeys: list, warnings: list[str]) -> list[_Storey]:
    storeys: list[_Storey] = []
    for index, raw in enumerate(detected_storeys or []):
        level = _num(_get(raw, "level_m"))
        if level is None:
            warnings.append(f"Storey {index} has no usable level_m and was ignored.")
            continue
        height = _num(_get(raw, "height_m"))
        if height is None or height <= 0:
            height = DEFAULT_STOREY_HEIGHT_M
        name = str(_get(raw, "name", default=f"storey-{index}"))
        keys = {name.strip().lower()}
        storey_id = _get(raw, "id", "storey_id")
        if storey_id is not None:
            keys.add(str(storey_id).strip().lower())
        storeys.append(_Storey(name, level, height, keys))
    storeys.sort(key=lambda s: s.level)
    if not storeys:
        storeys.append(_Storey("Ground", 0.0, DEFAULT_STOREY_HEIGHT_M, {"ground"}, implicit=True))
        warnings.append(
            "No storeys detected; a single ground storey (level 0.0 m, height 3.0 m) was assumed."
        )
    return storeys


def _ref_text(value: Any) -> Optional[str]:
    if value is None:
        return None
    if not isinstance(value, (str, int)):
        value = _get(value, "id", "name")
    return str(value).strip().lower() if value is not None else None


def _assign_storey(
    obj: Any, storeys: list[_Storey], ground: Optional[_Storey], warnings: list[str], label: str
) -> _Storey:
    refs = [
        _ref_text(_get(obj, name))
        for name in ("storey_id", "storey_name", "storey", "level_name")
    ]
    for ref in refs:
        if ref is None:
            continue
        for storey in storeys:
            if ref in storey.keys:
                return storey
    elevation = _num(_get(obj, "level_m", "base_z", "z"))
    if elevation is not None:
        below = [s for s in storeys if s.level <= elevation + 1e-6]
        return below[-1] if below else storeys[0]
    if len(storeys) == 1:
        return storeys[0]
    fallback = ground or storeys[0]
    warnings.append(f"{label} has no storey reference; assigned to storey '{fallback.name}'.")
    return fallback


@dataclass
class _Axis:
    px: float
    py: float
    dx: float
    dy: float


def _parse_grids(detected_grids: list, warnings: list[str]) -> list[_Axis]:
    axes: list[_Axis] = []
    for index, raw in enumerate(detected_grids or []):
        label = str(_get(raw, "name", "label", "id", default=index))
        p0 = _xyz(_get(raw, "start", "p1", "start_point"))
        p1 = _xyz(_get(raw, "end", "p2", "end_point"))
        if p0 is None or p1 is None:
            x1, y1 = _num(_get(raw, "x1", "start_x")), _num(_get(raw, "y1", "start_y"))
            x2, y2 = _num(_get(raw, "x2", "end_x")), _num(_get(raw, "y2", "end_y"))
            if None not in (x1, y1, x2, y2):
                p0, p1 = (x1, y1, None), (x2, y2, None)
        if p0 is not None and p1 is not None:
            dx, dy = p1[0] - p0[0], p1[1] - p0[1]
            length = math.hypot(dx, dy)
            if length > 1e-9:
                axes.append(_Axis(p0[0], p0[1], dx / length, dy / length))
                continue
        orientation = _norm(_get(raw, "orientation", "direction"))
        position = _num(_get(raw, "position_m", "position", "offset", "coordinate"))
        if position is not None and orientation == "HORIZONTAL":  # runs East-West at y = position
            axes.append(_Axis(0.0, position, 1.0, 0.0))
            continue
        if position is not None and orientation == "VERTICAL":  # runs North-South at x = position
            axes.append(_Axis(position, 0.0, 0.0, 1.0))
            continue
        warnings.append(f"Grid line '{label}' could not be interpreted and was ignored.")
    return axes


def _grid_intersections(axes: list[_Axis]) -> list[tuple[float, float]]:
    points: dict[tuple[float, float], tuple[float, float]] = {}
    for i, a in enumerate(axes):
        for b in axes[i + 1 :]:
            cross = a.dx * b.dy - a.dy * b.dx
            if abs(cross) < 1e-9:
                continue
            t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / cross
            x, y = a.px + t * a.dx, a.py + t * a.dy
            points.setdefault((round(x, 6), round(y, 6)), (x, y))
    return list(points.values())


def _distance_to_axis(axis: _Axis, x: float, y: float) -> float:
    return abs((x - axis.px) * axis.dy - (y - axis.py) * axis.dx)


# ---------------------------------------------------------------------------
# Spatial index (uniform hash grid)
# ---------------------------------------------------------------------------


class _SpatialIndex:
    def __init__(self, cell: float) -> None:
        self.cell = max(cell, 1e-9)
        self.cells: dict[tuple[int, int, int], list[int]] = {}
        self.points: dict[int, tuple[float, float, float]] = {}

    def _key(self, x: float, y: float, z: float) -> tuple[int, int, int]:
        return (
            math.floor(x / self.cell),
            math.floor(y / self.cell),
            math.floor(z / self.cell),
        )

    def insert(self, index: int, x: float, y: float, z: float) -> None:
        self.points[index] = (x, y, z)
        self.cells.setdefault(self._key(x, y, z), []).append(index)

    def nearest(self, x: float, y: float, z: float, radius: float) -> Optional[int]:
        """Nearest inserted point within `radius` (radius must be <= cell)."""
        kx, ky, kz = self._key(x, y, z)
        best: Optional[int] = None
        best_d = radius + 1e-12
        for ix in (kx - 1, kx, kx + 1):
            for iy in (ky - 1, ky, ky + 1):
                for iz in (kz - 1, kz, kz + 1):
                    for index in self.cells.get((ix, iy, iz), ()):
                        px, py, pz = self.points[index]
                        d = math.sqrt((px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2)
                        if d <= best_d:
                            best, best_d = index, d
        return best


# ---------------------------------------------------------------------------
# Provisional (pre-merge) structures
# ---------------------------------------------------------------------------


@dataclass
class _PNode:
    x: float
    y: float
    z: float
    on_grid: bool


@dataclass
class _PElement:
    node_i: int
    node_j: int
    element_type: str
    section_name: str
    material: str
    releases: bool  # True = beam pinned-in-plane releases (Mz) at both ends
    canonical_id: Optional[str]
    default_section: bool
    raw_xy: Optional[tuple[tuple[float, float], tuple[float, float]]] = None  # beams only


def _label(canonical_id: Optional[str], element_id: str) -> str:
    return canonical_id if canonical_id else element_id


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------


def validate_model(model: AnalysisModel) -> AnalysisModel:
    """Append blocking problems to model.errors (idempotent)."""

    def add(message: str) -> None:
        if message not in model.errors:
            model.errors.append(message)

    nodes = {node.id: node for node in model.nodes}
    for element in model.elements:
        missing = [n for n in (element.node_i, element.node_j) if n not in nodes]
        for node_id in missing:
            add(f"Element {element.id} references node {node_id}, which does not exist in the model.")
        if missing:
            continue
        a, b = nodes[element.node_i], nodes[element.node_j]
        if element.node_i == element.node_j or math.dist((a.x, a.y, a.z), (b.x, b.y, b.z)) < 1e-9:
            add(
                f"Element {element.id} has zero length "
                f"(nodes {element.node_i} and {element.node_j} are at the same position)."
            )
    for support in model.supports:
        if support.node_id not in nodes:
            add(f"Support references node {support.node_id}, which does not exist in the model.")
    if not model.supports:
        add(MSG_NO_SUPPORTS)
    return model


# ---------------------------------------------------------------------------
# Builder
# ---------------------------------------------------------------------------


def build_analytical_model(
    canonical_objects: list,
    detected_storeys: list,
    detected_grids: list,
    merge_tolerance_m: float = 0.010,
) -> AnalysisModel:
    tol = merge_tolerance_m if _num(merge_tolerance_m) and merge_tolerance_m > 0 else 0.010
    snap_radius = tol * GRID_SNAP_FACTOR
    warnings: list[str] = []

    storeys = _parse_storeys(detected_storeys, warnings)
    non_negative = [s for s in storeys if s.level >= -1e-9]
    ground = non_negative[0] if non_negative else None
    axes = _parse_grids(detected_grids, warnings)
    intersections = _grid_intersections(axes)
    if not axes:
        warnings.append("No usable grid lines; node snapping and column grid checks were skipped.")

    pnodes: list[_PNode] = []
    index = _SpatialIndex(tol)

    def snap(x: float, y: float) -> tuple[float, float, bool]:
        best, best_d = None, snap_radius + 1e-12
        for gx, gy in intersections:
            d = math.hypot(gx - x, gy - y)
            if d <= best_d:
                best, best_d = (gx, gy), d
        if best is None:
            return x, y, False
        return best[0], best[1], True

    def new_node(x: float, y: float, z: float) -> int:
        sx, sy, on_grid = snap(x, y)
        pnodes.append(_PNode(sx, sy, z, on_grid))
        position = len(pnodes) - 1
        index.insert(position, sx, sy, z)
        return position

    objects = list(canonical_objects or [])
    columns = [o for o in objects if "COLUMN" in _kind(o)]
    beams = [o for o in objects if "BEAM" in _kind(o)]
    walls = [o for o in objects if "WALL" in _kind(o)]

    pelements: list[_PElement] = []
    ground_base_nodes: list[int] = []
    column_counts: dict[str, int] = {s.name: 0 for s in storeys}

    # ---- Rule 2: columns -------------------------------------------------
    for number, column in enumerate(columns):
        cid = _canonical_id(column)
        label = f"Column {cid or number}"
        position = _obj_xyz(column, "position", "location", "centroid", "centre", "center")
        if position is None:
            warnings.append(f"{label} has no usable x/y position and was skipped.")
            continue
        x, y = position[0], position[1]
        storey = _assign_storey(column, storeys, ground, warnings, label)
        column_counts[storey.name] = column_counts.get(storey.name, 0) + 1

        if axes:
            distance = min(_distance_to_axis(axis, x, y) for axis in axes)
            if distance > COLUMN_TO_GRID_WARN_M:
                warnings.append(
                    f"{label} is {distance * 1000:.0f}mm from the nearest grid axis "
                    f"(limit {COLUMN_TO_GRID_WARN_M * 1000:.0f}mm)."
                )

        base = new_node(x, y, storey.level)
        head = new_node(x, y, storey.level + storey.height)
        section = _section_name(column)
        pelements.append(
            _PElement(
                node_i=base,
                node_j=head,
                element_type="column",
                section_name=section or DEFAULT_COLUMN_SECTION,
                material=_material(column, label, warnings),
                releases=False,
                canonical_id=cid,
                default_section=section is None,
            )
        )
        if ground is not None and storey is ground:
            ground_base_nodes.append(base)

    column_node_count = len(pnodes)

    # ---- Rule 3: beams -----------------------------------------------------
    def beam_end(
        raw_point: Any, storey_obj: Optional[_Storey], label: str, which: str
    ) -> Optional[tuple[int, tuple[float, float]]]:
        point = _xyz(raw_point)
        if point is None:
            return None
        x, y, z = point
        if z is None:
            z = storey_obj.level + storey_obj.height if storey_obj else 0.0
        sx, sy, _ = snap(x, y)
        found = index.nearest(sx, sy, z, tol)
        if found is None:
            found = new_node(x, y, z)
            warnings.append(
                f"{label} {which} point has no node within {tol * 1000:.0f}mm; a new node was created."
            )
        return found, (x, y)

    for number, beam in enumerate(beams):
        cid = _canonical_id(beam)
        label = f"Beam {cid or number}"
        start_raw = _get(beam, "start_position", "start", "p1")
        end_raw = _get(beam, "end_position", "end", "p2")
        start_pt, end_pt = _xyz(start_raw), _xyz(end_raw)
        if start_pt is None or end_pt is None:
            warnings.append(f"{label} has no usable start/end position and was skipped.")
            continue
        storey = None
        if start_pt[2] is None or end_pt[2] is None:
            storey = _assign_storey(beam, storeys, ground, warnings, label)
        start = beam_end(start_raw, storey, label, "start")
        end = beam_end(end_raw, storey, label, "end")
        if start is None or end is None:
            continue
        section = _section_name(beam)
        pelements.append(
            _PElement(
                node_i=start[0],
                node_j=end[0],
                element_type="beam",
                section_name=section or DEFAULT_BEAM_SECTION,
                material=_material(beam, label, warnings),
                releases=True,
                canonical_id=cid,
                default_section=section is None,
                raw_xy=(start[1], end[1]),
            )
        )

    # ---- Rule 1: merge nodes within tolerance ---------------------------
    order = sorted(range(len(pnodes)), key=lambda i: (not pnodes[i].on_grid, i))
    rep_index = _SpatialIndex(tol)
    rep_of: dict[int, int] = {}
    for i in order:
        node = pnodes[i]
        found = rep_index.nearest(node.x, node.y, node.z, tol)
        if found is None:
            rep_index.insert(i, node.x, node.y, node.z)
            rep_of[i] = i
        else:
            rep_of[i] = found
    reps = sorted(set(rep_of.values()))
    final_id = {rep: f"N{number + 1:03d}" for number, rep in enumerate(reps)}
    nodes = [AnalyticalNode(final_id[r], pnodes[r].x, pnodes[r].y, pnodes[r].z) for r in reps]
    node_by_id = {node.id: node for node in nodes}

    def fid(provisional: int) -> str:
        return final_id[rep_of[provisional]]

    # ---- Elements -----------------------------------------------------------
    elements: list[AnalyticalElement] = []
    canonical_map: dict[str, str] = {}
    seen_pairs: dict[tuple[frozenset, str], str] = {}
    default_section_ids: list[str] = []
    element_meta: list[tuple[AnalyticalElement, _PElement]] = []

    for pe in pelements:
        ni, nj = fid(pe.node_i), fid(pe.node_j)
        if ni != nj:
            key = (frozenset((ni, nj)), pe.element_type)
            if key in seen_pairs:
                warnings.append(
                    f"Duplicate {pe.element_type} {_label(pe.canonical_id, '?')} duplicates "
                    f"{seen_pairs[key]} (same end nodes); it was dropped."
                )
                continue
        element_id = f"E{len(elements) + 1:03d}"
        if ni != nj:
            seen_pairs[(frozenset((ni, nj)), pe.element_type)] = _label(pe.canonical_id, element_id)

        if pe.element_type == "column":
            axis = (0.0, 0.0, 1.0)
        else:
            a, b = node_by_id[ni], node_by_id[nj]
            dx, dy = b.x - a.x, b.y - a.y
            length = math.hypot(dx, dy)
            axis = (dx / length, dy / length, 0.0) if length > 1e-9 else (1.0, 0.0, 0.0)

        releases_i = EndReleases(mz=True) if pe.releases else EndReleases()
        releases_j = EndReleases(mz=True) if pe.releases else EndReleases()
        element = AnalyticalElement(
            id=element_id,
            node_i=ni,
            node_j=nj,
            element_type=pe.element_type,
            section_name=pe.section_name,
            material=pe.material,
            local_x_axis=axis,
            releases_i=releases_i,
            releases_j=releases_j,
            canonical_object_id=pe.canonical_id,
        )
        elements.append(element)
        element_meta.append((element, pe))
        if pe.canonical_id is not None:
            canonical_map[element_id] = pe.canonical_id
        if pe.default_section:
            default_section_ids.append(element_id)

    # ---- Rule 4: supports ---------------------------------------------------
    supports: list[Support] = []
    supported: set[str] = set()

    def add_support(node_id: str) -> None:
        if node_id not in supported:
            supported.add(node_id)
            supports.append(Support(node_id=node_id))

    for base in ground_base_nodes:
        add_support(fid(base))
    if supports:
        warnings.append(MSG_DEFAULT_SUPPORT)

    final_index = _SpatialIndex(tol)
    for number, node in enumerate(nodes):
        final_index.insert(number, node.x, node.y, node.z)
    for number, wall in enumerate(walls):
        wid = _canonical_id(wall)
        label = f"Wall {wid or number}"
        basement_flag = _get(wall, "is_basement")
        if basement_flag is not None:
            is_basement = bool(basement_flag)
        else:
            has_ref = any(_get(wall, n) is not None for n in ("storey_id", "storey_name", "storey", "level_m"))
            is_basement = has_ref and _assign_storey(wall, storeys, ground, [], label).level < -1e-9
        if not is_basement:
            continue
        storey = _assign_storey(wall, storeys, ground, warnings, label)
        for which, names in (("start", ("start_position", "start", "p1")), ("end", ("end_position", "end", "p2"))):
            point = _xyz(_get(wall, *names))
            if point is None:
                warnings.append(f"{label} has no usable {which} position; no support created there.")
                continue
            sx, sy, _ = snap(point[0], point[1])
            found = final_index.nearest(sx, sy, storey.level, tol)
            if found is None:
                warnings.append(
                    f"{label} base {which} point ({point[0]:.3f}, {point[1]:.3f}, {storey.level:.3f}) "
                    "has no analytical node; no support created there."
                )
            else:
                add_support(nodes[found].id)

    # ---- Rule 5: warnings -----------------------------------------------------
    column_xy = {(round(node.x, 6), round(node.y, 6)) for node in _column_nodes(element_meta, node_by_id)}
    if column_xy:
        for element, pe in element_meta:
            if pe.element_type != "beam":
                continue
            for which, node_id in (("start", element.node_i), ("end", element.node_j)):
                node = node_by_id[node_id]
                distance = min(math.hypot(node.x - cx, node.y - cy) for cx, cy in column_xy)
                if distance > BEAM_TO_COLUMN_WARN_M:
                    warnings.append(
                        f"Beam {_label(pe.canonical_id, element.id)} {which} point is "
                        f"{distance * 1000:.0f}mm from the nearest column node (off-grid beam endpoint)."
                    )

    for storey in storeys:
        if not storey.implicit and column_counts.get(storey.name, 0) == 0:
            warnings.append(f"Storey '{storey.name}' has no columns detected.")

    if nodes:
        degree = {node.id: 0 for node in nodes}
        for element in elements:
            for node_id in {element.node_i, element.node_j}:
                degree[node_id] += 1
        single = sum(1 for d in degree.values() if d == 1)
        if single / len(nodes) > SINGLE_CONNECTION_FRACTION:
            warnings.append(
                f"{single} of {len(nodes)} nodes ({single / len(nodes):.0%}) have only one "
                "connected element; check for gaps in the framing."
            )

    if default_section_ids:
        listed = ", ".join(default_section_ids[:_LISTED_IDS])
        more = "" if len(default_section_ids) <= _LISTED_IDS else ", ..."
        warnings.append(
            f"{MSG_DEFAULT_SECTION} ({len(default_section_ids)} element(s) use a default section: {listed}{more})."
        )

    model = AnalysisModel(
        model_id=str(uuid.uuid4()),
        nodes=nodes,
        elements=elements,
        supports=supports,
        warnings=warnings,
        errors=[],
        canonical_map=canonical_map,
    )
    return validate_model(model)


def _column_nodes(
    element_meta: list[tuple[AnalyticalElement, _PElement]],
    node_by_id: dict[str, AnalyticalNode],
) -> list[AnalyticalNode]:
    found: dict[str, AnalyticalNode] = {}
    for element, pe in element_meta:
        if pe.element_type == "column":
            found[element.node_i] = node_by_id[element.node_i]
            found[element.node_j] = node_by_id[element.node_j]
    return list(found.values())
