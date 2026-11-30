"""
Agent Tool Interface — Function 2: Agent-Accessible Structural Detail Generation.

Exposes a stable, JSON-serializable interface for Fundi Studio's conversational agent.
The agent resolves user intent into a DetailRequest and calls generate_detail().
The LLM must NOT generate bar coordinates or bypass this validation layer.

Workflow:
  User request → Agent interpretation → DetailRequest → generate_detail()
                → engineering validation → DXF generation → DetailResult → Agent
"""
from __future__ import annotations

import os
import json
from dataclasses import dataclass, field, asdict
from typing import Any, Dict, List, Optional

from .template_api import TemplateAPI, TemplateResult, SUPPORTED_MEMBERS


# ---------------------------------------------------------------------------
# Request / Result types
# ---------------------------------------------------------------------------

@dataclass
class DetailRequest:
    """
    Structured request from the agent to generate a structural detail.

    All fields are optional except member_type. The agent must populate as many
    as possible from the user's request. Missing essential fields are identified
    and returned in DetailResult.missing_inputs — the agent must NOT invent values.
    """
    member_type: str                              # required
    dimensions: Optional[Dict[str, float]] = None  # e.g. {"span_clear_mm": 6000, "depth_mm": 600}
    reinforcement: Optional[Dict[str, Any]] = None # e.g. {"bot_bar_dia_mm": 25, "bot_bar_count": 4}
    support_conditions: Optional[Dict[str, Any]] = None
    concrete_grade: Optional[str] = None           # e.g. "30/37"
    drawing_config: Optional[Dict[str, Any]] = None
    output_preferences: Optional[Dict[str, str]] = None  # e.g. {"out_dir": "outputs/agent"}
    request_id: Optional[str] = None              # for traceability


@dataclass
class DetailResult:
    """
    Structured result returned to the agent after detail generation.

    The agent presents this to the user; it must NOT post-process bar coordinates.
    """
    success: bool
    request_id: Optional[str]
    member_type: str
    dxf_path: Optional[str]
    dxf_filename: Optional[str]
    params_used: Dict[str, Any]
    missing_inputs: List[str]        # Fields the agent must ask the user to supply
    warnings: List[str]
    errors: List[str]
    template_version: str = "1.0.0"

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2)


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

# Fields that are essential (cannot use defaults without user confirmation)
# and that the agent must identify if missing from the request.
_ESSENTIAL_FIELDS: Dict[str, List[str]] = {
    "beam": ["span_clear_mm", "width_mm", "depth_mm"],
    "column": ["width_mm", "depth_mm", "height_mm"],
    "pad_footing": ["lx_mm", "ly_mm", "depth_mm"],
    "strip_footing": ["footing_w_mm", "footing_d_mm", "wall_t_mm"],
    "roof": [],
    "slab": [],
    "stair": ["going_mm", "rise_mm", "n_steps"],
    "stair_mst2": ["going_mm", "rise_mm", "n_steps"],
    "wall": ["thickness_mm", "length_mm", "height_mm"],
    "retaining_wall": [],
    "intersection": [],
    "corbel": [],
    "half_joint": [],
    "nib": [],
    "bs8666": [],
}


def _find_missing(member_type: str, params_dict: Dict[str, Any]) -> List[str]:
    """Return list of essential fields not supplied in params_dict."""
    essential = _ESSENTIAL_FIELDS.get(member_type, [])
    return [f for f in essential if f not in params_dict or params_dict[f] is None]


def _merge_request_to_params(request: DetailRequest) -> Dict[str, Any]:
    """Flatten all request sub-dicts into a single params dict."""
    merged: Dict[str, Any] = {}
    for sub in [request.dimensions, request.reinforcement, request.support_conditions]:
        if sub:
            merged.update(sub)
    if request.concrete_grade:
        merged["concrete_grade"] = request.concrete_grade
    return merged


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------

def generate_detail(request: DetailRequest) -> DetailResult:
    """
    Generate a structural CAD detail for the agent.

    Rules:
    - Missing essential inputs are returned in missing_inputs, not silently defaulted.
    - The LLM must not call this with invented bar coordinates.
    - Engineering validation occurs in the member model layer; errors surface here.

    Parameters
    ----------
    request : DetailRequest
        Structured engineering request from the agent.

    Returns
    -------
    DetailResult
        Structured result including DXF path, params used, warnings, and any errors.
    """
    # Validate member type
    if request.member_type not in SUPPORTED_MEMBERS:
        return DetailResult(
            success=False,
            request_id=request.request_id,
            member_type=request.member_type,
            dxf_path=None,
            dxf_filename=None,
            params_used={},
            missing_inputs=[],
            warnings=[],
            errors=[
                f"Unsupported member type '{request.member_type}'. "
                f"Supported: {sorted(SUPPORTED_MEMBERS)}"
            ],
        )

    # Merge request fields
    params_dict = _merge_request_to_params(request)

    # Identify missing essential inputs — do NOT invent them
    missing = _find_missing(request.member_type, params_dict)
    if missing:
        return DetailResult(
            success=False,
            request_id=request.request_id,
            member_type=request.member_type,
            dxf_path=None,
            dxf_filename=None,
            params_used=params_dict,
            missing_inputs=missing,
            warnings=[],
            errors=[f"Missing required inputs: {missing}. Please ask the user to provide these."],
        )

    # Resolve output path
    prefs = request.output_preferences or {}
    out_dir = prefs.get("out_dir", "outputs/agent")
    os.makedirs(out_dir, exist_ok=True)
    rid = request.request_id or request.member_type
    output_path = os.path.join(out_dir, f"{rid}_detail.dxf")

    # Delegate to TemplateAPI (shared canonical stack)
    result: TemplateResult = TemplateAPI.generate(
        member_type=request.member_type,
        params_dict=params_dict,
        output_path=output_path,
        out_dir=out_dir,
    )

    dxf_filename = os.path.basename(result.dxf_path) if result.dxf_path else None

    return DetailResult(
        success=result.success,
        request_id=request.request_id,
        member_type=request.member_type,
        dxf_path=result.dxf_path,
        dxf_filename=dxf_filename,
        params_used=result.params_used,
        missing_inputs=[],
        warnings=result.warnings,
        errors=result.errors,
        template_version=result.template_version,
    )
