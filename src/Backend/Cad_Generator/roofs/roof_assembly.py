"""
roof_assembly.py — Roof assembly system
Builds complete roof models from parameters using the component library.
Source: ROOFS.pdf (KE Engineering Reference)
"""

import math
import uuid
import json
from dataclasses import dataclass, field, asdict
from typing import List, Dict, Optional, Tuple, Any
from roof_components import (
    RoofType, Material, EavesType,
    CommonRafter, HipRafter, ValleyRafter, RidgeBoard,
    WallPlate, CeilingJoist, Purlin, Collar, Strut,
    Binder, Hanger, Batten, FasciaBoard, DragonTie, GussetPlate,
    deg_to_rad, pitch_rise, rafter_length, get_defaults
)


# ---------------------------------------------------------------------------
# Roof Parameters (the parametric input)
# ---------------------------------------------------------------------------

@dataclass
class RoofParameters:
    """Complete parametric specification for a roof."""
    # Identity
    model_id: str = field(default_factory=lambda: str(uuid.uuid4()))
    name: str = "Unnamed Roof"

    # Geometry
    roof_type: RoofType = RoofType.CLOSED_COUPLE
    span_mm: float = 4800.0          # clear span between wall plates
    building_length_mm: float = 9000.0  # ridge run length
    pitch_deg: float = 35.0
    eaves_projection_mm: float = 375.0  # 300–450 mm typical

    # Structural
    structural_material: Material = Material.TIMBER_SOFTWOOD
    rafter_spacing_mm: float = 400.0
    eaves_type: EavesType = EavesType.CLOSED

    # Covering
    covering_type: str = "plain_tiles"  # determines minimum pitch
    tile_length_mm: float = 265.0
    tile_lap_mm: float = 65.0

    # Special
    has_hips: bool = False
    has_valley: bool = False
    gambrel_lower_pitch_deg: float = 60.0
    gambrel_break_ratio: float = 0.4    # fraction of height where break occurs

    # Source reference
    source_ref: str = "ROOFS.pdf"


# ---------------------------------------------------------------------------
# Validation
# ---------------------------------------------------------------------------

COVERING_MIN_PITCH = {
    "handmade_clay_tiles": 45,
    "machine_pressed_tiles": 35,
    "concrete_plain_tiles": 35,
    "plain_tiles": 35,
    "roll_single_lap": 30,
    "trough_single_lap": 15,
    "slates": 25,
    "GI_sheet_class1": 10,
    "GI_sheet_class3": 4,
    "GI_sheet_class4": 4,
    "AC_sheet": 10,
    "built_up_felt": 1,    # min fall 17mm/1000mm = ~1°
    "thatch": 45,
}

SPAN_MAX = {
    RoofType.LEAN_TO: 2400,
    RoofType.COUPLE: 3600,
    RoofType.CLOSED_COUPLE: 4800,
    RoofType.COLLAR_BEAM: 5500,
    RoofType.PURLIN_DOUBLE: 7200,
    RoofType.TRUSSED_RAFTER: 11000,
    RoofType.TIMBER_TRUSS: 8000,
    RoofType.STEEL_TRUSS: 30000,
}


