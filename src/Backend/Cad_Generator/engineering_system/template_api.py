"""
Template API — Function 3: Ready-to-Edit Manual CAD Templates.

Exposes canonical engineering_system generators for direct user access without
involving the conversational agent. Users select a member type, supply parameters,
and receive an editable DXF and a structured result.

All generation is delegated to the same generate_*_dxf() functions used by the
dataset generator and agent tool (one shared canonical stack).
"""
from __future__ import annotations

import os
import json
from dataclasses import dataclass, field, asdict
from typing import Any, Dict, List, Optional

from .generate import (
    generate_slab_dxf,
    generate_beam_dxf,
    generate_column_dxf,
    generate_intersection_dxf,
    generate_corbel_dxf,
    generate_half_joint_dxf,
    generate_nib_dxf,
    generate_bs8666_shapes_dxf,
    generate_wall_dxf,
    generate_retaining_wall_dxf,
    generate_pad_footing_dxf,
    generate_strip_footing_dxf,
    generate_stair_dxf,
    generate_stair_mst2_dxf,
    generate_roof_dxf,
    generate_water_tank_dxf,
    generate_paving_dxf,
    generate_civil_manhole_dxf,
    generate_sanitation_dxf,
    generate_slab_plan_dxf,
    generate_stair_dxf_detail,
)
from .members import (
    SlabParams, SlabEngineeringModel,
    BeamParams, BeamEngineeringModel,
    ColumnParams, ColumnEngineeringModel,
    PadFootingParams, PadFootingEngineeringModel,
    StripFootingParams, StripFootingModel,
    StairParams, StairEngineeringModel,
    WallParams, WallEngineeringModel,
    CantileverRetainingWallParams,
)
from .details.beam_column_intersection import BeamColumnIntersectionParams
from .details.corbel import CorbelGeometry
from .details.half_joint import HalfJointGeometry
from .details.nib import NibGeometry
from .roofs import RoofParams


# ---------------------------------------------------------------------------
# Supported member registry
# ---------------------------------------------------------------------------

SUPPORTED_MEMBERS = {
    "slab",
    "beam",
    "column",
    "intersection",
    "corbel",
    "half_joint",
    "nib",
    "bs8666",
    "wall",
    "retaining_wall",
    "pad_footing",
    "strip_footing",
    "roof",
    "stair",
    "stair_mst2",
    # Standalone civil/sanitation/structural engines
    "water_tank",
    "paving",
    "civil_manhole",
    "sanitation",
    "slab_plan",
    "stair_detail_dxf",
}

_PARAMS_CLASS = {
    "slab": SlabParams,
    "beam": BeamParams,
    "column": ColumnParams,
    "pad_footing": PadFootingParams,
    "strip_footing": StripFootingParams,
    "roof": RoofParams,
    "stair": StairParams,
    "stair_mst2": StairParams,
    "wall": WallParams,
    "retaining_wall": CantileverRetainingWallParams,
    "intersection": BeamColumnIntersectionParams,
    "corbel": CorbelGeometry,
    "half_joint": HalfJointGeometry,
    "nib": NibGeometry,
}

_MODEL_BUILDER = {
    "slab": SlabEngineeringModel.create_model,
    "beam": BeamEngineeringModel.create_model,
    "column": ColumnEngineeringModel.create_model,
    "pad_footing": PadFootingEngineeringModel.create_model,
    "strip_footing": StripFootingModel.create_model,
    "stair": StairEngineeringModel.create_model,
    "stair_mst2": StairEngineeringModel.create_model,
    "wall": WallEngineeringModel.create_model,
}

