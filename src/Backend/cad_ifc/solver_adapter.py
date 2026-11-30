"""
Solver adapter — wraps analysis3d.py (OpenSeesPy) and PyNite (MIT)
behind a unified interface so the structural workspace is not locked
to a single solver.

IMPORTANT — LICENSING NOTICE:
  OpenSees / OpenSeesPy: BSD-2 for academic, but *commercial redistribution*
  of a product that bundles OpenSeesPy requires a separate commercial licence
  from the OpenSees developers (http://opensees.berkeley.edu/).
  Until this licence is confirmed, OpenSeesPy is used only as an optional
  backend callable via subprocess isolation (run_opensees.py already in place).

  PyNite: MIT licence — safe for commercial redistribution.
  Install: pip install PyNite  (not yet bundled; falls back gracefully.)
"""
from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

# ---------------------------------------------------------------------------
# Data contracts — shared by both solver backends
# ---------------------------------------------------------------------------

@dataclass
class AnalysisNode:
    id: str
    x: float
    y: float
    z: float


@dataclass
class AnalysisMember:
    id: str
    start_node_id: str
    end_node_id: str
    E: float = 30_000_000.0    # kPa (concrete C30 default)
    A: float = 0.09            # m² (300×300 column default)
    Iy: float = 6.75e-4        # m⁴
    Iz: float = 6.75e-4
    J: float = 1.35e-3
    Ky: float = 1.0
    Kz: float = 1.0


@dataclass
class AnalysisSupport:
    node_id: str
    Dx: bool = True
    Dy: bool = True
    Dz: bool = True
    Rx: bool = True
    Ry: bool = True
    Rz: bool = True


@dataclass
class PointLoad:
    node_id: str
    Fx: float = 0.0
    Fy: float = 0.0
    Fz: float = 0.0
    Mx: float = 0.0
    My: float = 0.0
    Mz: float = 0.0


@dataclass
class AnalysisModel:
    nodes: list[AnalysisNode]
    members: list[AnalysisMember]
    supports: list[AnalysisSupport]
    point_loads: list[PointLoad] = field(default_factory=list)


@dataclass
class AnalysisResultDocument:
    solver: str
    success: bool
    node_displacements: dict[str, dict[str, float]]   # node_id → {dx,dy,dz,rx,ry,rz}
    member_forces: dict[str, dict[str, float]]         # member_id → {Fx,Fy,Fz,Mx,My,Mz} at start
    reactions: dict[str, dict[str, float]]             # node_id → {Fx,Fy,Fz,Mx,My,Mz}
    warnings: list[str] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)


# ---------------------------------------------------------------------------
# PyNite solver (MIT — preferred for commercial builds)
# ---------------------------------------------------------------------------

def _run_pynite(model: AnalysisModel) -> AnalysisResultDocument:
    try:
        from Pynite import FEModel3D  # type: ignore
    except ImportError:
        return AnalysisResultDocument(
            solver="pynite",
            success=False,
            node_displacements={},
            member_forces={},
            reactions={},
            warnings=["PyNiteFEA not installed (pip install PyNiteFEA). "
                      "Falling back to OpenSeesPy adapter."],
        )

    fem = FEModel3D()
    for n in model.nodes:
        fem.add_node(n.id, n.x, n.y, n.z)
    for s in model.supports:
        fem.def_support(s.node_id, s.Dx, s.Dy, s.Dz, s.Rx, s.Ry, s.Rz)
    for idx, m in enumerate(model.members):
        mat_name = f"MAT_{idx}"
        sec_name = f"SEC_{idx}"
        fem.add_material(mat_name, E=m.E, G=m.E / 2.4, nu=0.2, rho=2400.0)
        fem.add_section(sec_name, A=m.A, Iy=m.Iy, Iz=m.Iz, J=m.J)
        fem.add_member(m.id, m.start_node_id, m.end_node_id, mat_name, sec_name)
    for lc in ["LC1"]:
        fem.add_load_combo(lc, {"D": 1.4, "L": 1.6})
    for pl in model.point_loads:
        fem.add_node_load(pl.node_id, "FX", pl.Fx, case="D")
        fem.add_node_load(pl.node_id, "FY", pl.Fy, case="D")
        fem.add_node_load(pl.node_id, "FZ", pl.Fz, case="D")

    try:
        fem.analyze(check_statics=True)
    except Exception as exc:
        return AnalysisResultDocument(
            solver="pynite",
            success=False,
            node_displacements={}, member_forces={}, reactions={},
            warnings=[str(exc)],
        )

    disps: dict[str, dict[str, float]] = {}
    for nid, node in fem.nodes.items():
        disps[nid] = {
            "dx": node.DX["LC1"], "dy": node.DY["LC1"], "dz": node.DZ["LC1"],
            "rx": node.RX["LC1"], "ry": node.RY["LC1"], "rz": node.RZ["LC1"],
        }
    reactions: dict[str, dict[str, float]] = {}
    for nid, node in fem.nodes.items():
        if any([node.support_DX, node.support_DY, node.support_DZ]):
            reactions[nid] = {
                "Fx": node.RxnFX["LC1"], "Fy": node.RxnFY["LC1"], "Fz": node.RxnFZ["LC1"],
                "Mx": node.RxnMX["LC1"], "My": node.RxnMY["LC1"], "Mz": node.RxnMZ["LC1"],
            }
    forces: dict[str, dict[str, float]] = {}
    for mid, mem in fem.members.items():
        forces[mid] = {
            "Fx": mem.Fxi("LC1"), "Fy": mem.Fyi("LC1"), "Fz": mem.Fzi("LC1"),
            "Mx": mem.Mxi("LC1"), "My": mem.Myi("LC1"), "Mz": mem.Mzi("LC1"),
        }
    return AnalysisResultDocument(
        solver="pynite",
        success=True,
        node_displacements=disps,
        member_forces=forces,
        reactions=reactions,
        metadata={"load_combo": "LC1 (1.4D + 1.6L)"},
    )


