"""
BIM -> Structure Builder bridge: framework-free core.

No FastAPI / pydantic / PyNite imports at module level, so this file is unit-testable anywhere.
PyNite is imported lazily inside build_pynite_model().

DESIGN DECISIONS (read these before changing anything)
------------------------------------------------------
1. Source of truth = our own records (nodes/members/slabs in ProjectModel), NOT a live PyNite object.
   The PyNite FEModel3D is rebuilt from the records (build_pynite_model). PyNite cannot cleanly
   remove nodes/loads, so rebuilding is what makes element_modified / element_deleted correct.
2. Coordinates. BIM canvas: x,y plan, z up, METRES.  PyNite: Y is up.
   Mapping keeps the axes right-handed:  model (X, Y, Z) = (bim.x, bim.z, -bim.y).
   Change it in ONE place only: bim_to_model()/model_to_bim().
3. Section sizes arrive in mm. Values <= 3.0 are assumed to be metres and converted (a warning is returned).
4. Codes: BS8110. Ec = 20 + 0.2*fcu (kN/mm2), gamma_G = 1.4, concrete 24 kN/m3.
   Kenya bar convention: Y = high yield (fy 460), R = mild steel (fy 250).
5. Slab load -> beams: BS8110 3.5.3 style. Rectangular panel: ly/lx <= 2 two-way (45-degree tributary
   areas), > 2 one-way (long-edge beams only). Non-rectangular: load shared by edge length.
   Total load is always conserved (beam totals + unsupported = w * area).
"""
from __future__ import annotations

import json
import math
import os
import re
import threading
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional, Tuple

# ----------------------------------------------------------------------------- constants
SNAP_TOL_M = 0.010            # nodes closer than this are the same node
BEAM_SNAP_RADIUS_M = 0.60     # beam end -> nearest column node search radius
SLAB_SUPPORT_TOL_M = 0.35     # room-edge to beam-axis perpendicular tolerance (room edge is inside wall face)
SLAB_ELEV_TOL_M = 0.60        # slab level vs beam level tolerance
CONCRETE_DENSITY = 24.0       # kN/m3
GAMMA_G = 1.4                 # BS8110 Table 2.1, dead load ULS
DEFAULT_FINISHES_KPA = 1.5    # screed + tiles, used only when the BIM element gives none
DEFAULT_SLAB_T_MM = 150.0
VALID_FCU = (20, 25, 30, 35, 40, 45, 50)
FY_MAIN_Y = 460.0
FY_LINK_R = 250.0
STRUCTURAL_TYPES = ("column", "beam", "slab")
TRIGGERS = ("element_added", "element_modified", "element_deleted")


class SyncError(Exception):
    def __init__(self, code: str, message: str, status: int = 422):
        super().__init__(message)
        self.code, self.message, self.status = code, message, status


# ----------------------------------------------------------------------------- coordinate mapping
def bim_to_model(x: float, y: float, z: float) -> Tuple[float, float, float]:
    return (x, z, -y)


def model_to_bim(X: float, Y: float, Z: float) -> Tuple[float, float, float]:
    return (X, -Z, Y)


# ----------------------------------------------------------------------------- records
@dataclass
class EntityIn:
    id: Optional[str]
    type: str
    params: Dict[str, Any] = field(default_factory=dict)
    position: Optional[Tuple[float, float, float]] = None  # BIM coords, metres


@dataclass
class NodeRec:
    id: str
    X: float
    Y: float
    Z: float


@dataclass
class MemberRec:
    id: str
    entity_id: str
    kind: str            # 'column' | 'beam'
    i: str
    j: str
    b_mm: float
    h_mm: float
    grade: str
    fcu: int


@dataclass
class SlabRec:
    id: str
    entity_id: str
    polygon: List[List[float]]
    z: float
    thickness_mm: float
    finishes_kPa: float
    area_m2: float
    DL_kPa: float
    support_tol_m: float = SLAB_SUPPORT_TOL_M
    elev_tol_m: float = SLAB_ELEV_TOL_M
    beam_totals: Dict[str, float] = field(default_factory=dict)   # member_id -> total kN
    unsupported_kN: float = 0.0


