"""
roof_components.py — Reusable parametric component library
Source: ROOFS.pdf (KE Engineering Reference)

Each component has:
- A clear geometric definition
- A parameter schema
- Coordinate system: origin at left wall-plate top, X=span, Y=height, Z=length
- Validation rules
"""

import math
from dataclasses import dataclass, field
from typing import Optional, List, Tuple
from enum import Enum


# ---------------------------------------------------------------------------
# Enumerations
# ---------------------------------------------------------------------------

class Material(str, Enum):
    TIMBER_SOFTWOOD = "timber_softwood"
    MILD_STEEL_ANGLE = "mild_steel_angle"
    COLD_ROLLED_STEEL = "cold_rolled_steel"
    STEEL_TUBE = "steel_tube"
    PLYWOOD = "plywood"


class EavesType(str, Enum):
    OPEN = "open"
    CLOSED = "closed"
    FLUSH = "flush"


class RoofType(str, Enum):
    LEAN_TO = "lean_to"
    COUPLE = "couple"
    CLOSED_COUPLE = "closed_couple"
    COLLAR_BEAM = "collar_beam"
    PURLIN_DOUBLE = "purlin_double"
    TRUSSED_RAFTER = "trussed_rafter"
    TIMBER_TRUSS = "timber_truss"
    STEEL_TRUSS = "steel_truss"
    GAMBREL = "gambrel"
    FLAT = "flat"


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------

def deg_to_rad(deg: float) -> float:
    return math.radians(deg)


def pitch_rise(span_mm: float, pitch_deg: float) -> float:
    """Half-span rise for symmetric pitched roofs."""
    return (span_mm / 2.0) * math.tan(deg_to_rad(pitch_deg))


def rafter_length(span_mm: float, pitch_deg: float, eaves_projection_mm: float = 0.0) -> float:
    """Slant length of common rafter from wall plate to ridge, plus eaves."""
    half_span = span_mm / 2.0
    slant = half_span / math.cos(deg_to_rad(pitch_deg))
    eaves_add = eaves_projection_mm / math.cos(deg_to_rad(pitch_deg))
    return slant + eaves_add


def hip_rafter_length(span_mm: float, length_mm: float, pitch_deg: float,
                      eaves_projection_mm: float = 0.0) -> float:
    """
    Hip rafter length from corner of wall plate to end of ridge.
    For a rectangular plan: diagonal plan length = sqrt((span/2)^2 + ((L-span)/2)^2 + ...)
    Simplified for equal-pitch hip: plan_diagonal = span/2 * sqrt(2) for square building end.
    """
    half_span = span_mm / 2.0
    rise = pitch_rise(span_mm, pitch_deg)
    plan_hip = math.sqrt(half_span ** 2 + half_span ** 2)  # 45-degree hip
    hip_slant = math.sqrt(plan_hip ** 2 + rise ** 2)
    return hip_slant


def point_on_rafter(x_origin: float, y_origin: float,
                    pitch_deg: float, distance_along_rafter: float) -> Tuple[float, float]:
    """Return (x, y) point at given distance along rafter from origin."""
    rad = deg_to_rad(pitch_deg)
    dx = distance_along_rafter * math.cos(rad)
    dy = distance_along_rafter * math.sin(rad)
    return (x_origin + dx, y_origin + dy)


# ---------------------------------------------------------------------------
# Base Component
# ---------------------------------------------------------------------------

@dataclass
class RoofComponent:
    component_id: str
    component_type: str
    material: Material = Material.TIMBER_SOFTWOOD
    grade: str = "GS"
    source_ref: str = ""
    notes: str = ""

    def validate(self) -> List[str]:
        """Return list of validation errors (empty = valid)."""
        return []


# ---------------------------------------------------------------------------
# 1. Ridge Board  (KR-003, KR-006)
# ---------------------------------------------------------------------------

