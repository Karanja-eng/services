"""
roof_dxf.py — DXF generation engine using ezdxf
Generates actual editable DXF block definitions and drawing views.
Source: ROOFS.pdf (KE Engineering Reference)
"""

import math
import ezdxf
from ezdxf.document import Drawing
from ezdxf import colors
from typing import Tuple, List, Optional
from roof_components import (
    deg_to_rad, pitch_rise, rafter_length,
    RoofType, EavesType
)
from roof_assembly import RoofAssembly, RoofParameters, RoofGeometry


# ---------------------------------------------------------------------------
# Layer definitions (organized by drawing concern)
# ---------------------------------------------------------------------------

LAYERS = {
    "STRUCTURE":        {"color": colors.WHITE,    "description": "Primary structural members"},
    "WALL_PLATE":       {"color": colors.CYAN,     "description": "Wall plates"},
    "RAFTER":           {"color": colors.WHITE,    "description": "Rafters"},
    "RIDGE":            {"color": colors.YELLOW,   "description": "Ridge board"},
    "PURLIN":           {"color": colors.GREEN,    "description": "Purlins"},
    "COLLAR":           {"color": colors.BLUE,     "description": "Collars and ties"},
    "CEILING_JOIST":    {"color": colors.CYAN,     "description": "Ceiling joists"},
    "STRUT":            {"color": colors.MAGENTA,  "description": "Struts and hangers"},
    "EAVES":            {"color": colors.GREEN,    "description": "Eaves and fascia"},
    "BATTEN":           {"color": colors.GREEN,    "description": "Battens"},
    "HIP_VALLEY":       {"color": colors.RED,      "description": "Hip and valley members"},
    "DIMENSIONS":       {"color": colors.WHITE,    "description": "Dimensions"},
    "ANNOTATIONS":      {"color": colors.WHITE,    "description": "Text annotations"},
    "CENTRELINES":      {"color": colors.RED,      "description": "Centrelines"},
    "OUTLINE":          {"color": colors.WHITE,    "description": "Drawing outlines"},
    "SECTION_CUT":      {"color": colors.RED,      "description": "Section cut lines"},
}

# Drawing convention: all geometry in mm; 1:20 plot scale typical
ANNOTATION_HEIGHT = 100       # text height in mm (= 5 mm at 1:20)
DIM_OFFSET = 300              # dimension line offset from object


def setup_document(title: str = "Roof Detail") -> Drawing:
    """Create ezdxf document with standard layers and styles."""
    doc = ezdxf.new(dxfversion="R2010", setup=True)
    doc.header["$INSUNITS"] = 4   # mm
    doc.header["$MEASUREMENT"] = 1  # metric

    # Add layers
    for layer_name, props in LAYERS.items():
        if layer_name not in doc.layers:
            layer = doc.layers.add(layer_name)
            layer.color = props["color"]

    # Add text style
    if "ROOF_STYLE" not in doc.styles:
        doc.styles.add("ROOF_STYLE", font="romans.shx")

    return doc


# ---------------------------------------------------------------------------
# Drawing primitives
# ---------------------------------------------------------------------------

def draw_line(msp, x1, y1, x2, y2, layer="STRUCTURE"):
    msp.add_line((x1, y1), (x2, y2), dxfattribs={"layer": layer})


def draw_rect(msp, x, y, w, h, layer="STRUCTURE"):
    """Draw a filled (outline) rectangle."""
    pts = [(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)]
    msp.add_lwpolyline(pts, dxfattribs={"layer": layer})


def draw_text(msp, text, x, y, height=ANNOTATION_HEIGHT,
              layer="ANNOTATIONS", rotation=0):
    msp.add_text(
        text,
        dxfattribs={
            "layer": layer,
            "height": height,
            "rotation": rotation,
            "insert": (x, y),
        }
    )


def draw_dimension_linear(msp, doc, x1, y1, x2, y2,
                           dim_line_y=None, layer="DIMENSIONS"):
    """Draw a linear dimension between two points."""
    if dim_line_y is None:
        dim_line_y = min(y1, y2) - DIM_OFFSET
    dim = msp.add_linear_dim(
        base=(x1, dim_line_y),
        p1=(x1, y1),
        p2=(x2, y2),
        angle=0,
        dxfattribs={"layer": layer}
    )
    dim.render()