@dataclass
class ProjectModel:
    project_id: str
    nodes: Dict[str, NodeRec] = field(default_factory=dict)
    members: Dict[str, MemberRec] = field(default_factory=dict)
    slabs: Dict[str, SlabRec] = field(default_factory=dict)
    entity_index: Dict[str, Dict[str, str]] = field(default_factory=dict)   # entity_id -> {kind, id}
    counters: Dict[str, int] = field(default_factory=lambda: {"N": 0, "COL": 0, "BM": 0, "SL": 0})

    def to_dict(self) -> Dict[str, Any]:
        return {
            "project_id": self.project_id,
            "nodes": {k: vars(v) for k, v in self.nodes.items()},
            "members": {k: vars(v) for k, v in self.members.items()},
            "slabs": {k: dict(vars(v)) for k, v in self.slabs.items()},
            "entity_index": self.entity_index,
            "counters": self.counters,
        }

    @staticmethod
    def from_dict(d: Dict[str, Any]) -> "ProjectModel":
        pm = ProjectModel(project_id=d["project_id"])
        pm.nodes = {k: NodeRec(**v) for k, v in d.get("nodes", {}).items()}
        pm.members = {k: MemberRec(**v) for k, v in d.get("members", {}).items()}
        pm.slabs = {k: SlabRec(**v) for k, v in d.get("slabs", {}).items()}
        pm.entity_index = d.get("entity_index", {})
        pm.counters = {**{"N": 0, "COL": 0, "BM": 0, "SL": 0}, **d.get("counters", {})}
        return pm


# ----------------------------------------------------------------------------- store
_PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9_.\-]{1,128}$")


class StructuralStore:
    """In-memory by default; JSON-file backed when `directory` is given (survives restarts).
    Single process only. For several uvicorn workers swap this for a DB-backed store with the same
    `locked()` contract."""

    def __init__(self, directory: Optional[str] = None):
        self._dir = directory
        self._lock = threading.RLock()
        self._mem: Dict[str, Dict[str, Any]] = {}
        if directory:
            os.makedirs(directory, exist_ok=True)

    def _path(self, project_id: str) -> str:
        return os.path.join(self._dir, f"{project_id}.json")  # type: ignore[arg-type]

    def _load(self, project_id: str) -> ProjectModel:
        if self._dir:
            p = self._path(project_id)
            if os.path.exists(p):
                with open(p, "r", encoding="utf-8") as fh:
                    return ProjectModel.from_dict(json.load(fh))
        elif project_id in self._mem:
            return ProjectModel.from_dict(self._mem[project_id])
        return ProjectModel(project_id=project_id)

    def _save(self, pm: ProjectModel) -> None:
        data = pm.to_dict()
        if self._dir:
            tmp = self._path(pm.project_id) + ".tmp"
            with open(tmp, "w", encoding="utf-8") as fh:
                json.dump(data, fh)
            os.replace(tmp, self._path(pm.project_id))
        else:
            self._mem[pm.project_id] = data

    @contextmanager
    def locked(self, project_id: str):
        """Yields a ProjectModel; saved on clean exit, discarded (rolled back) if the body raises."""
        if not _PROJECT_ID_RE.match(project_id or ""):
            raise SyncError("bad_project_id", "project_id must be 1-128 chars of letters, digits, _ . -", 422)
        with self._lock:
            pm = self._load(project_id)
            yield pm            # exception here => nothing saved => automatic rollback
            self._save(pm)

    def read(self, project_id: str) -> ProjectModel:
        if not _PROJECT_ID_RE.match(project_id or ""):
            raise SyncError("bad_project_id", "project_id must be 1-128 chars of letters, digits, _ . -", 422)
        with self._lock:
            return self._load(project_id)


# ----------------------------------------------------------------------------- parsing helpers
def _num(params: Dict[str, Any], *keys: str, default: Optional[float] = None, positive: bool = False):
    for k in keys:
        if k in params and params[k] is not None:
            try:
                v = float(params[k])
            except (TypeError, ValueError):
                raise SyncError("bad_param", f"params.{k} must be a number")
            if not math.isfinite(v) or (positive and v <= 0):
                raise SyncError("bad_param", f"params.{k} must be a finite{' positive' if positive else ''} number")
            return v
    return default


def _pt(v: Any) -> Tuple[float, float, float]:
    try:
        if isinstance(v, dict):
            p = (float(v["x"]), float(v["y"]), float(v.get("z", 0.0)))
        elif isinstance(v, (list, tuple)) and len(v) >= 2:
            p = (float(v[0]), float(v[1]), float(v[2]) if len(v) > 2 else 0.0)
        else:
            raise ValueError
    except (KeyError, TypeError, ValueError):
        raise SyncError("bad_param", "points must be {x,y,z} or [x,y,z]")
    if not all(math.isfinite(c) for c in p):
        raise SyncError("bad_param", "point coordinates must be finite")
    return p


