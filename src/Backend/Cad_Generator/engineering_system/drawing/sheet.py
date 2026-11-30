"""
Paper-Space Sheet Layouts, Fundi Title Blocks, Viewports, and Revision Tables.

Supports ISO A0, A1, A2, A3, and A4 sheets in Paper Space while keeping
Model Space geometry at 1:1 real-world engineering scale (mm).
"""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple
from ezdxf import bbox as ezdxf_bbox
from ezdxf.document import Drawing


# ISO 216 landscape sheet sizes in mm (width, height)
SHEET_SIZES_MM: Dict[str, Tuple[float, float]] = {
    "A0": (1189.0, 841.0),
    "A1": (841.0, 594.0),
    "A2": (594.0, 420.0),
    "A3": (420.0, 297.0),
    "A4": (297.0, 210.0),
}


@dataclass
class RevisionEntry:
    """Single row in a drawing revision table."""
    rev: str
    date: str
    description: str
    by: str = ""


@dataclass
class TitleBlockData:
    """Metadata rendered into the Fundi Studio paper-space title block."""
    drawing_number: str = "STR-001"
    project_name: str = "Fundi Studio Project"
    drawing_title: str = "Structural Detail"
    revision: str = "A"
    drawing_scale: str = "1:20"
    date: str = "2026-11-29"
    drawn_by: str = "Fundi CAD"
    checked_by: str = "Eng."
    client: str = "Client"
    revisions: List[RevisionEntry] = field(default_factory=list)


class FundiSheetBuilder:
    """Builds ISO paper-space layouts with borders, title blocks, revision tables, and viewports."""

    @staticmethod
    def _parse_scale(scale_str: str) -> float:
        """Convert '1:20' -> 20.0 (denominator)."""
        if ":" in scale_str:
            parts = scale_str.split(":", 1)
            try:
                num = float(parts[0].strip())
                den = float(parts[1].strip())
                if num > 0 and den > 0:
                    return den / num
            except ValueError:
                pass
        return 20.0

    @classmethod
    def create_sheet(
        cls,
        doc: Drawing,
        sheet_size: str = "A1",
        title_data: Optional[TitleBlockData] = None,
        layout_name: Optional[str] = None,
        margin_mm: float = 15.0,
        add_viewport: bool = True,
    ):
        """
        Create a paper-space layout for ``sheet_size`` (A0..A4), draw the Fundi
        title block + revision table, and add a paper-space viewport looking at
        modelspace extents.
        """
        size_key = sheet_size.upper()
        if size_key not in SHEET_SIZES_MM:
            raise ValueError(f"Unsupported sheet size '{sheet_size}'. Expected one of {sorted(SHEET_SIZES_MM)}")

        w, h = SHEET_SIZES_MM[size_key]
        data = title_data or TitleBlockData()
        name = layout_name or f"Fundi_{size_key}"

        if name in doc.layouts:
            layout = doc.layouts.get(name)
        else:
            layout = doc.layouts.new(name)

        layout.page_setup(size=(w, h), margins=(0, 0, 0, 0), units="mm")

        # Outer & inner border
        bx0, by0 = margin_mm, margin_mm
        bx1, by1 = w - margin_mm, h - margin_mm
        layout.add_lwpolyline(
            [(bx0, by0), (bx1, by0), (bx1, by1), (bx0, by1)],
            close=True,
            dxfattribs={"layer": "BORDER_TITLE"},
        )

        # Title block in bottom-right corner (180 mm wide x 60 mm high, scaled for A4)
        tb_w = min(180.0, (bx1 - bx0) * 0.6)
        tb_h = 56.0
        tx0, ty0 = bx1 - tb_w, by0
        tx1, ty1 = bx1, by0 + tb_h

        layout.add_lwpolyline(
            [(tx0, ty0), (tx1, ty0), (tx1, ty1), (tx0, ty1)],
            close=True,
            dxfattribs={"layer": "BORDER_TITLE"},
        )

        # Horizontal dividers inside title block
        for dy in (12.0, 24.0, 38.0):
            layout.add_line((tx0, ty0 + dy), (tx1, ty0 + dy), dxfattribs={"layer": "BORDER_TITLE"})

        # Vertical divider for scale/rev/date
        mid_x = tx0 + tb_w * 0.55
        layout.add_line((mid_x, ty0), (mid_x, ty0 + 24.0), dxfattribs={"layer": "BORDER_TITLE"})

        def _put(text: str, x: float, y: float, ht: float = 2.8):
            t = layout.add_text(text, dxfattribs={"layer": "ANNOTATIONS", "height": ht})
            t.set_placement((x, y))

        _put(f"FUNDI STUDIO | {data.project_name}", tx0 + 3.0, ty1 - 8.0, 3.2)
        _put(data.drawing_title, tx0 + 3.0, ty0 + 41.0, 3.0)
        _put(f"Client: {data.client}", tx0 + 3.0, ty0 + 28.0, 2.5)
        _put(f"Drawn: {data.drawn_by}  Checked: {data.checked_by}", tx0 + 3.0, ty0 + 15.0, 2.3)
        _put(f"Date: {data.date}", mid_x + 3.0, ty0 + 15.0, 2.3)
        _put(f"Dwg No: {data.drawing_number}", tx0 + 3.0, ty0 + 4.0, 2.8)
        _put(f"Scale: {data.drawing_scale}  Rev: {data.revision}", mid_x + 3.0, ty0 + 4.0, 2.5)

        # Revision table above title block
        if data.revisions:
            row_h = 6.0
            rev_y0 = ty1
            for idx, rev in enumerate(data.revisions[:6]):
                ry = rev_y0 + idx * row_h
                layout.add_lwpolyline(
                    [(tx0, ry), (tx1, ry), (tx1, ry + row_h), (tx0, ry + row_h)],
                    close=True,
                    dxfattribs={"layer": "BORDER_TITLE"},
                )
                _put(f"{rev.rev} | {rev.date} | {rev.description} ({rev.by})", tx0 + 2.0, ry + 1.5, 2.2)

        # Paper-space viewport looking at modelspace extents
        if add_viewport:
            msp = doc.modelspace()
            ext = ezdxf_bbox.extents(msp)
            if ext.has_data:
                cx = (ext.extmin.x + ext.extmax.x) / 2.0
                cy = (ext.extmin.y + ext.extmax.y) / 2.0
                model_h = max(ext.size.y, 100.0)
            else:
                cx, cy, model_h = 0.0, 0.0, 2000.0

            vp_w = (bx1 - bx0) - 20.0
            vp_h = (by1 - by0) - tb_h - 20.0
            vp_center = ((bx0 + bx1) / 2.0, (by0 + tb_h + by1) / 2.0)
            scale_den = cls._parse_scale(data.drawing_scale)
            view_height = max(model_h * 1.15, vp_h * scale_den * 0.5)

            layout.add_viewport(
                center=vp_center,
                size=(max(vp_w, 50.0), max(vp_h, 50.0)),
                view_center_point=(cx, cy),
                view_height=view_height,
            )

        return layout