def validate_parameters(params: RoofParameters) -> List[Dict]:
    """Validate roof parameters against document rules."""
    issues = []

    # Span limits
    if params.roof_type in SPAN_MAX:
        max_span = SPAN_MAX[params.roof_type]
        if params.span_mm > max_span:
            issues.append({
                "check_id": "SPAN_MAX",
                "result": "fail",
                "message": f"{params.roof_type.value} span {params.span_mm} mm exceeds "
                           f"document maximum {max_span} mm (KR-003)",
                "source": "ROOFS.pdf p.2-3"
            })

    # Pitch range
    if params.pitch_deg < 10 or params.pitch_deg > 70:
        issues.append({
            "check_id": "PITCH_RANGE",
            "result": "fail",
            "message": f"Pitch {params.pitch_deg}° outside 10–70° for pitched roofs (KR-002)",
            "source": "ROOFS.pdf p.11"
        })

    # Covering minimum pitch
    min_pitch = COVERING_MIN_PITCH.get(params.covering_type, 0)
    if params.pitch_deg < min_pitch:
        issues.append({
            "check_id": "COVERING_PITCH",
            "result": "fail",
            "message": f"Covering '{params.covering_type}' requires minimum pitch {min_pitch}°; "
                       f"model has {params.pitch_deg}° (KR-020, KR-021, KR-022)",
            "source": "ROOFS.pdf p.47-55"
        })

    # Rafter spacing
    if params.rafter_spacing_mm > 600 and params.roof_type in [
            RoofType.LEAN_TO, RoofType.COUPLE, RoofType.CLOSED_COUPLE, RoofType.COLLAR_BEAM]:
        issues.append({
            "check_id": "RAFTER_SPACING",
            "result": "warning",
            "message": f"Rafter spacing {params.rafter_spacing_mm} mm > 600 mm; "
                       f"document shows 400 mm typical for small roofs",
            "source": "ROOFS.pdf p.2"
        })

    if not issues:
        issues.append({
            "check_id": "ALL_CHECKS",
            "result": "pass",
            "message": "All parameterised checks passed"
        })

    return issues


# ---------------------------------------------------------------------------
# Geometry Engine
# ---------------------------------------------------------------------------

class RoofGeometry:
    """
    Computes all key geometric points for a symmetric pitched roof.
    Coordinate system:
      X: horizontal, 0 = left wall plate, span_mm = right wall plate
      Y: vertical, 0 = wall plate top
      Z: along building length, 0 = near gable
    """

    def __init__(self, params: RoofParameters):
        self.p = params
        self._compute()

    def _compute(self):
        p = self.p
        self.half_span = p.span_mm / 2.0
        self.rise = pitch_rise(p.span_mm, p.pitch_deg)
        self.rafter_slant = rafter_length(p.span_mm, p.pitch_deg, 0)  # no eaves
        self.rafter_total = rafter_length(p.span_mm, p.pitch_deg, p.eaves_projection_mm)

        # Key points in cross-section (XY plane)
        self.pt_left_wall_plate = (0.0, 0.0)
        self.pt_right_wall_plate = (p.span_mm, 0.0)
        self.pt_ridge = (self.half_span, self.rise)
        self.pt_left_eaves = (-p.eaves_projection_mm, 0.0)
        self.pt_right_eaves = (p.span_mm + p.eaves_projection_mm, 0.0)

        # Batten gauge
        self.batten_gauge = Batten.gauge_plain_tile(p.tile_length_mm, p.tile_lap_mm)

    def purlin_position_on_rafter(self, position_ratio: float = 0.5) -> Tuple[float, float]:
        """XY position of purlin on rafter at given ratio (0=wall plate, 1=ridge)."""
        rad = deg_to_rad(self.p.pitch_deg)
        dist = self.rafter_slant * position_ratio
        x = dist * math.cos(rad)
        y = dist * math.sin(rad)
        return (x, y)

    def collar_height(self, height_ratio: float = 0.667) -> float:
        """Y coordinate of collar beam (collar_beam roof: at h/3 from bottom)."""
        return self.rise * height_ratio

    def strut_base_point(self, purlin_pos_ratio: float = 0.5) -> Tuple[float, float]:
        """Base of strut on internal wall or ceiling joist."""
        px, py = self.purlin_position_on_rafter(purlin_pos_ratio)
        # Strut goes vertically to ceiling level (y=0 for ceiling at wall plate)
        return (px, 0.0)


# ---------------------------------------------------------------------------
# Complete Roof Assembly Builder
# ---------------------------------------------------------------------------