def parse_grade(raw: Any, default: int = 30) -> Tuple[str, int, bool]:
    if raw is None or raw == "":
        return f"C{default}", default, True
    m = re.search(r"(\d+)", str(raw))
    fcu = int(m.group(1)) if m else -1
    if fcu not in VALID_FCU:
        raise SyncError("bad_param", f"concrete_grade '{raw}' not recognised; use one of "
                                     + ", ".join(f"C{v}" for v in VALID_FCU))
    return f"C{fcu}", fcu, False


def _to_mm(v: float, label: str, warns: List[str]) -> float:
    if v <= 3.0:
        warns.append(f"{label}={v} treated as metres -> {v * 1000:.0f} mm")
        v = v * 1000.0
    if not (75.0 <= v <= 3000.0):
        raise SyncError("bad_param", f"{label}={v:.0f} mm is outside the sane range 75-3000 mm")
    return v


def _section(params, default_b, default_h, warns, what) -> Tuple[float, float]:
    b = _num(params, "b_mm", "b", "width_mm", "width", positive=True)
    h = _num(params, "h_mm", "h", "depth_mm", "depth", positive=True)
    if b is None:
        b = default_b
        warns.append(f"{what}: width not supplied, defaulted to {default_b:.0f} mm")
    else:
        b = _to_mm(b, "b", warns)
    if h is None:
        h = default_h
        warns.append(f"{what}: depth not supplied, defaulted to {default_h:.0f} mm")
    else:
        h = _to_mm(h, "h", warns)
    return b, h


# ----------------------------------------------------------------------------- section / material
def section_props(b_mm: float, h_mm: float) -> Dict[str, float]:
    """Gross rectangular section, metres. Iz = strong axis (bending about local z), Iy = weak axis."""
    b, h = b_mm / 1000.0, h_mm / 1000.0
    a, c = max(b, h), min(b, h)
    J = a * c ** 3 * (1.0 / 3.0 - 0.21 * (c / a) * (1.0 - c ** 4 / (12.0 * a ** 4)))
    return {"A": b * h, "Iz": b * h ** 3 / 12.0, "Iy": h * b ** 3 / 12.0, "J": J}


def concrete_props(fcu: int) -> Dict[str, float]:
    E_kNm2 = (20.0 + 0.2 * fcu) * 1e6          # kN/mm2 -> kN/m2
    nu = 0.2
    return {"E": E_kNm2, "G": E_kNm2 / (2 * (1 + nu)), "nu": nu, "rho": CONCRETE_DENSITY}


# ----------------------------------------------------------------------------- geometry
def _dist(a, b) -> float:
    return math.sqrt(sum((a[k] - b[k]) ** 2 for k in range(3)))


def _node_xyz(n: NodeRec):
    return (n.X, n.Y, n.Z)


def member_length(pm: ProjectModel, m: MemberRec) -> float:
    return _dist(_node_xyz(pm.nodes[m.i]), _node_xyz(pm.nodes[m.j]))


def polygon_area(poly: List[Tuple[float, float]]) -> float:
    s = 0.0
    for k in range(len(poly)):
        x1, y1 = poly[k]
        x2, y2 = poly[(k + 1) % len(poly)]
        s += x1 * y2 - x2 * y1
    return abs(s) / 2.0


def _clean_polygon(raw: Any) -> List[Tuple[float, float]]:
    if not isinstance(raw, (list, tuple)) or len(raw) < 3:
        raise SyncError("bad_param", "slab params.polygon needs at least 3 vertices")
    pts = [_pt(p)[:2] for p in raw]
    if _dist((*pts[0], 0), (*pts[-1], 0)) < 1e-9:
        pts = pts[:-1]
    if len(pts) < 3 or polygon_area(pts) < 1e-6:
        raise SyncError("bad_param", "slab polygon is degenerate (zero area)")
    return pts


def _is_rectangle(p: List[Tuple[float, float]]) -> bool:
    if len(p) != 4:
        return False
    e = [(p[(k + 1) % 4][0] - p[k][0], p[(k + 1) % 4][1] - p[k][1]) for k in range(4)]
    L = [math.hypot(*v) for v in e]
    if min(L) < 1e-9:
        return False
    for k in range(4):
        a, b = e[k], e[(k + 1) % 4]
        if abs(a[0] * b[0] + a[1] * b[1]) / (L[k] * L[(k + 1) % 4]) > 0.02:
            return False
    return abs(L[0] - L[2]) <= 0.02 * max(L[0], L[2]) and abs(L[1] - L[3]) <= 0.02 * max(L[1], L[3])