@dataclass
class RidgeBoard(RoofComponent):
    """
    Spine of the roof; pitching plate for rafters.
    Depth governed by pitch — steeper pitch → deeper plumb cut → deeper ridge.
    Source: ROOFS.pdf p.11, p.2-3
    """
    thickness_mm: float = 32.0          # stated in Figs 1 and 2
    depth_mm: float = 150.0             # must be ≥ rafter plumb-cut depth
    length_mm: float = 3600.0           # ridge run length

    component_type: str = field(default="ridge_board", init=False)

    def plumb_cut_depth(self, rafter_depth_mm: float, pitch_deg: float) -> float:
        """Vertical height of plumb cut on rafter at ridge."""
        return rafter_depth_mm / math.cos(deg_to_rad(pitch_deg))

    def min_required_depth(self, rafter_depth_mm: float, pitch_deg: float) -> float:
        return self.plumb_cut_depth(rafter_depth_mm, pitch_deg)

    def validate(self) -> List[str]:
        errors = []
        if self.thickness_mm < 25:
            errors.append(f"Ridge board thickness {self.thickness_mm} mm < 25 mm minimum")
        if self.depth_mm <= 0:
            errors.append("Ridge board depth must be > 0")
        return errors


# ---------------------------------------------------------------------------
# 2. Common Rafter  (KR-003, KR-006, KR-007)
# ---------------------------------------------------------------------------

@dataclass
class CommonRafter(RoofComponent):
    """
    Main loadbearing rafter spanning wall plate to ridge.
    Notch at wall plate must not exceed 1/3 of rafter depth.
    Source: ROOFS.pdf p.11, Table 1 p.14
    """
    width_mm: float = 50.0
    depth_mm: float = 125.0
    spacing_mm: float = 400.0           # c/c spacing; document: 400 mm typical
    span_mm: float = 2500.0             # clear span (wall plate to purlin, or to ridge)
    pitch_deg: float = 35.0
    eaves_projection_mm: float = 375.0  # 300–450 mm per document

    component_type: str = field(default="common_rafter", init=False)

    @property
    def slant_length_mm(self) -> float:
        return rafter_length(self.span_mm * 2, self.pitch_deg, self.eaves_projection_mm)

    @property
    def max_notch_depth_mm(self) -> float:
        """Notch at wall plate ≤ 1/3 rafter depth (p.11)."""
        return self.depth_mm / 3.0

    def validate(self) -> List[str]:
        errors = []
        if self.spacing_mm > 800:
            errors.append(f"Rafter spacing {self.spacing_mm} mm > 800 mm maximum for single roofs")
        if self.pitch_deg < 10 or self.pitch_deg > 70:
            errors.append(f"Pitch {self.pitch_deg}° outside 10–70° pitched roof range")
        if self.eaves_projection_mm < 300 or self.eaves_projection_mm > 450:
            pass  # warning only, not error
        return errors

    def dxf_lines(self, x_start: float, y_wall_plate: float) -> List[Tuple]:
        """
        Return list of (x1,y1,x2,y2) line segments for cross-section view.
        Origin: left wall plate at (x_start, y_wall_plate).
        """
        rad = deg_to_rad(self.pitch_deg)
        half_span = self.span_mm
        rise = half_span * math.tan(rad)
        # soffit line (bottom of rafter)
        x_ridge = x_start + half_span
        y_ridge = y_wall_plate + rise
        return [
            (x_start, y_wall_plate, x_ridge, y_ridge)
        ]


# ---------------------------------------------------------------------------
# 3. Hip Rafter  (KR-006)
# ---------------------------------------------------------------------------

@dataclass
class HipRafter(RoofComponent):
    """
    Spine of external angle; spans from corner wall plate to end of ridge.
    Similar section to common rafter but at 45° to plan.
    Source: ROOFS.pdf p.11, Fig. 7-8
    """
    width_mm: float = 50.0
    depth_mm: float = 150.0
    span_mm: float = 4800.0       # building half-span
    pitch_deg: float = 35.0

    component_type: str = field(default="hip_rafter", init=False)

    @property
    def plan_length_mm(self) -> float:
        """Plan diagonal from corner to ridge end."""
        return self.span_mm * math.sqrt(2)

    @property
    def slant_length_mm(self) -> float:
        rise = pitch_rise(self.span_mm * 2, self.pitch_deg)
        return math.sqrt(self.plan_length_mm ** 2 + rise ** 2)