def draw_section_hatch(msp, points: List[Tuple], layer="STRUCTURE"):
    """Draw a hatched section symbol."""
    hatch = msp.add_hatch(color=7, dxfattribs={"layer": layer})
    hatch.set_pattern_fill("ANSI31", scale=50)
    with hatch.edit_boundary() as editor:
        editor.add_polyline_path(points, is_closed=True)


# ---------------------------------------------------------------------------
# Member cross-section drawing
# ---------------------------------------------------------------------------

def draw_timber_section(msp, cx, cy, width_mm, depth_mm,
                         layer="STRUCTURE", angle_deg=0):
    """Draw a timber section symbol (rectangle + X hatch for cut section)."""
    hw = width_mm / 2
    hd = depth_mm / 2
    # Outline
    pts = [
        (cx - hw, cy - hd),
        (cx + hw, cy - hd),
        (cx + hw, cy + hd),
        (cx - hw, cy + hd),
        (cx - hw, cy - hd)
    ]
    msp.add_lwpolyline(pts, dxfattribs={"layer": layer})
    # Diagonal hatch lines
    msp.add_line((cx - hw, cy - hd), (cx + hw, cy + hd), dxfattribs={"layer": layer})
    msp.add_line((cx + hw, cy - hd), (cx - hw, cy + hd), dxfattribs={"layer": layer})


# ---------------------------------------------------------------------------
# Cross-Section View
# ---------------------------------------------------------------------------