class RoofAssembly:
    """
    Builds a complete, named roof assembly from RoofParameters.
    All geometry is deterministic given the parameters.
    """

    def __init__(self, params: RoofParameters):
        self.params = params
        self.geometry = RoofGeometry(params)
        self.components: List[Any] = []
        self.validation_issues: List[Dict] = []
        self._build()

    def _build(self):
        """Dispatch to the appropriate builder."""
        self.validation_issues = validate_parameters(self.params)

        builders = {
            RoofType.LEAN_TO: self._build_lean_to,
            RoofType.COUPLE: self._build_couple,
            RoofType.CLOSED_COUPLE: self._build_closed_couple,
            RoofType.COLLAR_BEAM: self._build_collar_beam,
            RoofType.PURLIN_DOUBLE: self._build_purlin_double,
            RoofType.TRUSSED_RAFTER: self._build_trussed_rafter,
        }
        builder = builders.get(self.params.roof_type)
        if builder:
            builder()
        else:
            self.validation_issues.append({
                "check_id": "BUILDER",
                "result": "warning",
                "message": f"No builder implemented for {self.params.roof_type.value}; "
                           f"geometry only"
            })

    def _add(self, component):
        self.components.append(component)
        return component

    def _build_lean_to(self):
        """Lean-to roof: span ≤ 2400 mm (ROOFS.pdf p.2, Fig.1a)."""
        p = self.params
        defaults = get_defaults("lean_to")
        self._add(WallPlate(
            component_id="wp_left", **defaults.get("wall_plate", {}),
            length_mm=p.building_length_mm, source_ref="KR-003"
        ))
        self._add(CommonRafter(
            component_id="rafter_common",
            width_mm=100, depth_mm=50,
            spacing_mm=p.rafter_spacing_mm,
            span_mm=p.span_mm,
            pitch_deg=p.pitch_deg,
            eaves_projection_mm=p.eaves_projection_mm,
            source_ref="KR-003"
        ))
        self._add(RidgeBoard(
            component_id="ridge",
            thickness_mm=32, depth_mm=100,
            length_mm=p.building_length_mm,
            source_ref="KR-003",
            notes="Wall board at abutment"
        ))

    def _build_couple(self):
        """Couple roof: span ≤ 3600 mm, no tie (ROOFS.pdf p.2, Fig.1b)."""
        p = self.params
        for side, cid in [("left", "wp_left"), ("right", "wp_right")]:
            self._add(WallPlate(
                component_id=cid, width_mm=100, depth_mm=50,
                length_mm=p.building_length_mm, source_ref="KR-003"
            ))
        self._add(CommonRafter(
            component_id="rafter_left",
            width_mm=100, depth_mm=50,
            spacing_mm=p.rafter_spacing_mm,
            span_mm=p.span_mm / 2,
            pitch_deg=p.pitch_deg,
            eaves_projection_mm=p.eaves_projection_mm,
            notes="Left rafter — couple roof has NO ceiling tie; walls resist thrust",
            source_ref="KR-003"
        ))
        self._add(CommonRafter(
            component_id="rafter_right",
            width_mm=100, depth_mm=50,
            spacing_mm=p.rafter_spacing_mm,
            span_mm=p.span_mm / 2,
            pitch_deg=p.pitch_deg,
            eaves_projection_mm=p.eaves_projection_mm,
            source_ref="KR-003"
        ))
        self._add(RidgeBoard(
            component_id="ridge",
            thickness_mm=32, depth_mm=100,
            length_mm=p.building_length_mm, source_ref="KR-003"
        ))

    def _build_closed_couple(self):
        """Closed couple: span ≤ 4800 mm, ceiling joists tie rafter feet (Fig.1c)."""
        p = self.params
        self._build_couple()  # inherits rafters + ridge + wall plates
        self._add(CeilingJoist(
            component_id="ceiling_joist",
            width_mm=50, depth_mm=200,
            spacing_mm=p.rafter_spacing_mm,
            span_mm=p.span_mm, source_ref="KR-003"
        ))

    def _build_collar_beam(self):
        """Collar beam roof: span ≤ 5500 mm, collars at h/3 (Fig.1d)."""
        p = self.params
        g = self.geometry
        self._build_closed_couple()
        # Update rafter sizes
        for c in self.components:
            if hasattr(c, 'depth_mm') and c.component_type == "common_rafter":
                c.width_mm = 125
                c.depth_mm = 50
        collar_y = g.collar_height(1 / 3)  # h/3 from eaves
        self._add(Collar(
            component_id="collar",
            width_mm=50, depth_mm=150,
            spacing_mm=p.rafter_spacing_mm,
            height_ratio=1/3,
            source_ref="KR-003",
            notes=f"Collar at h/3 = {collar_y:.0f} mm from wall plate"
        ))

    def _build_purlin_double(self):
        """Double/purlin roof: span up to 7200 mm (Fig.2)."""
        p = self.params
        g = self.geometry
        # Wall plates
        for cid in ["wp_left", "wp_right"]:
            self._add(WallPlate(component_id=cid, width_mm=100, depth_mm=75,
                                length_mm=p.building_length_mm, source_ref="KR-004"))
        # Ridge
        self._add(RidgeBoard(component_id="ridge", thickness_mm=32, depth_mm=150,
                             length_mm=p.building_length_mm, source_ref="KR-004"))
        # Rafters (pairs at 400 c/c)
        self._add(CommonRafter(
            component_id="rafter", width_mm=100, depth_mm=50,
            spacing_mm=400, span_mm=p.span_mm / 2,
            pitch_deg=p.pitch_deg,
            eaves_projection_mm=p.eaves_projection_mm,
            notes="In pairs at 400 c/c", source_ref="KR-004"
        ))
        # Purlin at mid-span of rafter
        self._add(Purlin(component_id="purlin", width_mm=63, depth_mm=150,
                         length_mm=p.building_length_mm, position_ratio=0.5,
                         source_ref="KR-004"))
        # Collar @ every 4th pair (1600 mm c/c effectively)
        self._add(Collar(component_id="collar", width_mm=50, depth_mm=100,
                         spacing_mm=1600, height_ratio=0.5, source_ref="KR-004",
                         notes="At every 4th pair of rafters (1600 c/c)"))
        # Strut
        self._add(Strut(component_id="strut", width_mm=50, depth_mm=100,
                        spacing_mm=1600, source_ref="KR-004",
                        notes="Compression; transfers purlin load to internal support"))
        # Ceiling joists
        self._add(CeilingJoist(component_id="ceiling_joist", width_mm=50, depth_mm=100,
                               spacing_mm=400, span_mm=p.span_mm, source_ref="KR-004"))
        # Binder + hanger if needed
        if p.span_mm > 2400:
            self._add(Binder(component_id="binder", width_mm=50, depth_mm=125,
                             span_mm=p.span_mm, source_ref="KR-004"))
        if p.span_mm > 3600:
            self._add(Hanger(component_id="hanger", width_mm=38, depth_mm=75,
                             source_ref="KR-004",
                             notes="Vertical; supports binder; at 1600 c/c with collar"))
        # Battens
        gauge = Batten.gauge_plain_tile(p.tile_length_mm, p.tile_lap_mm)
        self._add(Batten(component_id="batten", width_mm=38, depth_mm=25,
                         gauge_mm=gauge, length_mm=p.building_length_mm,
                         source_ref="KR-020",
                         notes=f"Gauge = ({p.tile_length_mm}-{p.tile_lap_mm})/2 = {gauge:.0f} mm"))

    def _build_trussed_rafter(self):
        """Trussed rafter: spans to 11 000 mm, 600 c/c, no purlin/ridge (KR-010)."""
        p = self.params
        self._add(WallPlate(component_id="wp_left", width_mm=100, depth_mm=50,
                            length_mm=p.building_length_mm, source_ref="KR-010"))
        self._add(WallPlate(component_id="wp_right", width_mm=100, depth_mm=50,
                            length_mm=p.building_length_mm, source_ref="KR-010"))
        self._add(CommonRafter(
            component_id="trussed_rafter_upper",
            spacing_mm=600,
            span_mm=p.span_mm / 2,
            pitch_deg=p.pitch_deg,
            eaves_projection_mm=p.eaves_projection_mm,
            notes="Butt-jointed; machined all faces; identical thickness",
            source_ref="KR-010"
        ))
        self._add(CeilingJoist(
            component_id="ceiling_tie",
            spacing_mm=600,
            span_mm=p.span_mm,
            notes="Bottom chord / ceiling tie",
            source_ref="KR-010"
        ))
        self._add(Batten(
            component_id="tiling_batten",
            width_mm=38, depth_mm=25,
            gauge_mm=Batten.gauge_plain_tile(p.tile_length_mm, p.tile_lap_mm),
            length_mm=p.building_length_mm,
            notes="Tied over rafter backs; also provides lateral stability",
            source_ref="KR-010"
        ))
        self._add(Batten(
            component_id="wind_brace",
            width_mm=100, depth_mm=25,
            gauge_mm=0,  # diagonal
            length_mm=p.span_mm,
            notes="100×25 diagonal wind brace: bottom corner to top corner",
            source_ref="KR-010"
        ))

    def to_model_json(self) -> dict:
        """Serialise to the canonical model JSON format."""
        p = self.params
        g = self.geometry
        checks = self.validation_issues
        status = "valid"
        for c in checks:
            if c.get("result") == "fail":
                status = "errors"
                break
            if c.get("result") == "warning":
                status = "warnings"

        components_json = []
        for comp in self.components:
            d = {}
            for k, v in comp.__dict__.items():
                if not k.startswith("_"):
                    d[k] = v.value if hasattr(v, 'value') else v
            # Ensure component_type is always captured (dataclass field default)
            if "component_type" not in d or d["component_type"] == "?":
                d["component_type"] = getattr(comp, "component_type", "unknown")
            components_json.append(d)

        return {
            "schema_version": "1.0.0",
            "model_id": p.model_id,
            "name": p.name,
            "units": {"internal": "mm", "display": "mm", "angle_unit": "degrees"},
            "roof_system": {
                "roof_type": p.roof_type.value,
                "structural_material": p.structural_material.value,
                "span_category": "short" if p.span_mm <= 7000 else "medium",
                "covering_type": p.covering_type
            },
            "geometry": {
                "span_mm": p.span_mm,
                "pitch_deg": p.pitch_deg,
                "rise_mm": round(g.rise, 1),
                "rafter_length_mm": round(g.rafter_slant, 1),
                "rafter_total_with_eaves_mm": round(g.rafter_total, 1),
                "eaves_projection_mm": p.eaves_projection_mm,
                "building_length_mm": p.building_length_mm,
                "batten_gauge_mm": round(g.batten_gauge, 1),
                "key_points": {
                    "left_wall_plate": list(g.pt_left_wall_plate),
                    "right_wall_plate": list(g.pt_right_wall_plate),
                    "ridge": list(g.pt_ridge),
                    "left_eaves": list(g.pt_left_eaves),
                    "right_eaves": list(g.pt_right_eaves)
                }
            },
            "components": components_json,
            "validation": {
                "status": status,
                "checks": checks
            },
            "assumptions": [
                {"id": "A-001", "description": "Wall plate bedded in cement mortar",
                 "basis": "source_document"},
                {"id": "A-002", "description": "Structural softwood grade GS unless stated",
                 "basis": "source_document"},
                {"id": "A-003", "description": "Rafter notch at wall plate ≤ 1/3 rafter depth",
                 "basis": "source_document"},
                {"id": "A-004", "description": "No structural analysis performed — geometry only",
                 "basis": "derived"}
            ]
        }


if __name__ == "__main__":
    # Quick smoke test
    params = RoofParameters(
        name="Test Closed Couple Roof",
        roof_type=RoofType.CLOSED_COUPLE,
        span_mm=4800,
        building_length_mm=9000,
        pitch_deg=35,
        eaves_projection_mm=375,
        covering_type="plain_tiles"
    )
    assembly = RoofAssembly(params)
    model = assembly.to_model_json()
    print(f"Model: {model['name']}")
    print(f"Rise: {model['geometry']['rise_mm']} mm")
    print(f"Rafter: {model['geometry']['rafter_length_mm']} mm")
    print(f"Batten gauge: {model['geometry']['batten_gauge_mm']} mm")
    print(f"Components: {len(model['components'])}")
    print(f"Validation: {model['validation']['status']}")
    for check in model['validation']['checks']:
        print(f"  [{check['result']}] {check['message']}")
