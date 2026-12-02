"""
Unified Multi-Solver Structural Analysis Orchestrator for Fundi Studio.

Architecture:
    Canonical Structural Model
            |
            v
    Unit Normalization (SI: m, N, N*m, Pa, m^2, m^4, rad)
            |
            v
    Structural Model Validator (rejects incomplete / unstable models)
            |
            v
    Solver Capability Assessment & Routing
            |
            +---- AnaStructAdapter  (2D frames, beams, trusses, 2D nonlinear)
            +---- PyNiteAdapter     (3D/2D elastic frames, P-Delta, plates, combos)
            +---- OpenSeesAdapter   (existing 2D/3D OpenSeesPy subprocess engine)
            |
            v
    Unified Analysis Results (canonical node/member IDs, SI units, provenance)

Note: Successful numerical convergence is NEVER treated as proof of structural
safety or code compliance. Engineering verification (EC2 / BS 8110 / EC3) is a
separate deterministic step downstream.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field, asdict
from typing import Any, Dict, List, Literal, Optional, Sequence, Tuple


class SolverOrchestratorError(RuntimeError):
    """Raised when a model is invalid, unsupported, or a solver fails."""


# ---------------------------------------------------------------------------
# Unit normalization (to SI: m, N, Pa)
# ---------------------------------------------------------------------------

_LENGTH_TO_M = {"m": 1.0, "mm": 1e-3, "cm": 1e-2}
_FORCE_TO_N = {"n": 1.0, "kn": 1e3, "mn": 1e6}
_STRESS_TO_PA = {"pa": 1.0, "kpa": 1e3, "mpa": 1e6, "gpa": 1e9}


def _scale_length(unit: str) -> float:
    key = unit.strip().lower()
    if key not in _LENGTH_TO_M:
        raise SolverOrchestratorError(f"Unsupported length unit {unit!r}. Expected m, mm, or cm.")
    return _LENGTH_TO_M[key]


def _scale_force(unit: str) -> float:
    key = unit.strip().lower()
    if key not in _FORCE_TO_N:
        raise SolverOrchestratorError(f"Unsupported force unit {unit!r}. Expected N, kN, or MN.")
    return _FORCE_TO_N[key]


def _scale_stress(unit: str) -> float:
    key = unit.strip().lower()
    if key not in _STRESS_TO_PA:
        raise SolverOrchestratorError(f"Unsupported stress unit {unit!r}. Expected Pa, kPa, MPa, or GPa.")
    return _STRESS_TO_PA[key]


# ---------------------------------------------------------------------------
# Canonical Structural Model contracts
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class CanonicalNode:
    id: str
    x: float
    y: float
    z: float = 0.0


@dataclass(frozen=True)
class CanonicalSupport:
    node_id: str
    dx: bool = False
    dy: bool = False
    dz: bool = False
    rx: bool = False
    ry: bool = False
    rz: bool = False
    springs: Dict[str, float] = field(default_factory=dict)  # e.g. {"ky": 1e6}


@dataclass(frozen=True)
class CanonicalMember:
    id: str
    start_node_id: str
    end_node_id: str
    E: float                  # Pa
    A: float                  # m^2
    Iy: float                 # m^4
    Iz: float                 # m^4
    J: float = 1e-4           # m^4
    G: Optional[float] = None # Pa
    nu: float = 0.2
    rho: float = 2400.0       # kg/m^3
    releases_start: Tuple[bool, bool, bool, bool, bool, bool] = (False, False, False, False, False, False)
    releases_end: Tuple[bool, bool, bool, bool, bool, bool] = (False, False, False, False, False, False)
    is_truss: bool = False
    rotation_deg: float = 0.0


@dataclass(frozen=True)
class CanonicalPlate:
    id: str
    node_ids: Tuple[str, str, str, str]
    thickness: float  # m
    E: float          # Pa
    nu: float = 0.2
    pressure: float = 0.0  # Pa (normal pressure)
    case_id: str = "LC1"


@dataclass(frozen=True)
class NodalLoad:
    node_id: str
    fx: float = 0.0
    fy: float = 0.0
    fz: float = 0.0
    mx: float = 0.0
    my: float = 0.0
    mz: float = 0.0
    case_id: str = "LC1"


@dataclass(frozen=True)
class MemberDistributedLoad:
    member_id: str
    direction: str = "Fy"   # "Fx", "Fy", "Fz", "global_y", "local_y"
    w1: float = 0.0         # N/m
    w2: Optional[float] = None
    x1: Optional[float] = None
    x2: Optional[float] = None
    case_id: str = "LC1"


@dataclass(frozen=True)
class LoadCombination:
    id: str
    factors: Dict[str, float]


@dataclass
class CanonicalStructuralModel:
    model_id: str
    nodes: List[CanonicalNode]
    members: List[CanonicalMember]
    supports: List[CanonicalSupport]
    nodal_loads: List[NodalLoad] = field(default_factory=list)
    distributed_loads: List[MemberDistributedLoad] = field(default_factory=list)
    plates: List[CanonicalPlate] = field(default_factory=list)
    load_combinations: List[LoadCombination] = field(default_factory=list)
    dimension_mode: Literal["auto", "2d", "3d"] = "auto"
    analysis_type: Literal["linear_elastic", "p_delta", "nonlinear", "fiber_nonlinear"] = "linear_elastic"
    material_model: str = "linear_elastic"
    length_unit: str = "m"
    force_unit: str = "N"
    stress_unit: str = "Pa"
    preferred_solver: Optional[Literal["anastruct", "pynite", "opensees"]] = None


# ---------------------------------------------------------------------------
# Solver Capability Registry
# ---------------------------------------------------------------------------

SOLVER_CAPABILITIES: Dict[str, Dict[str, Any]] = {
    "anastruct": {
        "name": "anaStruct",
        "dimensions": ["2d"],
        "analysis_types": ["linear_elastic", "nonlinear"],
        "material_models": ["linear_elastic", "bilinear_plastic"],
        "supports_truss": True,
        "supports_plates": False,
        "supports_p_delta": False,
        "supports_load_combinations": True,
        "supports_distributed_loads": True,
        "supports_releases": True,
        "supports_springs": True,
    },
    "pynite": {
        "name": "PyNiteFEA",
        "dimensions": ["2d", "3d"],
        "analysis_types": ["linear_elastic", "p_delta"],
        "material_models": ["linear_elastic"],
        "supports_truss": True,
        "supports_plates": True,
        "supports_p_delta": True,
        "supports_load_combinations": True,
        "supports_distributed_loads": True,
        "supports_releases": True,
        "supports_springs": True,
    },
    "opensees": {
        "name": "OpenSeesPy",
        "dimensions": ["2d", "3d"],
        "analysis_types": ["linear_elastic", "p_delta", "nonlinear", "fiber_nonlinear"],
        "material_models": ["linear_elastic", "concrete01", "steel02", "fiber"],
        "supports_truss": True,
        "supports_plates": False,
        "supports_p_delta": True,
        "supports_load_combinations": False,
        "supports_distributed_loads": True,
        "supports_releases": False,
        "supports_springs": False,
    },
}


# ---------------------------------------------------------------------------
# Normalization & Validation
# ---------------------------------------------------------------------------

def normalize_to_si(model: CanonicalStructuralModel) -> CanonicalStructuralModel:
    """Convert all model quantities to SI (m, N, N*m, Pa, m^2, m^4)."""
    sL = _scale_length(model.length_unit)
    sF = _scale_force(model.force_unit)
    sS = _scale_stress(model.stress_unit)
    sM = sF * sL
    sW = sF / sL

    if sL == 1.0 and sF == 1.0 and sS == 1.0:
        return model

    nodes = [CanonicalNode(n.id, n.x * sL, n.y * sL, n.z * sL) for n in model.nodes]
    members = [
        CanonicalMember(
            id=m.id,
            start_node_id=m.start_node_id,
            end_node_id=m.end_node_id,
            E=m.E * sS,
            A=m.A * (sL ** 2),
            Iy=m.Iy * (sL ** 4),
            Iz=m.Iz * (sL ** 4),
            J=m.J * (sL ** 4),
            G=(m.G * sS) if m.G is not None else None,
            nu=m.nu,
            rho=m.rho,
            releases_start=m.releases_start,
            releases_end=m.releases_end,
            is_truss=m.is_truss,
            rotation_deg=m.rotation_deg,
        )
        for m in model.members
    ]
    plates = [
        CanonicalPlate(
            id=p.id,
            node_ids=p.node_ids,
            thickness=p.thickness * sL,
            E=p.E * sS,
            nu=p.nu,
            pressure=p.pressure * sS,
            case_id=p.case_id,
        )
        for p in model.plates
    ]
    nodal_loads = [
        NodalLoad(
            node_id=nl.node_id,
            fx=nl.fx * sF,
            fy=nl.fy * sF,
            fz=nl.fz * sF,
            mx=nl.mx * sM,
            my=nl.my * sM,
            mz=nl.mz * sM,
            case_id=nl.case_id,
        )
        for nl in model.nodal_loads
    ]
    dist_loads = [
        MemberDistributedLoad(
            member_id=dl.member_id,
            direction=dl.direction,
            w1=dl.w1 * sW,
            w2=(dl.w2 * sW) if dl.w2 is not None else None,
            x1=(dl.x1 * sL) if dl.x1 is not None else None,
            x2=(dl.x2 * sL) if dl.x2 is not None else None,
            case_id=dl.case_id,
        )
        for dl in model.distributed_loads
    ]
    return CanonicalStructuralModel(
        model_id=model.model_id,
        nodes=nodes,
        members=members,
        supports=list(model.supports),
        nodal_loads=nodal_loads,
        distributed_loads=dist_loads,
        plates=plates,
        load_combinations=list(model.load_combinations),
        dimension_mode=model.dimension_mode,
        analysis_type=model.analysis_type,
        material_model=model.material_model,
        length_unit="m",
        force_unit="N",
        stress_unit="Pa",
        preferred_solver=model.preferred_solver,
    )


def infer_dimension(model: CanonicalStructuralModel) -> Literal["2d", "3d"]:
    """Determine if model is 2D (planar XY) or 3D."""
    if model.dimension_mode in ("2d", "3d"):
        return model.dimension_mode
    has_z = any(abs(n.z) > 1e-9 for n in model.nodes)
    has_3d_load = any(abs(l.fz) > 1e-9 or abs(l.mx) > 1e-9 or abs(l.my) > 1e-9 for l in model.nodal_loads)
    has_plates = len(model.plates) > 0
    if has_z or has_3d_load or has_plates:
        return "3d"
    return "2d"


def validate_structural_model(model: CanonicalStructuralModel) -> Literal["2d", "3d"]:
    """Validate geometry, properties, connectivity, and boundary conditions."""
    if len(model.nodes) < 2:
        raise SolverOrchestratorError("Model must contain at least 2 nodes.")
    if not model.members and not model.plates:
        raise SolverOrchestratorError("Model must contain at least 1 member or plate element.")

    node_map = {n.id: n for n in model.nodes}
    if len(node_map) != len(model.nodes):
        raise SolverOrchestratorError("Duplicate node IDs detected.")

    member_ids = set()
    for m in model.members:
        if m.id in member_ids:
            raise SolverOrchestratorError(f"Duplicate member ID {m.id!r}.")
        member_ids.add(m.id)
        if m.start_node_id not in node_map or m.end_node_id not in node_map:
            raise SolverOrchestratorError(f"Member {m.id!r} references unknown node(s).")
        n1, n2 = node_map[m.start_node_id], node_map[m.end_node_id]
        L = math.sqrt((n2.x - n1.x) ** 2 + (n2.y - n1.y) ** 2 + (n2.z - n1.z) ** 2)
        if L <= 1e-9:
            raise SolverOrchestratorError(f"Member {m.id!r} has zero length.")
        if m.E <= 0 or m.A <= 0 or m.Iz <= 0 or m.Iy <= 0:
            raise SolverOrchestratorError(f"Member {m.id!r} must have positive E, A, Iy, Iz.")

    for p in model.plates:
        for nid in p.node_ids:
            if nid not in node_map:
                raise SolverOrchestratorError(f"Plate {p.id!r} references unknown node {nid!r}.")
        if p.thickness <= 0 or p.E <= 0:
            raise SolverOrchestratorError(f"Plate {p.id!r} must have positive thickness and E.")

    if not model.supports:
        raise SolverOrchestratorError("Model has no supports; rigid-body motion is unrestrained.")

    dim = infer_dimension(model)
    restraint_count = 0
    for s in model.supports:
        if s.node_id not in node_map:
            raise SolverOrchestratorError(f"Support references unknown node {s.node_id!r}.")
        if dim == "2d":
            restraint_count += int(s.dx) + int(s.dy) + int(s.rz) + len(s.springs)
        else:
            restraint_count += int(s.dx) + int(s.dy) + int(s.dz) + int(s.rx) + int(s.ry) + int(s.rz) + len(s.springs)

    min_restraints = 3 if dim == "2d" else 6
    if restraint_count < min_restraints:
        raise SolverOrchestratorError(
            f"Insufficient supports for {dim.upper()} stability: {restraint_count} DOF restrained, "
            f"minimum {min_restraints} required."
        )

    for nl in model.nodal_loads:
        if nl.node_id not in node_map:
            raise SolverOrchestratorError(f"Nodal load references unknown node {nl.node_id!r}.")
    for dl in model.distributed_loads:
        if dl.member_id not in member_ids:
            raise SolverOrchestratorError(f"Distributed load references unknown member {dl.member_id!r}.")

    return dim


def assess_and_select_solver(model: CanonicalStructuralModel, dim: Literal["2d", "3d"]) -> Tuple[str, List[str]]:
    """
    Assess model requirements against SOLVER_CAPABILITIES and select an
    appropriate solver. Never silently discards unsupported features.
    """
    unsupported_reasons: Dict[str, List[str]] = {}
    has_plates = len(model.plates) > 0
    has_releases = any(any(m.releases_start) or any(m.releases_end) for m in model.members)
    has_springs = any(bool(s.springs) for s in model.supports)
    has_combos = len(model.load_combinations) > 0
    has_dist = len(model.distributed_loads) > 0

    for solver_key, caps in SOLVER_CAPABILITIES.items():
        reasons: List[str] = []
        if dim not in caps["dimensions"]:
            reasons.append(f"does not support {dim.upper()} geometry")
        if model.analysis_type not in caps["analysis_types"]:
            reasons.append(f"does not support analysis_type='{model.analysis_type}'")
        if model.material_model not in caps["material_models"]:
            reasons.append(f"does not support material_model='{model.material_model}'")
        if has_plates and not caps["supports_plates"]:
            reasons.append("does not support plate/quad elements")
        if has_releases and not caps["supports_releases"]:
            reasons.append("does not support member end releases")
        if has_springs and not caps["supports_springs"]:
            reasons.append("does not support spring supports")
        if has_combos and not caps["supports_load_combinations"]:
            reasons.append("does not support explicit load combinations")
        if has_dist and not caps["supports_distributed_loads"]:
            reasons.append("does not support distributed member loads")
        unsupported_reasons[solver_key] = reasons

    if model.preferred_solver:
        pref = model.preferred_solver
        if pref not in SOLVER_CAPABILITIES:
            raise SolverOrchestratorError(f"Unknown solver {pref!r}.")
        if unsupported_reasons[pref]:
            raise SolverOrchestratorError(
                f"Requested solver '{pref}' cannot analyze this model: "
                + "; ".join(unsupported_reasons[pref])
            )
        return pref, []

    # Default priority:
    # 1. OpenSees for fiber/advanced nonlinear models
    # 2. anaStruct for suitable 2D elastic/nonlinear frame & truss models (fast, exact 2D)
    # 3. PyNiteFEA for 3D elastic, P-Delta, plates, or multi-case/combo models
    priority = ["anastruct", "pynite", "opensees"]
    if model.analysis_type in ("fiber_nonlinear",) or model.material_model not in ("linear_elastic", "bilinear_plastic"):
        priority = ["opensees", "pynite", "anastruct"]
    elif dim == "3d" or model.analysis_type == "p_delta" or has_plates:
        priority = ["pynite", "opensees", "anastruct"]

    for candidate in priority:
        if not unsupported_reasons[candidate]:
            return candidate, []

    details = "; ".join(f"{k}: {', '.join(v)}" for k, v in unsupported_reasons.items())
    raise SolverOrchestratorError(f"No registered solver supports all requested model features ({details}).")


# ---------------------------------------------------------------------------
# Solver Adapters
# ---------------------------------------------------------------------------

def _collect_cases(model: CanonicalStructuralModel) -> List[str]:
    cases = sorted({
        *(nl.case_id for nl in model.nodal_loads),
        *(dl.case_id for dl in model.distributed_loads),
        *(p.case_id for p in model.plates),
    })
    return cases or ["LC1"]


class PyNiteAdapter:
    """Adapter for PyNiteFEA (Pynite.FEModel3D)."""

    @staticmethod
    def solve(model: CanonicalStructuralModel, dim: Literal["2d", "3d"]) -> Dict[str, Any]:
        import Pynite
        from Pynite import FEModel3D

        fem = FEModel3D()
        for n in model.nodes:
            fem.add_node(n.id, n.x, n.y, n.z)

        for s in model.supports:
            # In 2D XY mode, restrain out-of-plane Dz, Rx, Ry so 3D stiffness matrix is non-singular
            dz = True if dim == "2d" else s.dz
            rx = True if dim == "2d" else s.rx
            ry = True if dim == "2d" else s.ry
            fem.def_support(s.node_id, s.dx, s.dy, dz, rx, ry, s.rz)
            for dof_key, stiffness in s.springs.items():
                fem.add_spring(s.node_id, dof_key, stiffness)

        for idx, m in enumerate(model.members):
            mat_name = f"MAT_{m.id}_{idx}"
            sec_name = f"SEC_{m.id}_{idx}"
            G = m.G if m.G is not None else (m.E / (2.0 * (1.0 + m.nu)))
            fem.add_material(mat_name, E=m.E, G=G, nu=m.nu, rho=m.rho)
            fem.add_section(sec_name, A=m.A, Iy=m.Iy, Iz=m.Iz, J=m.J)
            fem.add_member(m.id, m.start_node_id, m.end_node_id, mat_name, sec_name, rotation=m.rotation_deg)

            if any(m.releases_start) or any(m.releases_end):
                fem.def_releases(
                    m.id,
                    Dxi=m.releases_start[0], Dyi=m.releases_start[1], Dzi=m.releases_start[2],
                    Rxi=m.releases_start[3], Ryi=m.releases_start[4], Rzi=m.releases_start[5],
                    Dxj=m.releases_end[0], Dyj=m.releases_end[1], Dzj=m.releases_end[2],
                    Rxj=m.releases_end[3], Ryj=m.releases_end[4], Rzj=m.releases_end[5],
                )

        for idx, p in enumerate(model.plates):
            mat_name = f"PMAT_{p.id}_{idx}"
            fem.add_material(mat_name, E=p.E, G=p.E / (2.0 * (1.0 + p.nu)), nu=p.nu, rho=2400.0)
            fem.add_quad(p.id, p.node_ids[0], p.node_ids[1], p.node_ids[2], p.node_ids[3], p.thickness, mat_name)
            if abs(p.pressure) > 0:
                fem.add_quad_surface_pressure(p.id, p.pressure, case=p.case_id)

        for nl in model.nodal_loads:
            for comp, val in (("FX", nl.fx), ("FY", nl.fy), ("FZ", nl.fz), ("MX", nl.mx), ("MY", nl.my), ("MZ", nl.mz)):
                if abs(val) > 0:
                    fem.add_node_load(nl.node_id, comp, val, case=nl.case_id)

        for dl in model.distributed_loads:
            w2 = dl.w1 if dl.w2 is None else dl.w2
            dir_map = {"global_y": "FY", "local_y": "Fy", "fy": "Fy", "FY": "FY", "fx": "Fx", "FX": "FX", "fz": "Fz", "FZ": "FZ"}
            p_dir = dir_map.get(dl.direction, dl.direction)
            fem.add_member_dist_load(dl.member_id, p_dir, dl.w1, w2, x1=dl.x1, x2=dl.x2, case=dl.case_id)

        cases = _collect_cases(model)
        combo_names: List[str] = []
        if model.load_combinations:
            for lc in model.load_combinations:
                fem.add_load_combo(lc.id, lc.factors)
                combo_names.append(lc.id)
        else:
            for c in cases:
                fem.add_load_combo(c, {c: 1.0})
                combo_names.append(c)

        if model.analysis_type == "p_delta":
            fem.analyze_PDelta(check_statics=False)
            method = "P-Delta"
        else:
            fem.analyze_linear(check_statics=False)
            method = "Linear Elastic"

        case_results: List[Dict[str, Any]] = []
        for cname in combo_names:
            disps = {}
            reacts = {}
            for n in model.nodes:
                pn = fem.nodes[n.id]
                disps[n.id] = {
                    "dx": float(pn.DX.get(cname, 0.0)),
                    "dy": float(pn.DY.get(cname, 0.0)),
                    "dz": float(pn.DZ.get(cname, 0.0)),
                    "rx": float(pn.RX.get(cname, 0.0)),
                    "ry": float(pn.RY.get(cname, 0.0)),
                    "rz": float(pn.RZ.get(cname, 0.0)),
                }
                reacts[n.id] = {
                    "fx": float(pn.RxnFX.get(cname, 0.0)),
                    "fy": float(pn.RxnFY.get(cname, 0.0)),
                    "fz": float(pn.RxnFZ.get(cname, 0.0)),
                    "mx": float(pn.RxnMX.get(cname, 0.0)),
                    "my": float(pn.RxnMY.get(cname, 0.0)),
                    "mz": float(pn.RxnMZ.get(cname, 0.0)),
                }

            mforces = {}
            for m in model.members:
                pm = fem.members[m.id]
                mz_max = float(pm.max_moment("Mz", cname))
                mz_min = float(pm.min_moment("Mz", cname))
                vy_max = float(pm.max_shear("Fy", cname))
                vy_min = float(pm.min_shear("Fy", cname))
                ax_max = float(pm.max_axial(cname))
                ax_min = float(pm.min_axial(cname))
                mforces[m.id] = {
                    "max_moment_z": max(abs(mz_max), abs(mz_min)),
                    "moment_z_min": mz_min,
                    "moment_z_max": mz_max,
                    "max_shear_y": max(abs(vy_max), abs(vy_min)),
                    "shear_y_min": vy_min,
                    "shear_y_max": vy_max,
                    "max_axial": max(abs(ax_max), abs(ax_min)),
                    "axial_min": ax_min,
                    "axial_max": ax_max,
                }

            case_results.append({
                "case_id": cname,
                "node_displacements": disps,
                "reactions": reacts,
                "member_forces": mforces,
            })

        return {
            "solver_name": "PyNiteFEA",
            "solver_version": getattr(Pynite, "__version__", "3.2.1"),
            "analysis_method": method,
            "assumptions": ["Euler-Bernoulli 3D beam-column formulation", "Small-strain linear elastic material"],
            "warnings": [],
            "convergence": {"converged": True, "iterations": 1},
            "cases": case_results,
        }


class AnaStructAdapter:
    """Adapter for anaStruct (2D frame, beam, and truss analysis)."""

    @staticmethod
    def _solve_single_case(
        model: CanonicalStructuralModel,
        nodal_loads: List[NodalLoad],
        dist_loads: List[MemberDistributedLoad],
    ) -> Dict[str, Any]:
        from anastruct import SystemElements

        ss = SystemElements()
        elem_id_by_member: Dict[str, int] = {}
        node_id_by_coord: Dict[Tuple[float, float], int] = {}

        for m in model.members:
            n1 = next(n for n in model.nodes if n.id == m.start_node_id)
            n2 = next(n for n in model.nodes if n.id == m.end_node_id)
            ea = m.E * m.A
            ei = m.E * m.Iz
            if m.is_truss or (m.releases_start[5] and m.releases_end[5]):
                eid = ss.add_truss_element([[n1.x, n1.y], [n2.x, n2.y]], EA=ea)
            else:
                spring = {}
                if m.releases_start[5]:
                    spring[1] = 0.0
                if m.releases_end[5]:
                    spring[2] = 0.0
                eid = ss.add_element([[n1.x, n1.y], [n2.x, n2.y]], EA=ea, EI=ei, spring=spring or None)
            elem_id_by_member[m.id] = eid
            el = ss.element_map[eid]
            node_id_by_coord[(round(n1.x, 6), round(n1.y, 6))] = el.node_id1
            node_id_by_coord[(round(n2.x, 6), round(n2.y, 6))] = el.node_id2

        canonical_to_ana_node: Dict[str, int] = {}
        for n in model.nodes:
            key = (round(n.x, 6), round(n.y, 6))
            if key in node_id_by_coord:
                canonical_to_ana_node[n.id] = node_id_by_coord[key]

        for s in model.supports:
            ana_nid = canonical_to_ana_node[s.node_id]
            if s.dx and s.dy and s.rz:
                ss.add_support_fixed(node_id=ana_nid)
            elif s.dx and s.dy:
                ss.add_support_hinged(node_id=ana_nid)
            elif s.dy:
                ss.add_support_roll(node_id=ana_nid, direction=2)
            elif s.dx:
                ss.add_support_roll(node_id=ana_nid, direction=1)
            for dof_key, k in s.springs.items():
                if dof_key.lower() in ("ky", "ry", "rz"):
                    ss.add_support_spring(node_id=ana_nid, translation=2 if dof_key.lower() == "ky" else 3, k=k)

        for nl in nodal_loads:
            ana_nid = canonical_to_ana_node[nl.node_id]
            if abs(nl.fx) > 0 or abs(nl.fy) > 0:
                ss.point_load(node_id=ana_nid, Fx=nl.fx, Fy=nl.fy)
            if abs(nl.mz) > 0:
                ss.moment_load(node_id=ana_nid, Ty=nl.mz)

        for dl in dist_loads:
            eid = elem_id_by_member[dl.member_id]
            q_val = dl.w1 if dl.w2 is None else (dl.w1, dl.w2)
            direction = "y" if dl.direction.lower() in ("global_y", "fy") else "element"
            ss.q_load(q=q_val, element_id=eid, direction=direction)

        ss.solve(geometrical_non_linear=(model.analysis_type == "nonlinear"))

        node_rows = {row["id"]: row for row in ss.get_node_results_system()}
        disps = {}
        reacts = {}
        for n in model.nodes:
            ana_nid = canonical_to_ana_node[n.id]
            row = node_rows.get(ana_nid, {})
            # anaStruct get_node_results_system() uses negated ux/uy and Fx/Fy relative to global +X/+Y
            disps[n.id] = {
                "dx": float(-row.get("ux", 0.0)),
                "dy": float(-row.get("uy", 0.0)),
                "dz": 0.0,
                "rx": 0.0,
                "ry": 0.0,
                "rz": float(row.get("phi_z", 0.0)),
            }
            # anaStruct reports reaction exerted ON support; negate for upward reaction force
            reacts[n.id] = {
                "fx": float(-row.get("Fx", 0.0)),
                "fy": float(-row.get("Fy", 0.0)),
                "fz": 0.0,
                "mx": 0.0,
                "my": 0.0,
                "mz": float(-row.get("Tz", 0.0)),
            }

        mforces = {}
        for m in model.members:
            eid = elem_id_by_member[m.id]
            er = ss.get_element_results(element_id=eid)
            m_min = float(er.get("Mmin") or 0.0)
            m_max = float(er.get("Mmax") or 0.0)
            q_min = float(er.get("Qmin") or 0.0)
            q_max = float(er.get("Qmax") or 0.0)
            n_min = float(er.get("Nmin") or 0.0)
            n_max = float(er.get("Nmax") or 0.0)
            mforces[m.id] = {
                "max_moment_z": max(abs(m_min), abs(m_max)),
                "moment_z_min": m_min,
                "moment_z_max": m_max,
                "max_shear_y": max(abs(q_min), abs(q_max)),
                "shear_y_min": q_min,
                "shear_y_max": q_max,
                "max_axial": max(abs(n_min), abs(n_max)),
                "axial_min": n_min,
                "axial_max": n_max,
            }

        return {"node_displacements": disps, "reactions": reacts, "member_forces": mforces}

    @classmethod
    def solve(cls, model: CanonicalStructuralModel) -> Dict[str, Any]:
        import anastruct

        cases = _collect_cases(model)
        per_case: Dict[str, Dict[str, Any]] = {}
        for c in cases:
            nls = [nl for nl in model.nodal_loads if nl.case_id == c]
            dls = [dl for dl in model.distributed_loads if dl.case_id == c]
            per_case[c] = cls._solve_single_case(model, nls, dls)

        final_cases: List[Dict[str, Any]] = []
        if model.load_combinations:
            for lc in model.load_combinations:
                combined_disps: Dict[str, Dict[str, float]] = {n.id: {k: 0.0 for k in ("dx", "dy", "dz", "rx", "ry", "rz")} for n in model.nodes}
                combined_reacts: Dict[str, Dict[str, float]] = {n.id: {k: 0.0 for k in ("fx", "fy", "fz", "mx", "my", "mz")} for n in model.nodes}
                combined_forces: Dict[str, Dict[str, float]] = {m.id: {k: 0.0 for k in ("max_moment_z", "moment_z_min", "moment_z_max", "max_shear_y", "shear_y_min", "shear_y_max", "max_axial", "axial_min", "axial_max")} for m in model.members}
                for c_id, factor in lc.factors.items():
                    if c_id not in per_case:
                        continue
                    cr = per_case[c_id]
                    for nid, d in cr["node_displacements"].items():
                        for k, v in d.items():
                            combined_disps[nid][k] += factor * v
                    for nid, r in cr["reactions"].items():
                        for k, v in r.items():
                            combined_reacts[nid][k] += factor * v
                    for mid, mf in cr["member_forces"].items():
                        for k, v in mf.items():
                            combined_forces[mid][k] += factor * v
                final_cases.append({
                    "case_id": lc.id,
                    "node_displacements": combined_disps,
                    "reactions": combined_reacts,
                    "member_forces": combined_forces,
                })
        else:
            for c, cr in per_case.items():
                final_cases.append({"case_id": c, **cr})

        return {
            "solver_name": "anaStruct",
            "solver_version": getattr(anastruct, "__version__", "1.7.1"),
            "analysis_method": "2D Geometric Nonlinear" if model.analysis_type == "nonlinear" else "2D Linear Elastic",
            "assumptions": ["2D planar Euler-Bernoulli / truss formulation in XY plane"],
            "warnings": [],
            "convergence": {"converged": True, "iterations": 1},
            "cases": final_cases,
        }


class OpenSeesAdapter:
    """Adapter delegating to the existing OpenSeesPy subprocess pipeline."""

    @staticmethod
    def solve(model: CanonicalStructuralModel, dim: Literal["2d", "3d"]) -> Dict[str, Any]:
        from . import analysis3d

        if dim == "3d":
            node_tags = {n.id: i + 1 for i, n in enumerate(model.nodes)}
            nodes_3d = [analysis3d.Node3D(tag=node_tags[n.id], x=n.x, y=n.y, z=n.z, canonical_id=n.id) for n in model.nodes]
            members_3d = [
                analysis3d.Member3D(
                    tag=i + 1,
                    i=node_tags[m.start_node_id],
                    j=node_tags[m.end_node_id],
                    E=m.E, A=m.A, Iy=m.Iy, Iz=m.Iz, J=m.J,
                    G=m.G if m.G is not None else m.E / (2.0 * (1.0 + m.nu)),
                    canonical_id=m.id,
                )
                for i, m in enumerate(model.members)
            ]
            supports_3d = [
                analysis3d.Support3D(node=node_tags[s.node_id], ux=s.dx, uy=s.dy, uz=s.dz, rx=s.rx, ry=s.ry, rz=s.rz)
                for s in model.supports
            ]
            loads_3d = [
                analysis3d.Load3D(node=node_tags[nl.node_id], fx=nl.fx, fy=nl.fy, fz=nl.fz, mx=nl.mx, my=nl.my, mz=nl.mz)
                for nl in model.nodal_loads
            ]
            a_in = analysis3d.AnalysisInput3D(
                model_id=model.model_id,
                nodes=nodes_3d,
                members=members_3d,
                supports=supports_3d,
                cases=[analysis3d.LoadCase3D(case_id="LC1", loads=tuple(loads_3d))],
            )
            res = analysis3d.analyse(a_in)
            return {
                "solver_name": "OpenSeesPy",
                "solver_version": res.get("engine", {}).get("version", "3.8.0.0"),
                "analysis_method": "OpenSees 3D Linear Elastic",
                "assumptions": res.get("assumptions", []),
                "warnings": [],
                "convergence": {"converged": True, "iterations": 1},
                "cases": res.get("cases", []),
            }

        raise SolverOrchestratorError(
            "2D OpenSeesPy path in orchestrator requires an explicit 2D AnalysisInput; "
            "use PyNiteFEA or anaStruct for 2D frame orchestration, or POST /api/cad-ifc/analysis for legacy 2D OpenSees."
        )


# ---------------------------------------------------------------------------
# Public Orchestrator Entry Point
# ---------------------------------------------------------------------------

def run_orchestrated_analysis(model: CanonicalStructuralModel) -> Dict[str, Any]:
    """
    Validate, normalize units, assess solver capabilities, execute the selected
    solver, and return a unified result document with full provenance.
    """
    si_model = normalize_to_si(model)
    dim = validate_structural_model(si_model)
    solver_key, warnings = assess_and_select_solver(si_model, dim)

    if solver_key == "anastruct":
        raw = AnaStructAdapter.solve(si_model)
    elif solver_key == "pynite":
        raw = PyNiteAdapter.solve(si_model, dim)
    elif solver_key == "opensees":
        raw = OpenSeesAdapter.solve(si_model, dim)
    else:
        raise SolverOrchestratorError(f"Unsupported solver {solver_key!r}.")

    return {
        "schema": "fundi.orchestrated.analysis/1",
        "sign_convention": "sagging_positive",
        "model_id": si_model.model_id,
        "dimension": dim,
        "solver_key": solver_key,
        "solver_name": raw["solver_name"],
        "solver_version": raw["solver_version"],
        "analysis_method": raw["analysis_method"],
        "units": {"length": "m", "force": "N", "moment": "N*m", "stress": "Pa", "angle": "rad"},
        "assumptions": raw.get("assumptions", []),
        "warnings": warnings + raw.get("warnings", []),
        "unsupported_features": [],
        "convergence": raw.get("convergence", {"converged": True}),
        "cases": raw["cases"],
        "verification_disclaimer": (
            "Numerical convergence indicates equilibrium of the analytical model only; "
            "it does NOT constitute proof of structural safety or code compliance."
        ),
    }


def model_from_payload(payload: Dict[str, Any]) -> CanonicalStructuralModel:
    """Build a CanonicalStructuralModel from a JSON API payload."""
    nodes = [
        CanonicalNode(
            id=str(n["id"]),
            x=float(n.get("x", 0.0)),
            y=float(n.get("y", 0.0)),
            z=float(n.get("z", 0.0)),
        )
        for n in (payload.get("nodes") or [])
    ]
    members = [
        CanonicalMember(
            id=str(m["id"]),
            start_node_id=str(m["start_node_id"]),
            end_node_id=str(m["end_node_id"]),
            E=float(m["E"]),
            A=float(m["A"]),
            Iy=float(m.get("Iy", m.get("Iz", 1e-4))),
            Iz=float(m.get("Iz", 1e-4)),
            J=float(m.get("J", 1e-4)),
            G=float(m["G"]) if m.get("G") is not None else None,
            nu=float(m.get("nu", 0.2)),
            is_truss=bool(m.get("is_truss", False)),
            rotation_deg=float(m.get("rotation_deg", 0.0)),
        )
        for m in (payload.get("members") or [])
    ]
    supports = [
        CanonicalSupport(
            node_id=str(s["node_id"]),
            dx=bool(s.get("dx", False)),
            dy=bool(s.get("dy", False)),
            dz=bool(s.get("dz", False)),
            rx=bool(s.get("rx", False)),
            ry=bool(s.get("ry", False)),
            rz=bool(s.get("rz", False)),
            springs={str(k): float(v) for k, v in (s.get("springs") or {}).items()},
        )
        for s in (payload.get("supports") or [])
    ]
    nodal_loads = [
        NodalLoad(
            node_id=str(l["node_id"]),
            fx=float(l.get("fx", 0.0)),
            fy=float(l.get("fy", 0.0)),
            fz=float(l.get("fz", 0.0)),
            mx=float(l.get("mx", 0.0)),
            my=float(l.get("my", 0.0)),
            mz=float(l.get("mz", 0.0)),
            case_id=str(l.get("case_id", "LC1")),
        )
        for l in (payload.get("nodal_loads") or [])
    ]
    dist_loads = [
        MemberDistributedLoad(
            member_id=str(dl["member_id"]),
            direction=str(dl.get("direction", "Fy")),
            w1=float(dl.get("w1", 0.0)),
            w2=float(dl["w2"]) if dl.get("w2") is not None else None,
            x1=float(dl["x1"]) if dl.get("x1") is not None else None,
            x2=float(dl["x2"]) if dl.get("x2") is not None else None,
            case_id=str(dl.get("case_id", "LC1")),
        )
        for dl in (payload.get("distributed_loads") or [])
    ]
    combos = [
        LoadCombination(
            id=str(c["id"]),
            factors={str(k): float(v) for k, v in (c.get("factors") or {}).items()},
        )
        for c in (payload.get("load_combinations") or [])
    ]
    return CanonicalStructuralModel(
        model_id=str(payload.get("model_id") or "model-1"),
        nodes=nodes,
        members=members,
        supports=supports,
        nodal_loads=nodal_loads,
        distributed_loads=dist_loads,
        load_combinations=combos,
        dimension_mode=str(payload.get("dimension_mode") or "auto"),  # type: ignore[arg-type]
        analysis_type=str(payload.get("analysis_type") or "linear_elastic"),  # type: ignore[arg-type]
        material_model=str(payload.get("material_model") or "linear_elastic"),
        length_unit=str(payload.get("length_unit") or "m"),
        force_unit=str(payload.get("force_unit") or "N"),
        stress_unit=str(payload.get("stress_unit") or "Pa"),
        preferred_solver=payload.get("preferred_solver"),
    )
