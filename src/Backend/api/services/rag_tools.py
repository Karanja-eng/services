"""Deterministic engineering calculator tool map backed by live FastAPI routes."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List

import httpx


@dataclass(frozen=True)
class CalculatorTool:
    name: str
    category: str
    method: str
    path: str
    description: str


CALCULATOR_TOOLS: Dict[str, CalculatorTool] = {
    "eurocode_beam_design": CalculatorTool(
        name="eurocode_beam_design",
        category="beams",
        method="POST",
        path="/eurocode_beam/design",
        description="Eurocode 2 reinforced concrete beam flexural, shear, deflection, and detailing design.",
    ),
    "column_interaction_design": CalculatorTool(
        name="column_interaction_design",
        category="columns",
        method="POST",
        path="/column_interaction/design-column",
        description="BS 8110 / EC2 reinforced concrete column interaction and biaxial bending design.",
    ),
    "slab_design": CalculatorTool(
        name="slab_design",
        category="slabs",
        method="POST",
        path="/slab_backend/api/calculate",
        description="Reinforced concrete slab design and detailing calculations.",
    ),
    "pad_foundation_design": CalculatorTool(
        name="pad_foundation_design",
        category="foundations",
        method="POST",
        path="/foundation_bakend/design/pad-foundation",
        description="Pad foundation bearing pressure, bending, and punching shear design.",
    ),
    "strip_foundation_design": CalculatorTool(
        name="strip_foundation_design",
        category="foundations",
        method="POST",
        path="/foundation_bakend/design/strip-foundation",
        description="Strip footing design calculations.",
    ),
    "retaining_wall_design": CalculatorTool(
        name="retaining_wall_design",
        category="retaining_walls",
        method="POST",
        path="/retaining_bs/design",
        description="BS 8002 / BS 8110 cantilever retaining wall stability and reinforcement design.",
    ),
    "retaining_wall_stability": CalculatorTool(
        name="retaining_wall_stability",
        category="retaining_walls",
        method="POST",
        path="/retaining_bs/stability-check",
        description="Retaining wall overturning, sliding, and bearing stability check.",
    ),
    "steel_beam_design": CalculatorTool(
        name="steel_beam_design",
        category="steel_design",
        method="POST",
        path="/steel_backend/api/beam-design",
        description="BS 5950 structural steel beam bending, shear, and lateral-torsional buckling check.",
    ),
    "steel_column_design": CalculatorTool(
        name="steel_column_design",
        category="steel_design",
        method="POST",
        path="/steel_backend/api/column-design",
        description="BS 5950 structural steel column axial and combined buckling design.",
    ),
}


def list_tools() -> List[Dict[str, str]]:
    return [
        {
            "name": t.name,
            "category": t.category,
            "method": t.method,
            "path": t.path,
            "description": t.description,
        }
        for t in CALCULATOR_TOOLS.values()
    ]


def verify_tool_routes(app: Any) -> Dict[str, Any]:
    """Verify every mapped calculator route exists in the live FastAPI app."""
    live = set()
    for route in getattr(app, "routes", []):
        path = getattr(route, "path", None)
        methods = getattr(route, "methods", None) or set()
        if path:
            for m in methods:
                live.add((m.upper(), path))
    verified = {}
    missing = []
    for name, tool in CALCULATOR_TOOLS.items():
        ok = (tool.method.upper(), tool.path) in live
        verified[name] = {"method": tool.method, "path": tool.path, "exists": ok}
        if not ok:
            missing.append(name)
    return {"all_verified": len(missing) == 0, "missing": missing, "routes": verified}


async def run_tool(app: Any, tool_name: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    tool = CALCULATOR_TOOLS.get(tool_name)
    if tool is None:
        raise KeyError(f"Unknown calculator tool: {tool_name}")
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://fundi.internal") as client:
        resp = await client.request(tool.method, tool.path, json=payload)
        return {
            "tool": tool.name,
            "route": tool.path,
            "status_code": resp.status_code,
            "result": resp.json() if resp.content else None,
        }