class CrossSectionGenerator:
    """
    Generates the cross-section view of a roof in DXF.
    Coordinate system: origin at left wall plate top.
    """

    def __init__(self, assembly: RoofAssembly, doc: Drawing):
        self.asm = assembly
        self.doc = doc
        self.p = assembly.params
        self.g = assembly.geometry
        self.msp = doc.modelspace()

    def generate(self, offset_x: float = 0.0, offset_y: float = 0.0):
        """Draw full cross-section at given offset."""
        self._draw_walls(offset_x, offset_y)
        self._draw_wall_plates(offset_x, offset_y)
        self._draw_rafters(offset_x, offset_y)
        self._draw_ridge(offset_x, offset_y)
        self._draw_eaves(offset_x, offset_y)

        if self.p.roof_type in [
            RoofType.CLOSED_COUPLE, RoofType.COLLAR_BEAM,
            RoofType.PURLIN_DOUBLE
        ]:
            self._draw_ceiling_joists(offset_x, offset_y)

        if self.p.roof_type == RoofType.COLLAR_BEAM:
            self._draw_collar_beam(offset_x, offset_y)

        if self.p.roof_type == RoofType.PURLIN_DOUBLE:
            self._draw_purlins(offset_x, offset_y)
            self._draw_struts(offset_x, offset_y)

        self._draw_battens(offset_x, offset_y)
        self._draw_dimensions(offset_x, offset_y)
        self._draw_annotations(offset_x, offset_y)

    def _draw_walls(self, ox, oy):
        """Simplified wall representation."""
        wall_h = 600
        wall_t = 300
        # Left wall
        draw_rect(self.msp, ox - wall_t, oy - wall_h, wall_t, wall_h, "OUTLINE")
        # Right wall
        draw_rect(self.msp, ox + self.p.span_mm, oy - wall_h, wall_t, wall_h, "OUTLINE")

    def _draw_wall_plates(self, ox, oy):
        """Wall plates: 100×50 mm (or 100×75 for purlin roof)."""
        wp_w = 100
        wp_d = 75 if self.p.roof_type == RoofType.PURLIN_DOUBLE else 50
        # Left
        draw_rect(self.msp, ox - wp_w, oy - wp_d, wp_w, wp_d, "WALL_PLATE")
        draw_text(self.msp, f"{wp_w}×{wp_d} WP", ox - wp_w - 100, oy - wp_d / 2,
                  height=80, layer="ANNOTATIONS")
        # Right
        draw_rect(self.msp, ox + self.p.span_mm, oy - wp_d, wp_w, wp_d, "WALL_PLATE")

    def _draw_rafters(self, ox, oy):
        """Draw rafter outline in cross-section as a thick line."""
        g = self.g
        p = self.p
        rad = deg_to_rad(p.pitch_deg)
        rafter_w = 50    # width in cross-section (depth shown in plan)
        offset_perp = rafter_w / 2

        # Left rafter top edge
        eave_x = ox - p.eaves_projection_mm
        eave_y = oy
        ridge_x = ox + g.half_span
        ridge_y = oy + g.rise

        draw_line(self.msp, eave_x, eave_y, ridge_x, ridge_y, "RAFTER")

        # Bottom edge (offset perpendicular to slope)
        dx = -math.sin(rad) * rafter_w
        dy = math.cos(rad) * rafter_w
        draw_line(self.msp, eave_x + dx, eave_y - dy,
                  ridge_x + dx, ridge_y - dy, "RAFTER")

        # Right rafter (mirror)
        r_eave_x = ox + p.span_mm + p.eaves_projection_mm
        draw_line(self.msp, r_eave_x, eave_y, ridge_x, ridge_y, "RAFTER")
        draw_line(self.msp, r_eave_x - dx, eave_y - dy,
                  ridge_x - dx, ridge_y - dy, "RAFTER")

        # Hatch the rafter sections
        draw_timber_section(self.msp, ox + 200, oy + 200 * math.tan(rad),
                            50, 100, "RAFTER")

    def _draw_ridge(self, ox, oy):
        """Ridge board at apex."""
        g = self.g
        ridge_t = 32
        ridge_d = 150
        cx = ox + g.half_span
        cy = oy + g.rise
        draw_rect(self.msp, cx - ridge_t / 2, cy - ridge_d,
                  ridge_t, ridge_d, "RIDGE")
        draw_text(self.msp, f"{ridge_t} RIDGE BOARD", cx + 50, cy,
                  height=80, layer="ANNOTATIONS")

    def _draw_eaves(self, ox, oy):
        """Eaves: fascia and soffit (closed eaves)."""
        p = self.p
        if p.eaves_type in [EavesType.CLOSED, EavesType.FLUSH]:
            fascia_t = 19
            fascia_d = 150
            # Left eaves fascia
            draw_rect(self.msp,
                      ox - p.eaves_projection_mm - fascia_t, oy - fascia_d,
                      fascia_t, fascia_d, "EAVES")
            draw_text(self.msp, "FASCIA", ox - p.eaves_projection_mm - 200, oy - fascia_d / 2,
                      height=80, layer="ANNOTATIONS")
        else:
            # Open eaves: tilting fillet label
            draw_text(self.msp, "OPEN EAVES", ox - p.eaves_projection_mm, oy + 50,
                      height=80, layer="ANNOTATIONS")

    def _draw_ceiling_joists(self, ox, oy):
        """Ceiling joists as line at wall-plate level."""
        p = self.p
        joist_d = 100
        joist_w = 50
        # Simplified: draw representative joist
        draw_rect(self.msp, ox + 100, oy - joist_d, joist_w, joist_d, "CEILING_JOIST")
        draw_line(self.msp, ox, oy, ox + p.span_mm, oy, "CEILING_JOIST")
        draw_text(self.msp, f"{joist_w}×{joist_d} CEILING JOIST", ox + p.span_mm / 2,
                  oy - 150, height=80, layer="ANNOTATIONS")

    def _draw_collar_beam(self, ox, oy):
        """Collar beam at h/3."""
        g = self.g
        collar_y = oy + g.collar_height(1/3)
        rad = deg_to_rad(self.p.pitch_deg)
        # Find x positions where collar intersects rafters
        x_left = collar_y / math.tan(rad)
        x_right = self.p.span_mm - x_left
        draw_line(self.msp, ox + x_left, collar_y, ox + x_right, collar_y, "COLLAR")
        draw_rect(self.msp, ox + x_left, collar_y, x_right - x_left, 50, "COLLAR")
        draw_text(self.msp, "150×50 COLLAR", ox + self.p.span_mm / 2, collar_y + 60,
                  height=80, layer="ANNOTATIONS")

    def _draw_purlins(self, ox, oy):
        """Purlins at mid-span of rafter."""
        g = self.g
        rad = deg_to_rad(self.p.pitch_deg)
        # Mid-rafter point
        mid_x_l = g.half_span * 0.5 * math.cos(rad)
        mid_y_l = g.half_span * 0.5 * math.sin(rad)
        draw_timber_section(self.msp, ox + mid_x_l, oy + mid_y_l, 63, 150, "PURLIN")
        draw_text(self.msp, "150×63 PURLIN", ox + mid_x_l + 100, oy + mid_y_l,
                  height=80, layer="ANNOTATIONS")
        # Mirror for right side
        draw_timber_section(self.msp, ox + self.p.span_mm - mid_x_l, oy + mid_y_l,
                            63, 150, "PURLIN")

    def _draw_struts(self, ox, oy):
        """Struts from purlin down to internal support."""
        g = self.g
        rad = deg_to_rad(self.p.pitch_deg)
        mid_x_l = g.half_span * 0.5 * math.cos(rad)
        mid_y_l = g.half_span * 0.5 * math.sin(rad)
        draw_line(self.msp, ox + mid_x_l, oy + mid_y_l, ox + mid_x_l, oy, "STRUT")
        draw_text(self.msp, "100×50 STRUT", ox + mid_x_l + 100, oy + mid_y_l / 2,
                  height=80, layer="ANNOTATIONS")

    def _draw_battens(self, ox, oy):
        """Batten lines along rafter slope."""
        g = self.g
        rad = deg_to_rad(self.p.pitch_deg)
        gauge = g.batten_gauge
        if gauge <= 0:
            return
        rafter_len = g.rafter_slant
        dist = 0.0
        while dist < rafter_len:
            x = ox + dist * math.cos(rad)
            y = oy + dist * math.sin(rad)
            # Short horizontal tick across rafter
            draw_line(self.msp, x - 15, y, x + 15, y, "BATTEN")
            dist += gauge

    def _draw_dimensions(self, ox, oy):
        """Key dimensions: span, rise, eaves projection."""
        p = self.p
        g = self.g
        dim_y = oy - DIM_OFFSET - 200
        # Span dimension
        draw_dimension_linear(self.msp, self.doc,
                              ox, oy, ox + p.span_mm, oy, dim_y, "DIMENSIONS")
        draw_text(self.msp, f"SPAN {p.span_mm:.0f} mm",
                  ox + g.half_span, dim_y - 100, height=80, layer="ANNOTATIONS")

        # Rise dimension
        draw_line(self.msp, ox + g.half_span, oy,
                  ox + g.half_span, oy + g.rise + 200, "DIMENSIONS")
        draw_text(self.msp, f"RISE {g.rise:.0f} mm",
                  ox + g.half_span + 100, oy + g.rise / 2, height=80, layer="ANNOTATIONS")

        # Eaves projection
        draw_text(self.msp, f"EAVES {p.eaves_projection_mm:.0f} mm",
                  ox - p.eaves_projection_mm, oy + 100, height=80, layer="ANNOTATIONS")

    def _draw_annotations(self, ox, oy):
        """Title and pitch annotation."""
        p = self.p
        draw_text(self.msp,
                  f"CROSS SECTION — {p.roof_type.value.upper().replace('_', ' ')} ROOF",
                  ox, oy + self.g.rise + 500,
                  height=ANNOTATION_HEIGHT * 1.5, layer="ANNOTATIONS")
        draw_text(self.msp, f"PITCH = {p.pitch_deg:.0f}°",
                  ox + self.g.half_span - 400, oy + self.g.rise + 300,
                  height=ANNOTATION_HEIGHT, layer="ANNOTATIONS")
        draw_text(self.msp, f"SOURCE: ROOFS.pdf KE | {p.covering_type.upper()}",
                  ox, oy + self.g.rise + 700, height=80, layer="ANNOTATIONS")