def edge_totals(poly: List[Tuple[float, float]], w_kPa: float) -> List[float]:
    """Total kN delivered to each polygon edge (index k = edge poly[k]->poly[k+1]). Sums to w*area."""
    n = len(poly)
    area = polygon_area(poly)
    L = [math.hypot(poly[(k + 1) % n][0] - poly[k][0], poly[(k + 1) % n][1] - poly[k][1]) for k in range(n)]
    if _is_rectangle(poly):
        lx, ly = min(L[0], L[1]), max(L[0], L[1])
        k_ratio = ly / lx
        out = []
        for Le in L:
            if abs(Le - lx) <= 0.02 * lx:                      # short edge
                out.append(0.0 if k_ratio > 2.0 else w_kPa * lx * lx / 4.0)
            else:                                              # long edge
                out.append(w_kPa * lx * ly / 2.0 if k_ratio > 2.0 else w_kPa * (lx / 2.0) * (ly - lx / 2.0))
        return out
    perim = sum(L)
    return [w_kPa * area * Le / perim for Le in L]


# ----------------------------------------------------------------------------- node / member bookkeeping
def _next(pm: ProjectModel, key: str) -> int:
    pm.counters[key] = pm.counters.get(key, 0) + 1
    return pm.counters[key]


def get_or_create_node(pm: ProjectModel, X: float, Y: float, Z: float) -> NodeRec:
    for n in pm.nodes.values():
        if _dist(_node_xyz(n), (X, Y, Z)) <= SNAP_TOL_M:
            return n
    n = NodeRec(id=f"N{_next(pm, 'N'):04d}", X=X, Y=Y, Z=Z)
    pm.nodes[n.id] = n
    return n


def prune_orphan_nodes(pm: ProjectModel) -> None:
    used = {m.i for m in pm.members.values()} | {m.j for m in pm.members.values()}
    for nid in [k for k in pm.nodes if k not in used]:
        del pm.nodes[nid]


def _column_node_ids(pm: ProjectModel) -> set:
    s = set()
    for m in pm.members.values():
        if m.kind == "column":
            s.update((m.i, m.j))
    return s


def nearest_column_node(pm: ProjectModel, model_pt, radius: float) -> Optional[NodeRec]:
    best, best_d = None, radius
    for nid in sorted(_column_node_ids(pm)):
        d = _dist(_node_xyz(pm.nodes[nid]), model_pt)
        if d <= best_d:
            best, best_d = pm.nodes[nid], d
    return best


def is_support_node(pm: ProjectModel, node_id: str) -> bool:
    """Column base that is not the top of another column."""
    is_base = any(m.kind == "column" and m.i == node_id for m in pm.members.values())
    is_top = any(m.kind == "column" and m.j == node_id for m in pm.members.values())
    return is_base and not is_top


# ----------------------------------------------------------------------------- loads
def self_weight_kN(pm: ProjectModel, m: MemberRec) -> float:
    return (m.b_mm / 1000.0) * (m.h_mm / 1000.0) * member_length(pm, m) * CONCRETE_DENSITY


def beam_slab_total_kN(pm: ProjectModel, beam_id: str) -> float:
    return sum(s.beam_totals.get(beam_id, 0.0) for s in pm.slabs.values())


def beam_dl_kN_per_m(pm: ProjectModel, m: MemberRec) -> Dict[str, float]:
    L = member_length(pm, m)
    sw = (m.b_mm / 1000.0) * (m.h_mm / 1000.0) * CONCRETE_DENSITY
    slab = beam_slab_total_kN(pm, m.id) / L if L > 0 else 0.0
    return {"self_weight": sw, "slab": slab, "total": sw + slab}


def column_gk_kN(pm: ProjectModel, col: MemberRec, _seen: Optional[set] = None) -> float:
    """Preliminary characteristic dead axial load: own weight + simply-supported beam end reactions at the
    column top + the column above (stacked). No continuity effects, no live load."""
    _seen = _seen or set()
    if col.id in _seen:
        return 0.0
    _seen.add(col.id)
    total = self_weight_kN(pm, col)
    for bm in pm.members.values():
        if bm.kind == "beam" and col.j in (bm.i, bm.j):
            total += beam_dl_kN_per_m(pm, bm)["total"] * member_length(pm, bm) / 2.0
    for above in pm.members.values():
        if above.kind == "column" and above.i == col.j:
            total += column_gk_kN(pm, above, _seen)
    return total


def _beam_plan_ends(pm: ProjectModel, m: MemberRec):
    a = model_to_bim(*_node_xyz(pm.nodes[m.i]))
    b = model_to_bim(*_node_xyz(pm.nodes[m.j]))
    return a, b


