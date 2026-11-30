"""
DXF Document Generation and Layer Management using ezdxf.
Ensures standardized CAD layer creation, line styles, and safe file saving.
"""

import os
from typing import Tuple, List, Optional, Dict, Any
import ezdxf
from ezdxf.document import Drawing
from .standards import STANDARD_LAYERS


class DXFDocument:
    """Wrapper managing an ezdxf drawing with standard IStructE detailing layers."""

    def __init__(self, dxfversion: str = "R2010"):
        self.doc: Drawing = ezdxf.new(dxfversion=dxfversion)
        self.msp = self.doc.modelspace()
        self._setup_layers()

    def _setup_layers(self) -> None:
        """Register all standard detailing layers."""
        for name, spec in STANDARD_LAYERS.items():
            if name not in self.doc.layers:
                layer = self.doc.layers.add(
                    name=name,
                    color=spec["color"],
                    linetype=spec["linetype"]
                )
                # Set lineweight if supported
                if "lineweight" in spec:
                    layer.dxf.lineweight = int(spec["lineweight"] * 100)

    def add_line(
        self,
        start: Tuple[float, float],
        end: Tuple[float, float],
        layer: str = "CONCRETE",
        linetype: Optional[str] = None,
        color: Optional[int] = None,
    ):
        attribs = {"layer": layer}
        if linetype:
            attribs["linetype"] = linetype
        if color is not None:
            attribs["color"] = color
        return self.msp.add_line(start, end, dxfattribs=attribs)

    def add_polyline(
        self,
        points: List[Tuple[float, float]],
        layer: str = "CONCRETE",
        is_closed: bool = False,
        linetype: Optional[str] = None,
        color: Optional[int] = None,
    ):
        attribs = {"layer": layer}
        if linetype:
            attribs["linetype"] = linetype
        if color is not None:
            attribs["color"] = color
        return self.msp.add_lwpolyline(points, close=is_closed, dxfattribs=attribs)

    def add_circle(
        self,
        center: Tuple[float, float],
        radius: float,
        layer: str = "REBAR_MAIN",
        color: Optional[int] = None,
    ):
        attribs = {"layer": layer}
        if color is not None:
            attribs["color"] = color
        return self.msp.add_circle(center, radius, dxfattribs=attribs)

    def add_arc(
        self,
        center: Tuple[float, float],
        radius: float,
        start_angle: float,
        end_angle: float,
        layer: str = "REBAR_MAIN",
    ):
        return self.msp.add_arc(
            center,
            radius,
            start_angle,
            end_angle,
            dxfattribs={"layer": layer}
        )

    def add_text(
        self,
        text: str,
        insert: Tuple[float, float],
        height: float = 3.5,
        layer: str = "ANNOTATIONS",
        rotation: float = 0.0,
        align: str = "LEFT",
    ):
        attribs = {
            "layer": layer,
            "height": height,
            "rotation": rotation,
        }
        t = self.msp.add_text(text, dxfattribs=attribs)
        t.set_placement(insert)
        return t

    def add_hatch(
        self,
        boundary_points: List[Tuple[float, float]],
        pattern: str = "ANSI31",
        scale: float = 0.5,
        layer: str = "HATCH",
        color: int = 8,
    ):
        hatch = self.msp.add_hatch(dxfattribs={"layer": layer, "color": color})
        hatch.paths.add_polyline_path(boundary_points, is_closed=True)
        hatch.set_pattern_fill(pattern, scale=scale)
        return hatch

    def add_material_hatch(
        self,
        boundary_points: List[Tuple[float, float]],
        material: str,
        scale: Optional[float] = None,
        layer: Optional[str] = None,
        color: Optional[int] = None,
    ):
        """Apply a material-correct engineering hatch from drawing.hatches."""
        from .hatches import apply_material_hatch
        return apply_material_hatch(
            self.msp,
            boundary_points=boundary_points,
            material=material,
            scale=scale,
            layer=layer,
            color=color,
        )

    def attach_xdata(self, entity, metadata: Dict[str, Any]) -> None:
        """Attach FUNDI_ENGINE XDATA provenance to an entity."""
        from .xdata import FundiXDataWriter
        FundiXDataWriter.attach(self.doc, entity, metadata)

    def setup_engineering_dimstyle(
        self,
        name: str = "FUNDI_ENG",
        text_height: float = 2.5,
        arrow_size: float = 3.0,
    ):
        """Create or update a standard engineering DXF dimension style."""
        if name in self.doc.dimstyles:
            ds = self.doc.dimstyles.get(name)
        else:
            ds = self.doc.dimstyles.new(name)
        ds.dxf.dimtxt = text_height
        ds.dxf.dimasz = arrow_size
        ds.dxf.dimexe = 2.0
        ds.dxf.dimexo = 1.5
        ds.dxf.dimdec = 0
        ds.dxf.dimtad = 1
        return ds

    def add_rebar_leader(
        self,
        points: List[Tuple[float, float]],
        text: str,
        text_height: float = 3.0,
        layer: str = "ANNOTATIONS",
    ):
        """Add an ezdxf LEADER entity with a rebar callout text at the final vertex."""
        leader = self.msp.add_leader(points, dxfattribs={"layer": layer})
        if points:
            end_x, end_y = points[-1]
            self.add_text(text, (end_x + 2.0, end_y), height=text_height, layer=layer)
        return leader

    def add_bent_rebar(
        self,
        points: List[Tuple[float, float]],
        bar_dia_mm: float = 16.0,
        layer: str = "REBAR_MAIN",
    ):
        """
        Draw a bent reinforcing bar with BS 8666 internal bend radius
        (r = 2*d for d <= 16mm, 3.5*d for d >= 20mm) using polyline arcs.
        """
        import math
        if len(points) < 3:
            return self.add_polyline(points, layer=layer, is_closed=False)

        bend_r = (2.0 * bar_dia_mm) if bar_dia_mm <= 16.0 else (3.5 * bar_dia_mm)
        poly_pts: List[Tuple[float, float, float, float, float]] = []

        def _vec(a, b):
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = math.hypot(dx, dy)
            return (dx / L, dy / L, L) if L > 1e-6 else (0.0, 0.0, 0.0)

        poly_pts.append((points[0][0], points[0][1], 0.0, 0.0, 0.0))
        for i in range(1, len(points) - 1):
            p_prev, p_curr, p_next = points[i - 1], points[i], points[i + 1]
            ux1, uy1, L1 = _vec(p_curr, p_prev)
            ux2, uy2, L2 = _vec(p_curr, p_next)
            dot = max(-1.0, min(1.0, ux1 * ux2 + uy1 * uy2))
            angle = math.acos(dot)
            if angle < 1e-3 or abs(angle - math.pi) < 1e-3:
                poly_pts.append((p_curr[0], p_curr[1], 0.0, 0.0, 0.0))
                continue
            tan_len = min(bend_r / math.tan(angle / 2.0), L1 * 0.45, L2 * 0.45)
            t1 = (p_curr[0] + ux1 * tan_len, p_curr[1] + uy1 * tan_len)
            t2 = (p_curr[0] + ux2 * tan_len, p_curr[1] + uy2 * tan_len)
            cross = ux1 * uy2 - uy1 * ux2
            sweep = math.pi - angle
            bulge = math.tan(sweep / 4.0) * (-1.0 if cross > 0 else 1.0)
            poly_pts.append((t1[0], t1[1], 0.0, 0.0, bulge))
            poly_pts.append((t2[0], t2[1], 0.0, 0.0, 0.0))

        poly_pts.append((points[-1][0], points[-1][1], 0.0, 0.0, 0.0))
        return self.msp.add_lwpolyline(poly_pts, format="xyseb", dxfattribs={"layer": layer})

    def save(self, filepath: str) -> None:
        """Safely save drawing to disk, creating parent folders if needed."""
        dir_name = os.path.dirname(filepath)
        if dir_name and not os.path.exists(dir_name):
            os.makedirs(dir_name, exist_ok=True)
        self.doc.saveas(filepath)
