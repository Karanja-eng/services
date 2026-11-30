"""
Engineering Hatch Library using ezdxf built-in ISO / Imperial patterns.

Provides material-correct hatch definitions for structural and geotechnical
drawings. Validates pattern availability against the installed ezdxf version
and never silently substitutes an incorrect material pattern.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple
from ezdxf.tools import pattern as _ezdxf_pattern


@dataclass(frozen=True)
class MaterialHatchSpec:
    """Hatch specification for an engineering material."""
    material: str
    pattern_name: str
    default_scale: float
    angle: float = 0.0
    color: int = 8
    layer: str = "HATCH"
    description: str = ""
    solid_fill: bool = False


# Material-correct hatch library mapped to verified ezdxf patterns
MATERIAL_HATCHES: Dict[str, MaterialHatchSpec] = {
    "concrete": MaterialHatchSpec(
        material="concrete",
        pattern_name="AR-CONC",
        default_scale=0.5,
        color=8,
        description="In-situ / precast structural concrete",
    ),
    "soil": MaterialHatchSpec(
        material="soil",
        pattern_name="EARTH",
        default_scale=2.0,
        color=8,
        description="Undisturbed natural soil / ground",
    ),
    "compacted_fill": MaterialHatchSpec(
        material="compacted_fill",
        pattern_name="AR-SAND",
        default_scale=1.0,
        color=9,
        description="Compacted granular / engineered fill",
    ),
    "hardcore": MaterialHatchSpec(
        material="hardcore",
        pattern_name="GRAVEL",
        default_scale=1.5,
        color=8,
        description="Crushed stone / hardcore sub-base",
    ),
    "blinding": MaterialHatchSpec(
        material="blinding",
        pattern_name="DOTS",
        default_scale=1.0,
        color=9,
        description="Lean concrete blinding layer",
    ),
    "steel": MaterialHatchSpec(
        material="steel",
        pattern_name="ANSI32",
        default_scale=1.0,
        color=7,
        description="Structural steel / metal section",
    ),
    "masonry": MaterialHatchSpec(
        material="masonry",
        pattern_name="BRICK",
        default_scale=1.0,
        color=8,
        description="Brickwork / blockwork masonry",
    ),
    "timber": MaterialHatchSpec(
        material="timber",
        pattern_name="ANSI31",
        default_scale=1.0,
        angle=45.0,
        color=8,
        description="Structural timber section",
    ),
    "insulation": MaterialHatchSpec(
        material="insulation",
        pattern_name="HONEY",
        default_scale=1.0,
        color=9,
        description="Thermal / acoustic insulation",
    ),
    "waterproofing": MaterialHatchSpec(
        material="waterproofing",
        pattern_name="SOLID",
        default_scale=1.0,
        color=7,
        solid_fill=True,
        description="DPM / waterproofing membrane",
    ),
}


def available_ezdxf_patterns() -> set[str]:
    """Return all pattern names available in the installed ezdxf version."""
    return set(_ezdxf_pattern.ISO_PATTERN.keys()) | set(_ezdxf_pattern.IMPERIAL_PATTERN.keys())


def validate_hatch_patterns() -> Dict[str, bool]:
    """Validate that every material hatch pattern exists in ezdxf."""
    available = available_ezdxf_patterns()
    results: Dict[str, bool] = {}
    for key, spec in MATERIAL_HATCHES.items():
        if spec.solid_fill:
            results[key] = True
        else:
            results[key] = spec.pattern_name in available
    return results


def get_material_hatch(material: str) -> MaterialHatchSpec:
    """Return the validated MaterialHatchSpec or raise ValueError."""
    key = material.strip().lower().replace(" ", "_")
    if key not in MATERIAL_HATCHES:
        raise ValueError(
            f"Unknown engineering hatch material '{material}'. "
            f"Available: {sorted(MATERIAL_HATCHES)}"
        )
    spec = MATERIAL_HATCHES[key]
    if not spec.solid_fill and spec.pattern_name not in available_ezdxf_patterns():
        raise RuntimeError(
            f"Pattern '{spec.pattern_name}' for material '{key}' is not available "
            "in the installed ezdxf version."
        )
    return spec


def apply_material_hatch(
    msp,
    boundary_points: List[Tuple[float, float]],
    material: str,
    scale: Optional[float] = None,
    layer: Optional[str] = None,
    color: Optional[int] = None,
):
    """Apply a material-correct hatch to a closed polyline boundary in modelspace."""
    spec = get_material_hatch(material)
    hatch = msp.add_hatch(
        dxfattribs={
            "layer": layer or spec.layer,
            "color": color if color is not None else spec.color,
        }
    )
    hatch.paths.add_polyline_path(boundary_points, is_closed=True)
    if spec.solid_fill:
        hatch.set_solid_fill(color=color if color is not None else spec.color)
    else:
        hatch.set_pattern_fill(
            spec.pattern_name,
            scale=scale if scale is not None else spec.default_scale,
            angle=spec.angle,
        )
    return hatch