def _find_supporting_beam(pm: ProjectModel, p1, p2, slab: SlabRec) -> Optional[MemberRec]:
    ex, ey = p2[0] - p1[0], p2[1] - p1[1]
    Le = math.hypot(ex, ey)
    if Le < 1e-9:
        return None
    best, best_d = None, None
    for m in pm.members.values():
        if m.kind != "beam":
            continue
        a, b = _beam_plan_ends(pm, m)
        bx, by = b[0] - a[0], b[1] - a[1]
        Lb = math.hypot(bx, by)
        if Lb < 1e-9 or abs((a[2] + b[2]) / 2.0 - slab.z) > slab.elev_tol_m:
            continue
        if abs(ex * by - ey * bx) / (Le * Lb) > 0.0872:                 # > 5 degrees off parallel
            continue
        ux, uy = bx / Lb, by / Lb
        mx, my = (p1[0] + p2[0]) / 2.0 - a[0], (p1[1] + p2[1]) / 2.0 - a[1]
        perp = abs(mx * uy - my * ux)
        if perp > slab.support_tol_m:
            continue
        t1 = (p1[0] - a[0]) * ux + (p1[1] - a[1]) * uy
        t2 = (p2[0] - a[0]) * ux + (p2[1] - a[1]) * uy
        overlap = min(max(t1, t2), Lb) - max(min(t1, t2), 0.0)
        if overlap < 0.5 * Le:
            continue
        if best is None or perp < best_d:
            best, best_d = m, perp
    return best


def recompute_slab_loads(pm: ProjectModel) -> None:
    for s in pm.slabs.values():
        poly = [(p[0], p[1]) for p in s.polygon]
        totals = edge_totals(poly, s.DL_kPa)
        s.beam_totals, s.unsupported_kN = {}, 0.0
        for k, W in enumerate(totals):
            bm = _find_supporting_beam(pm, poly[k], poly[(k + 1) % len(poly)], s)
            if bm is None:
                s.unsupported_kN += W
            else:
                s.beam_totals[bm.id] = s.beam_totals.get(bm.id, 0.0) + W


# ----------------------------------------------------------------------------- handlers
def _apply_column(pm, eid, ent: EntityIn, existing) -> List[str]:
    warns: List[str] = []
    if ent.position is None:
        raise SyncError("missing_position", "column needs entity.position {x,y,z} (base point, metres)")
    H = _num(ent.params, "height_m", "height", "length_m", "storey_height_m", positive=True)
    if H is None:
        H = 3.0
        warns.append("column height not supplied, defaulted to 3.0 m")
    elif H > 20.0:
        warns.append(f"column height {H} looks like mm -> {H / 1000.0} m")
        H = H / 1000.0
    b, h = _section(ent.params, 300.0, 300.0, warns, "column")
    grade, fcu, defaulted = parse_grade(ent.params.get("concrete_grade"))
    if defaulted:
        warns.append("concrete_grade not supplied, defaulted to C30")

    bx, by, bz = bim_to_model(*ent.position)
    base = get_or_create_node(pm, bx, by, bz)
    top = get_or_create_node(pm, bx, by + H, bz)
    if base.id == top.id:
        raise SyncError("bad_param", "column height collapses to zero")

    if existing:
        mem = pm.members[existing["id"]]
        old_i, old_j = mem.i, mem.j
        mem.i, mem.j, mem.b_mm, mem.h_mm, mem.grade, mem.fcu = base.id, top.id, b, h, grade, fcu
        for old, new in ((old_i, base.id), (old_j, top.id)):
            if old != new and not any(m.kind == "column" and old in (m.i, m.j) for m in pm.members.values()):
                for bm in pm.members.values():          # beams follow a moved column
                    if bm.kind == "beam":
                        if bm.i == old:
                            bm.i = new
                        if bm.j == old:
                            bm.j = new
        prune_orphan_nodes(pm)
    else:
        mem = MemberRec(id=f"COL-{_next(pm, 'COL'):04d}", entity_id=eid, kind="column",
                        i=base.id, j=top.id, b_mm=b, h_mm=h, grade=grade, fcu=fcu)
        pm.members[mem.id] = mem
        pm.entity_index[eid] = {"kind": "column", "id": mem.id}
    return warns