# ---------------------------------------------------------------------------
# 4. Valley Rafter  (KR-006, KR-012)
# ---------------------------------------------------------------------------

@dataclass
class ValleyRafter(RoofComponent):
    """Internal angle member; same section logic as hip rafter."""
    width_mm: float = 50.0
    depth_mm: float = 150.0
    span_mm: float = 3600.0
    pitch_deg: float = 35.0
    component_type: str = field(default="valley_rafter", init=False)


# ---------------------------------------------------------------------------
# 5. Wall Plate  (KR-006)
# ---------------------------------------------------------------------------

@dataclass
class WallPlate(RoofComponent):
    """
    Bearing/fixing medium for roof members.
    Bedded in cement mortar on top of loadbearing walls.
    Source: ROOFS.pdf p.11
    """
    width_mm: float = 100.0    # stated in Figs: 100×50 mm or 100×75 mm
    depth_mm: float = 50.0
    length_mm: float = 6000.0

    component_type: str = field(default="wall_plate", init=False)

    def validate(self) -> List[str]:
        errors = []
        if self.width_mm < 75 or self.depth_mm < 38:
            errors.append(f"Wall plate {self.width_mm}×{self.depth_mm} mm may be undersized")
        return errors


# ---------------------------------------------------------------------------
# 6. Ceiling Joist  (KR-006)
# ---------------------------------------------------------------------------

@dataclass
class CeilingJoist(RoofComponent):
    """
    Ties rafter feet and supports ceiling boards.
    Binder required if span > 2400 mm.
    Source: ROOFS.pdf p.12, Fig. 2
    """
    width_mm: float = 50.0
    depth_mm: float = 100.0
    spacing_mm: float = 400.0
    span_mm: float = 2400.0

    component_type: str = field(default="ceiling_joist", init=False)

    def binder_required(self) -> bool:
        return self.span_mm > 2400

    def validate(self) -> List[str]:
        errors = []
        if self.binder_required():
            errors.append(f"Ceiling joist span {self.span_mm} mm > 2400 mm: binder required (KR-006)")
        return errors


# ---------------------------------------------------------------------------
# 7. Purlin  (KR-004, KR-006)
# ---------------------------------------------------------------------------

@dataclass
class Purlin(RoofComponent):
    """
    Reduces rafter span; acts as beam.
    Gable end: supported on corbel or built-in.
    Hipped end: mitered at corners = ring beam.
    Source: ROOFS.pdf p.12, Fig. 2
    """
    width_mm: float = 63.0       # e.g. 150×63 in Fig.2
    depth_mm: float = 150.0
    length_mm: float = 3600.0
    position_ratio: float = 0.5   # 0=wall plate, 1=ridge; 0.5 = mid-span of rafter

    component_type: str = field(default="purlin", init=False)


# ---------------------------------------------------------------------------
# 8. Collar  (KR-004)
# ---------------------------------------------------------------------------

@dataclass
class Collar(RoofComponent):
    """
    Horizontal tie at purlin level; gives extra strength.
    In collar-beam roof: at h/3 from bottom.
    Source: ROOFS.pdf p.3 (Fig. 1d), p.12
    """
    width_mm: float = 50.0
    depth_mm: float = 150.0
    spacing_mm: float = 1600.0   # every 4th pair per document (Fig. 2)
    height_ratio: float = 0.667  # fraction of rise from eaves (collar beam = 1/3 → top at 2/3)

    component_type: str = field(default="collar", init=False)


# ---------------------------------------------------------------------------
# 9. Strut  (KR-004, KR-006)
# ---------------------------------------------------------------------------