# ---------------------------------------------------------------------------
# Plan View Generator
# ---------------------------------------------------------------------------

class PlanViewGenerator:
    """Generates roof plan view showing member layout."""

    def __init__(self, assembly: RoofAssembly, doc: Drawing):
        self.asm = assembly
        self.doc = doc
        self.p = assembly.params
        self.g = assembly.geometry
        self.msp = doc.modelspace()

    def generate(self, offset_x: float = 0.0, offset_y: float = 0.0):
        """Draw plan view at given offset."""
        p = self.p
        ox, oy = offset_x, offset_y
        L = p.building_length_mm

        # Building outline
        draw_rect(self.msp, ox, oy, p.span_mm, L, "OUTLINE")

        # Ridge (centreline in plan)
        draw_line(self.msp, ox + self.g.half_span, oy,
                  ox + self.g.half_span, oy + L, "RIDGE")

        # Rafters as lines in plan (horizontal projection)
        spacing = p.rafter_spacing_mm
        n_rafters = int(L / spacing)
        for i in range(n_rafters + 1):
            rafter_z = oy + i * spacing
            # Left side
            draw_line(self.msp, ox, rafter_z, ox + self.g.half_span, rafter_z, "RAFTER")
            # Right side
            draw_line(self.msp, ox + p.span_mm, rafter_z,
                      ox + self.g.half_span, rafter_z, "RAFTER")

        # Purlins
        if p.roof_type == RoofType.PURLIN_DOUBLE:
            # Purlin runs along building parallel to ridge at mid-rafter
            # Plan projection: at half_span/2 from wall plate
            for px_offset in [self.g.half_span / 2, p.span_mm - self.g.half_span / 2]:
                draw_line(self.msp, ox + px_offset, oy,
                          ox + px_offset, oy + L, "PURLIN")
                draw_text(self.msp, "PURLIN", ox + px_offset + 50, oy + L / 2,
                          height=80, layer="ANNOTATIONS")

        # Labels
        draw_text(self.msp, f"ROOF PLAN — {p.name}",
                  ox + p.span_mm / 2, oy + L + 400,
                  height=ANNOTATION_HEIGHT * 1.5, layer="ANNOTATIONS")
        draw_text(self.msp, f"SPAN: {p.span_mm} mm | LENGTH: {L} mm | PITCH: {p.pitch_deg}°",
                  ox, oy + L + 200, height=80, layer="ANNOTATIONS")

        # Eaves projection (dashed outline)
        ep = p.eaves_projection_mm
        pts = [
            (ox - ep, oy - ep),
            (ox + p.span_mm + ep, oy - ep),
            (ox + p.span_mm + ep, oy + L + ep),
            (ox - ep, oy + L + ep),
            (ox - ep, oy - ep)
        ]
        msp_pl = self.msp.add_lwpolyline(pts, dxfattribs={"layer": "EAVES"})
        msp_pl.dxf.linetype = "DASHED"