def _beam_endpoints(ent: EntityIn):
    p = ent.params
    if p.get("start") is not None and p.get("end") is not None:
        return _pt(p["start"]), _pt(p["end"])
    L = _num(p, "length_m", "length", "span_m", positive=True)
    if ent.position is None or L is None:
        raise SyncError("bad_param", "beam needs params.start+params.end, or entity.position + params.length_m")
    ang = math.radians(_num(p, "angle_deg", "rotation_deg", default=0.0))
    ux, uy = math.cos(ang), math.sin(ang)
    x, y, z = ent.position
    if str(p.get("position_ref", "start")).lower() == "center":
        return (x - ux * L / 2, y - uy * L / 2, z), (x + ux * L / 2, y + uy * L / 2, z)
    return (x, y, z), (x + ux * L, y + uy * L, z)


def _apply_beam(pm, eid, ent: EntityIn, existing) -> List[str]:
    warns: List[str] = []
    s, e = _beam_endpoints(ent)
    radius = _num(ent.params, "snap_radius_m", default=BEAM_SNAP_RADIUS_M, positive=True)
    nodes = []
    for label, pt in (("start", s), ("end", e)):
        n = nearest_column_node(pm, bim_to_model(*pt), radius)
        if n is None:
            raise SyncError("no_support_column",
                            f"no column node within {radius:.2f} m of beam {label} "
                            f"({pt[0]:.3f}, {pt[1]:.3f}, {pt[2]:.3f}). Place/sync the column first.", 422)
        nodes.append(n)
    if nodes[0].id == nodes[1].id:
        raise SyncError("bad_param", "both beam ends snap to the same column node (beam too short?)")
    b, h = _section(ent.params, 230.0, 450.0, warns, "beam")
    grade, fcu, defaulted = parse_grade(ent.params.get("concrete_grade"))
    if defaulted:
        warns.append("concrete_grade not supplied, defaulted to C30")
    if existing:
        mem = pm.members[existing["id"]]
        mem.i, mem.j, mem.b_mm, mem.h_mm, mem.grade, mem.fcu = nodes[0].id, nodes[1].id, b, h, grade, fcu
    else:
        mem = MemberRec(id=f"BM-{_next(pm, 'BM'):04d}", entity_id=eid, kind="beam",
                        i=nodes[0].id, j=nodes[1].id, b_mm=b, h_mm=h, grade=grade, fcu=fcu)
        pm.members[mem.id] = mem
        pm.entity_index[eid] = {"kind": "beam", "id": mem.id}
    return warns


def _apply_slab(pm, eid, ent: EntityIn, existing) -> List[str]:
    warns: List[str] = []
    poly = _clean_polygon(ent.params.get("polygon") or ent.params.get("room_polygon"))
    area = polygon_area(poly)
    t = _num(ent.params, "thickness_mm", "thickness", "depth_mm", positive=True)
    if t is None:
        t = DEFAULT_SLAB_T_MM
        warns.append(f"slab thickness not supplied, defaulted to {DEFAULT_SLAB_T_MM:.0f} mm")
    else:
        t = _to_mm(t, "thickness", warns)
    fin = _num(ent.params, "finishes_kPa", "finishes")
    if fin is None:
        fin = DEFAULT_FINISHES_KPA
        warns.append(f"finishes not supplied, defaulted to {DEFAULT_FINISHES_KPA} kPa")
    extra = _num(ent.params, "partitions_kPa", default=0.0)
    z = ent.position[2] if ent.position else _num(ent.params, "level_z", default=0.0)
    if ent.position is None and "level_z" not in ent.params:
        warns.append("slab level not supplied (position.z / params.level_z): assumed z=0; beams at other levels will not be matched")
    DL = CONCRETE_DENSITY * t / 1000.0 + fin + extra
    fields = dict(polygon=[[p[0], p[1]] for p in poly], z=z, thickness_mm=t, finishes_kPa=fin + extra,
                  area_m2=area, DL_kPa=DL,
                  support_tol_m=_num(ent.params, "support_tol_m", default=SLAB_SUPPORT_TOL_M, positive=True),
                  elev_tol_m=_num(ent.params, "elev_tol_m", default=SLAB_ELEV_TOL_M, positive=True))
    if existing:
        for k, v in fields.items():
            setattr(pm.slabs[existing["id"]], k, v)
    else:
        sl = SlabRec(id=f"SL-{_next(pm, 'SL'):04d}", entity_id=eid, **fields)
        pm.slabs[sl.id] = sl
        pm.entity_index[eid] = {"kind": "slab", "id": sl.id}
    return warns


def _delete(pm: ProjectModel, eid: str) -> Dict[str, Any]:
    ref = pm.entity_index.pop(eid, None)
    if ref is None:
        return {"deleted": False, "reason": "entity was never synced", "warnings": []}
    warns: List[str] = []
    if ref["kind"] == "slab":
        pm.slabs.pop(ref["id"], None)
    else:
        pm.members.pop(ref["id"], None)
        prune_orphan_nodes(pm)
    recompute_slab_loads(pm)
    warns += validate_model(pm)
    return {"deleted": True, "structural_member_id": ref["id"], "warnings": warns}