@dataclass
class Strut(RoofComponent):
    """
    Compression member; transfers purlin load to internal support.
    Source: ROOFS.pdf p.12, Fig. 2
    """
    width_mm: float = 50.0
    depth_mm: float = 100.0
    spacing_mm: float = 1600.0   # every 4th pair of rafters

    component_type: str = field(default="strut", init=False)


# ---------------------------------------------------------------------------
# 10. Binder + Hanger  (KR-006)
# ---------------------------------------------------------------------------

@dataclass
class Binder(RoofComponent):
    """Beam supporting ceiling joists when span > 2400 mm."""
    width_mm: float = 50.0
    depth_mm: float = 125.0
    span_mm: float = 3600.0
    component_type: str = field(default="binder", init=False)

    def hanger_required(self) -> bool:
        return self.span_mm > 3600


@dataclass
class Hanger(RoofComponent):
    """Vertical member supporting binder when span > 3600 mm."""
    width_mm: float = 38.0
    depth_mm: float = 75.0
    component_type: str = field(default="hanger", init=False)


# ---------------------------------------------------------------------------
# 11. Batten  (KR-020, KR-021, KR-022)
# ---------------------------------------------------------------------------

@dataclass
class Batten(RoofComponent):
    """
    Fixing medium for roof coverings.
    Source: ROOFS.pdf p.12, p.52
    """
    width_mm: float = 38.0      # standard 38×25 (tiles) or 50×25 (slates)
    depth_mm: float = 25.0
    gauge_mm: float = 100.0     # spacing = gauge
    length_mm: float = 4800.0   # extend over ≥ 3 rafters

    component_type: str = field(default="batten", init=False)

    @staticmethod
    def gauge_plain_tile(tile_length_mm: float = 265.0, lap_mm: float = 65.0) -> float:
        """Source: ROOFS.pdf p.52 formula."""
        return (tile_length_mm - lap_mm) / 2.0

    @staticmethod
    def gauge_single_lap_tile(tile_length_mm: float, head_lap_mm: float = 75.0) -> float:
        """Source: ROOFS.pdf p.53 formula."""
        return tile_length_mm - head_lap_mm

    @staticmethod
    def gauge_head_nailed_slate(slate_length_mm: float, lap_mm: float = 75.0) -> float:
        """Source: ROOFS.pdf p.55 formula."""
        return (slate_length_mm - (lap_mm + 25.0)) / 2.0

    @staticmethod
    def gauge_centre_nailed_slate(slate_length_mm: float, lap_mm: float = 75.0) -> float:
        """Source: ROOFS.pdf p.55 formula."""
        return (slate_length_mm - lap_mm) / 2.0


# ---------------------------------------------------------------------------
# 12. Gusset Plate  (KR-017)
# ---------------------------------------------------------------------------

@dataclass
class GussetPlate(RoofComponent):
    """
    Steel plate connecting steel truss members at node.
    Source: ROOFS.pdf p.29-31
    """
    width_mm: float = 200.0
    height_mm: float = 200.0
    thickness_mm: float = 8.0    # 8 mm for 7.5–10 m; 10 mm for 15 m (Fig. 12)
    material: Material = Material.MILD_STEEL_ANGLE
    connection_type: str = "bolted"   # bolted, riveted, or welded

    component_type: str = field(default="gusset_plate", init=False)

    def validate(self) -> List[str]:
        errors = []
        if self.thickness_mm < 8:
            errors.append(f"Gusset plate {self.thickness_mm} mm < 8 mm minimum per document")
        return errors


# ---------------------------------------------------------------------------
# 13. Truss Plate (nail/tooth plate)  (KR-010)
# ---------------------------------------------------------------------------

@dataclass
class TrussPlate(RoofComponent):
    """
    Galvanised steel connector plate for trussed rafters.
    Two types: punched-hole (nailing gun) or toothed (factory press).
    Source: ROOFS.pdf p.17, Fig. 12
    """
    plate_type: str = "toothed"   # "punched_holes" or "toothed"
    material: Material = Material.MILD_STEEL_ANGLE  # galvanised steel
    width_mm: float = 75.0
    height_mm: float = 100.0

    component_type: str = field(default="truss_plate", init=False)