# ---------------------------------------------------------------------------
# Main DXF export function
# ---------------------------------------------------------------------------

def generate_dxf(assembly: RoofAssembly, output_path: str) -> str:
    """
    Generate a complete DXF file for the given roof assembly.
    Includes:
    - Cross-section view
    - Plan view (offset above section)
    Returns the path of the generated file.
    """
    doc = setup_document(assembly.params.name)
    msp = doc.modelspace()

    # --- Cross section ---
    section_gen = CrossSectionGenerator(assembly, doc)
    section_gen.generate(offset_x=0, offset_y=0)

    # --- Plan view (offset by rise + large gap above section) ---
    plan_offset_y = assembly.geometry.rise + 3000
    plan_gen = PlanViewGenerator(assembly, doc)
    plan_gen.generate(offset_x=0, offset_y=plan_offset_y)

    # Save
    doc.saveas(output_path)
    return output_path


if __name__ == "__main__":
    from roof_assembly import RoofParameters, RoofAssembly, RoofType
    import json

    params = RoofParameters(
        name="Closed Couple Roof — 4800mm Span",
        roof_type=RoofType.CLOSED_COUPLE,
        span_mm=4800,
        building_length_mm=9000,
        pitch_deg=35,
        eaves_projection_mm=375,
        covering_type="plain_tiles"
    )
    asm = RoofAssembly(params)
    path = generate_dxf(asm, "/home/claude/roof_engine/outputs/closed_couple_roof.dxf")
    print(f"DXF written to: {path}")

    model_json = asm.to_model_json()
    with open("/home/claude/roof_engine/outputs/closed_couple_roof_model.json", "w") as f:
        json.dump(model_json, f, indent=2)
    print(f"Model JSON written")
    print(f"Validation: {model_json['validation']['status']}")