def validate_model(pm: ProjectModel) -> List[str]:
    cols = _column_node_ids(pm)
    out = []
    for m in pm.members.values():
        if m.kind == "beam" and (m.i not in cols or m.j not in cols):
            out.append(f"beam {m.id} has an end that is no longer supported by a column")
    for s in pm.slabs.values():
        if s.unsupported_kN > 1e-6:
            pct = 100.0 * s.unsupported_kN / (s.DL_kPa * s.area_m2)
            out.append(f"slab {s.id}: {pct:.0f}% of its load has no supporting beam yet")
    return out


# ----------------------------------------------------------------------------- results
def reinforcement_defaults() -> Dict[str, Any]:
    return {"main_grade": "Y", "fy_main": FY_MAIN_Y, "link_grade": "R", "fy_link": FY_LINK_R}


def describe_entity(pm: ProjectModel, eid: str) -> Dict[str, Any]:
    ref = pm.entity_index.get(eid)
    if ref is None:
        raise SyncError("not_synced", f"entity '{eid}' has no structural member in project '{pm.project_id}'", 404)
    base = {"project_id": pm.project_id, "bim_entity_id": eid, "kind": ref["kind"], "code": "BS8110",
            "reinforcement": reinforcement_defaults(), "requires_design": True}
    if ref["kind"] == "slab":
        s = pm.slabs[ref["id"]]
        return {**base, "slab_id": s.id, "structural_member_id": s.id, "section": {"thickness_mm": s.thickness_mm},
                "concrete": None, "geometry": {"area_m2": s.area_m2, "polygon": s.polygon, "level_z": s.z},
                "loads": {"selfweight_kPa": CONCRETE_DENSITY * s.thickness_mm / 1000.0,
                          "finishes_kPa": s.finishes_kPa, "DL_kPa": s.DL_kPa,
                          "DL_ULS_kPa": GAMMA_G * s.DL_kPa,
                          "supporting_beams": [{"id": k, "total_kN": v} for k, v in sorted(s.beam_totals.items())],
                          "unsupported_kN": s.unsupported_kN}}
    m = pm.members[ref["id"]]
    ni, nj = pm.nodes[m.i], pm.nodes[m.j]
    geom = {"length_m": member_length(pm, m),
            "start_bim": list(model_to_bim(*_node_xyz(ni))), "end_bim": list(model_to_bim(*_node_xyz(nj))),
            "nodes": [{"id": n.id, "X": n.X, "Y": n.Y, "Z": n.Z} for n in (ni, nj)]}
    common = {**base, "structural_member_id": m.id, "section": {"b_mm": m.b_mm, "h_mm": m.h_mm},
              "concrete": {"grade": m.grade, "fcu": m.fcu}, "geometry": geom}
    if m.kind == "column":
        sw = self_weight_kN(pm, m)
        gk = column_gk_kN(pm, m)
        common["loads"] = {"self_weight_kN": sw, "Gk_kN": gk, "Axial_kN": GAMMA_G * gk,
                           "basis": "1.4 x (self-weight + simply-supported dead reactions from beams above); no live load, no continuity"}
    else:
        w = beam_dl_kN_per_m(pm, m)
        common["loads"] = {"self_weight_kN_per_m": w["self_weight"], "slab_DL_kN_per_m": w["slab"],
                           "DL_kN_per_m": w["total"], "DL_ULS_kN_per_m": GAMMA_G * w["total"],
                           "supported_slabs": sorted(s.id for s in pm.slabs.values() if m.id in s.beam_totals),
                           "basis": "characteristic dead load, UDL over clear span; no live load"}
    return common


def _sync_result(pm: ProjectModel, kind: str, eid: str, warns: List[str]) -> Dict[str, Any]:
    d = describe_entity(pm, eid)
    out: Dict[str, Any] = {"bim_entity_id": eid, "warnings": warns + validate_model(pm)}
    if kind == "column":
        sw = d["loads"]["self_weight_kN"]
        out.update(structural_member_id=d["structural_member_id"], nodes=d["geometry"]["nodes"],
                   design_summary={"Axial_kN": round(GAMMA_G * sw, 3), "Gk_kN": round(sw, 3),
                                   "load_basis": "self-weight only, 1.4Gk (preliminary)",
                                   "requires_design": True})
    elif kind == "beam":
        out.update(structural_member_id=d["structural_member_id"], span_m=round(d["geometry"]["length_m"], 4),
                   nodes=d["geometry"]["nodes"], requires_design=True)
    else:
        out.update(slab_id=d["slab_id"], area_m2=round(d["geometry"]["area_m2"], 4),
                   estimated_DL_kPa=round(d["loads"]["DL_kPa"], 3),
                   supporting_beams=d["loads"]["supporting_beams"], unsupported_kN=d["loads"]["unsupported_kN"],
                   requires_design=True)
    return out