# ---------------------------------------------------------------------------
# 14. Fascia Board
# ---------------------------------------------------------------------------

@dataclass
class FasciaBoard(RoofComponent):
    """Closing member at rafter feet at eaves."""
    thickness_mm: float = 19.0
    depth_mm: float = 150.0
    length_mm: float = 6000.0
    component_type: str = field(default="fascia", init=False)


# ---------------------------------------------------------------------------
# 15. Sprocket  (KR-013)
# ---------------------------------------------------------------------------

@dataclass
class Sprocket(RoofComponent):
    """
    Short taper-cut member attached to rafter at eaves to reduce pitch.
    Source: ROOFS.pdf p.19-20, Fig. 16
    """
    width_mm: float = 50.0
    depth_mm: float = 100.0
    length_mm: float = 600.0
    reduced_pitch_deg: float = 25.0   # must be ≥ min for covering
    attachment: str = "top_of_rafter"  # or "side_of_rafter" (birds-mouth method)

    component_type: str = field(default="sprocket", init=False)

    def validate(self) -> List[str]:
        errors = []
        if self.reduced_pitch_deg < 4:
            errors.append(f"Reduced eaves pitch {self.reduced_pitch_deg}° < 4° absolute minimum")
        return errors


# ---------------------------------------------------------------------------
# 16. Dragon Tie  (KR-006)
# ---------------------------------------------------------------------------

@dataclass
class DragonTie(RoofComponent):
    """
    Diagonal tie across wall-plate corners to resist hip rafter thrust.
    Source: ROOFS.pdf p.11
    """
    width_mm: float = 100.0
    depth_mm: float = 50.0
    component_type: str = field(default="dragon_tie", init=False)


# ---------------------------------------------------------------------------
# Component factory
# ---------------------------------------------------------------------------

COMPONENT_DEFAULTS = {
    "lean_to": {
        "rafter": {"width_mm": 100, "depth_mm": 50, "spacing_mm": 400},
        "wall_plate": {"width_mm": 100, "depth_mm": 50},
        "ridge_board": {"thickness_mm": 32, "depth_mm": 100}
    },
    "couple": {
        "rafter": {"width_mm": 100, "depth_mm": 50, "spacing_mm": 400},
        "wall_plate": {"width_mm": 100, "depth_mm": 50},
        "ridge_board": {"thickness_mm": 32, "depth_mm": 100}
    },
    "closed_couple": {
        "rafter": {"width_mm": 150, "depth_mm": 50, "spacing_mm": 400},
        "collar": {"width_mm": 50, "depth_mm": 200},
        "wall_plate": {"width_mm": 100, "depth_mm": 50},
        "ridge_board": {"thickness_mm": 32, "depth_mm": 150}
    },
    "collar_beam": {
        "rafter": {"width_mm": 125, "depth_mm": 50, "spacing_mm": 400},
        "collar": {"width_mm": 50, "depth_mm": 150},
        "wall_plate": {"width_mm": 100, "depth_mm": 50},
        "ridge_board": {"thickness_mm": 32, "depth_mm": 125}
    },
    "purlin_double": {
        "rafter": {"width_mm": 100, "depth_mm": 50, "spacing_mm": 400},
        "purlin": {"width_mm": 63, "depth_mm": 150},
        "collar": {"width_mm": 50, "depth_mm": 100},
        "strut": {"width_mm": 50, "depth_mm": 100},
        "wall_plate": {"width_mm": 100, "depth_mm": 75},
        "ridge_board": {"thickness_mm": 32, "depth_mm": 150},
        "ceiling_joist": {"width_mm": 50, "depth_mm": 100},
        "binder": {"width_mm": 50, "depth_mm": 125},
        "hanger": {"width_mm": 38, "depth_mm": 75}
    }
}


def get_defaults(roof_type: str) -> dict:
    return COMPONENT_DEFAULTS.get(roof_type, {})