_PARAM_ALIASES = {
    "slab": {
        "depth_mm": "thickness_mm",
        "depth": "thickness_mm",
        "span_mm": "span_clear_mm",
        "span": "span_clear_mm",
    },
    "beam": {
        "span_mm": "span_clear_mm",
        "span": "span_clear_mm",
        "width": "width_mm",
        "depth": "depth_mm",
    },
    "column": {
        "width": "width_mm",
        "depth": "depth_mm",
        "height": "height_mm",
    },
    "pad_footing": {
        "lx": "lx_mm",
        "ly": "ly_mm",
        "depth": "depth_mm",
    },
    "strip_footing": {
        "footing_w_mm": "foot_w",
        "footing_d_mm": "foot_d",
        "foot_w_mm": "foot_w",
        "foot_d_mm": "foot_d",
    },
}

_GENERATE_FN = {
    "slab": generate_slab_dxf,
    "beam": generate_beam_dxf,
    "column": generate_column_dxf,
    "intersection": generate_intersection_dxf,
    "corbel": generate_corbel_dxf,
    "half_joint": generate_half_joint_dxf,
    "nib": generate_nib_dxf,
    "bs8666": generate_bs8666_shapes_dxf,
    "wall": generate_wall_dxf,
    "retaining_wall": generate_retaining_wall_dxf,
    "pad_footing": generate_pad_footing_dxf,
    "strip_footing": generate_strip_footing_dxf,
    "roof": generate_roof_dxf,
    "stair": generate_stair_dxf,
    "stair_mst2": generate_stair_mst2_dxf,
    # Standalone engines
    "water_tank": generate_water_tank_dxf,
    "paving": generate_paving_dxf,
    "civil_manhole": generate_civil_manhole_dxf,
    "sanitation": generate_sanitation_dxf,
    "slab_plan": generate_slab_plan_dxf,
    "stair_detail_dxf": generate_stair_dxf_detail,
}


# ---------------------------------------------------------------------------
# Result
# ---------------------------------------------------------------------------

@dataclass
class TemplateResult:
    """Structured result returned by TemplateAPI.generate()."""
    success: bool
    member_type: str
    dxf_path: Optional[str]
    params_used: Dict[str, Any]
    warnings: List[str]
    errors: List[str]
    template_version: str = "1.0.0"
    model: Optional[Any] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "success": self.success,
            "member_type": self.member_type,
            "dxf_path": self.dxf_path,
            "params_used": self.params_used,
            "warnings": self.warnings,
            "errors": self.errors,
            "template_version": self.template_version,
        }

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), indent=2)


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------