def apply_sync(pm: ProjectModel, trigger: str, ent: EntityIn) -> Dict[str, Any]:
    if trigger not in TRIGGERS:
        raise SyncError("bad_trigger", f"trigger must be one of {', '.join(TRIGGERS)}")
    if ent.type not in STRUCTURAL_TYPES:
        return {"ignored": True, "reason": f"entity type '{ent.type}' is not structural-synced"}
    if trigger == "element_deleted":
        if not ent.id:
            raise SyncError("missing_entity_id", "element_deleted needs entity.id")
        return _delete(pm, ent.id)
    if trigger == "element_modified" and not ent.id:
        raise SyncError("missing_entity_id", "element_modified needs entity.id so the existing member can be updated")
    eid = ent.id or f"bim-{uuid.uuid4().hex[:12]}"
    existing = pm.entity_index.get(eid)
    warns: List[str] = []
    if existing and existing["kind"] != ent.type:
        raise SyncError("type_changed", f"entity '{eid}' was synced as {existing['kind']}; delete and re-add to change type", 409)
    if trigger == "element_modified" and not existing:
        warns.append("element_modified for an entity that was never synced: created it")
    handler = {"column": _apply_column, "beam": _apply_beam, "slab": _apply_slab}[ent.type]
    warns += handler(pm, eid, ent, existing)
    recompute_slab_loads(pm)
    return _sync_result(pm, ent.type, eid, warns)


# ----------------------------------------------------------------------------- column design payload
def column_design_payload(detail: Dict[str, Any]) -> Dict[str, Any]:
    """Body for POST /api/structural/columns/design. ASSUMED field names - confirm against the router's
    request schema and edit THIS function only."""
    return {"b_mm": detail["section"]["b_mm"], "h_mm": detail["section"]["h_mm"],
            "height_m": detail["geometry"]["length_m"], "fcu": detail["concrete"]["fcu"],
            "fy": FY_MAIN_Y, "fyv": FY_LINK_R, "N_kN": detail["loads"]["Axial_kN"],
            "M_x_kNm": 0.0, "M_y_kNm": 0.0, "code": "BS8110", "preliminary": True}


# ----------------------------------------------------------------------------- PyNite model builder
def build_pynite_model(pm: ProjectModel, model_factory: Optional[Callable[[], Any]] = None):
    """Rebuild a PyNite FEModel3D from the records. `model_factory` is for tests."""
    import inspect
    if model_factory is None:
        from PyNite import FEModel3D as model_factory  # type: ignore
    m = model_factory()
    for n in pm.nodes.values():
        m.add_node(n.id, n.X, n.Y, n.Z)

    new_api = "material_name" in inspect.signature(m.add_member).parameters
    done = set()
    for mem in pm.members.values():
        sp, cp = section_props(mem.b_mm, mem.h_mm), concrete_props(mem.fcu)
        if new_api:
            mat, sec = f"{mem.grade}", f"{int(mem.b_mm)}x{int(mem.h_mm)}"
            if ("m", mat) not in done:
                m.add_material(mat, cp["E"], cp["G"], cp["nu"], cp["rho"])
                done.add(("m", mat))
            if ("s", sec) not in done:
                m.add_section(sec, sp["A"], sp["Iy"], sp["Iz"], sp["J"])
                done.add(("s", sec))
            m.add_member(mem.id, mem.i, mem.j, mat, sec)
        else:
            m.add_member(mem.id, mem.i, mem.j, cp["E"], cp["G"], sp["Iy"], sp["Iz"], sp["J"], sp["A"])

    for n in pm.nodes.values():
        if is_support_node(pm, n.id):
            m.def_support(n.id, support_DX=True, support_DY=True, support_DZ=True,
                          support_RX=True, support_RY=True, support_RZ=True)
    for mem in pm.members.values():
        if mem.kind == "beam":
            w = -beam_dl_kN_per_m(pm, mem)["total"]       # gravity = -Y
            m.add_member_dist_load(mem.id, "FY", w, w, case="D")
    m.add_load_combo("1.4DL", {"D": GAMMA_G})
    return m