# ---------------------------------------------------------------------------
# OpenSeesPy adapter (subprocess-isolated for licensing boundary)
# ---------------------------------------------------------------------------

_OPENSEES_SCRIPT = (
    Path(__file__).parent.parent / "cad_ifc" / "run_opensees.py"
)


def _run_opensees(model: AnalysisModel) -> AnalysisResultDocument:
    """
    Call OpenSeesPy via the existing run_opensees.py subprocess isolation.
    Passes model as JSON on stdin, reads JSON result on stdout.

    NOTE: OpenSeesPy commercial redistribution requires a licence from the
    OpenSees developers.  This call boundary keeps OpenSeesPy in its own
    isolated virtualenv (.venv-ifc) and out of the main application bundle.
    """
    if not _OPENSEES_SCRIPT.exists():
        return AnalysisResultDocument(
            solver="openseespy",
            success=False,
            node_displacements={}, member_forces={}, reactions={},
            warnings=[f"run_opensees.py not found at {_OPENSEES_SCRIPT}"],
        )

    payload = {
        "nodes":    [{"id": n.id, "coords": [n.x, n.y, n.z]} for n in model.nodes],
        "members":  [{"id": m.id, "i": m.start_node_id, "j": m.end_node_id,
                      "E": m.E, "A": m.A, "Iy": m.Iy, "Iz": m.Iz, "J": m.J}
                     for m in model.members],
        "supports": [{"node": s.node_id,
                      "dofs": [s.Dx, s.Dy, s.Dz, s.Rx, s.Ry, s.Rz]}
                     for s in model.supports],
        "loads":    [{"node": pl.node_id,
                      "F": [pl.Fx, pl.Fy, pl.Fz, pl.Mx, pl.My, pl.Mz]}
                     for pl in model.point_loads],
    }

    venv_python = Path(_OPENSEES_SCRIPT).parent.parent.parent / ".venv-ifc" / "Scripts" / "python.exe"
    python_exe = str(venv_python) if venv_python.exists() else sys.executable

    try:
        result = subprocess.run(
            [python_exe, str(_OPENSEES_SCRIPT)],
            input=json.dumps(payload),
            capture_output=True, text=True, timeout=120,
        )
        if result.returncode != 0:
            return AnalysisResultDocument(
                solver="openseespy", success=False,
                node_displacements={}, member_forces={}, reactions={},
                warnings=[result.stderr[:500]],
            )
        data = json.loads(result.stdout)
        return AnalysisResultDocument(
            solver="openseespy",
            success=True,
            node_displacements=data.get("displacements", {}),
            member_forces=data.get("member_forces", {}),
            reactions=data.get("reactions", {}),
            metadata=data.get("metadata", {}),
        )
    except Exception as exc:
        return AnalysisResultDocument(
            solver="openseespy", success=False,
            node_displacements={}, member_forces={}, reactions={},
            warnings=[str(exc)],
        )


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

Solver = Literal["pynite", "openseespy", "auto"]


def run_analysis(model: AnalysisModel,
                  solver: Solver = "auto") -> AnalysisResultDocument:
    """
    Run structural analysis.

    solver="auto"     → try PyNite first (MIT); fall back to OpenSeesPy.
    solver="pynite"   → PyNite only (MIT licence, recommended for production).
    solver="openseespy" → OpenSeesPy only (requires commercial licence for redistribution).
    """
    if solver == "pynite":
        return _run_pynite(model)
    if solver == "openseespy":
        return _run_opensees(model)
    # auto
    result = _run_pynite(model)
    if result.success:
        return result
    return _run_opensees(model)