class TemplateAPI:
    """
    Manual template access interface.

    Usage::

        result = TemplateAPI.generate(
            member_type="beam",
            params_dict={"span_clear_mm": 7000, "depth_mm": 650, "width_mm": 300},
            output_path="my_beam.dxf"
        )
        if result.success:
            print("DXF written to", result.dxf_path)
    """

    @staticmethod
    def list_supported() -> List[str]:
        """Return sorted list of all supported member types."""
        return sorted(SUPPORTED_MEMBERS)

    @staticmethod
    def default_params(member_type: str) -> Dict[str, Any]:
        """Return the default parameter values for a given member type."""
        if member_type not in SUPPORTED_MEMBERS:
            raise ValueError(f"Unsupported member type '{member_type}'. Supported: {sorted(SUPPORTED_MEMBERS)}")
        cls = _PARAMS_CLASS.get(member_type)
        if cls is None:
            return {}
        p = cls()
        return {k: v for k, v in vars(p).items() if not k.startswith("_")}

    @staticmethod
    def generate(
        member_type: str,
        params_dict: Optional[Dict[str, Any]] = None,
        output_path: Optional[str] = None,
        out_dir: str = "outputs",
    ) -> TemplateResult:
        """
        Generate an editable DXF template for the given structural member.

        Parameters
        ----------
        member_type : str
            One of the supported member types (see list_supported()).
        params_dict : dict, optional
            Engineering parameters. Unrecognised keys are ignored with a warning.
            Missing keys use the dataclass defaults.
        output_path : str, optional
            Full output file path. Defaults to ``{out_dir}/{member_type}_template.dxf``.
        out_dir : str
            Output directory (used only when output_path is not provided).
        """
        warnings: List[str] = []
        errors: List[str] = []

        # --- validate member type ---
        if member_type not in SUPPORTED_MEMBERS:
            return TemplateResult(
                success=False,
                member_type=member_type,
                dxf_path=None,
                params_used={},
                warnings=[],
                errors=[f"Unsupported member type '{member_type}'. Supported: {sorted(SUPPORTED_MEMBERS)}"],
            )

        # --- resolve output path ---
        if output_path is None:
            os.makedirs(out_dir, exist_ok=True)
            output_path = os.path.join(out_dir, f"{member_type}_template.dxf")

        # --- merge user params with defaults for known-params members ---
        params_used: Dict[str, Any] = {}
        params_obj: Optional[Any] = None
        cls = _PARAMS_CLASS.get(member_type)
        if cls is not None and params_dict:
            aliases = _PARAM_ALIASES.get(member_type, {})
            normalized_dict = {}
            for k, v in params_dict.items():
                target_k = aliases.get(k, k)
                normalized_dict[target_k] = v

            defaults = cls()
            valid_fields = {k for k in vars(defaults) if not k.startswith("_")}
            unknown = set(normalized_dict.keys()) - valid_fields
            if unknown:
                warnings.append(f"Unrecognised parameter keys ignored: {sorted(unknown)}")
            filtered = {k: v for k, v in normalized_dict.items() if k in valid_fields}
            try:
                params_obj = cls(**filtered)
                params_used = {k: v for k, v in vars(params_obj).items() if not k.startswith("_")}
            except Exception as exc:
                return TemplateResult(
                    success=False,
                    member_type=member_type,
                    dxf_path=None,
                    params_used=params_dict or {},
                    warnings=warnings,
                    errors=[f"Parameter validation error: {exc}"],
                )
        elif cls is not None:
            try:
                params_obj = cls()
                params_used = {k: v for k, v in vars(params_obj).items() if not k.startswith("_")}
            except Exception as exc:
                return TemplateResult(
                    success=False,
                    member_type=member_type,
                    dxf_path=None,
                    params_used={},
                    warnings=warnings,
                    errors=[f"Default parameter construction failed: {exc}"],
                )

        # --- construct engineering model if applicable ---
        model: Optional[Any] = None
        builder = _MODEL_BUILDER.get(member_type)
        if builder is not None and params_obj is not None:
            try:
                model = builder(params_obj)
            except Exception as exc:
                return TemplateResult(
                    success=False,
                    member_type=member_type,
                    dxf_path=None,
                    params_used=params_used,
                    warnings=warnings,
                    errors=[f"Model creation failed: {exc}"],
                )

        if hasattr(model, "warnings") and isinstance(model.warnings, list):
            warnings.extend(model.warnings)

        # --- generate DXF ---
        fn = _GENERATE_FN[member_type]
        # Standalone engines (no dataclass params) accept an optional dict
        _STANDALONE_TYPES = {
            "water_tank", "paving", "civil_manhole", "sanitation",
            "slab_plan", "stair_detail_dxf",
        }
        try:
            if member_type in _STANDALONE_TYPES:
                dxf_path = fn(output_path, params=params_dict or {})
            elif member_type == "roof":
                dxf_path = fn(
                    output_path,
                    template_id=params_used.get("template_id", "T05"),
                    params=params_used,
                )
            elif model is not None:
                dxf_path = fn(output_path, params=params_obj, model=model)
            elif params_obj is not None:
                dxf_path = fn(output_path, params=params_obj)
            else:
                dxf_path = fn(output_path)
        except Exception as exc:
            return TemplateResult(
                success=False,
                member_type=member_type,
                dxf_path=None,
                params_used=params_used,
                warnings=warnings,
                errors=[f"DXF generation failed: {exc}"],
            )

        return TemplateResult(
            success=True,
            member_type=member_type,
            dxf_path=dxf_path,
            params_used=params_used,
            warnings=warnings,
            errors=[],
            model=model,
        )
