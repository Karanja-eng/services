"""Bridge between structural design outputs and Cad_Generator DXF templates."""

from __future__ import annotations

import io
from typing import Any

import ezdxf
import httpx

from .bar_bending_schedule import (
    BarBendingSchedule,
    BeamDesignOutput,
    ColumnDesignOutput,
    FoundationDesignOutput,
    SlabDesignOutput,
)


class CadBridge:
    """Generates member DXF drawings via Cad_Generator TemplateAPI and fixes text scaling."""

    def __init__(self, template_api_base: str = "http://127.0.0.1:8001/api/cad-ifc") -> None:
        self.template_api_base = template_api_base.rstrip("/")

    def fix_text_scale(self, dxf_bytes: bytes, scale: float) -> bytes:
        """Multiply all TEXT/MTEXT entity heights by ``scale``."""
        if scale <= 0:
            return dxf_bytes
        stream = io.StringIO(dxf_bytes.decode("utf-8", errors="replace"))
        doc = ezdxf.read(stream)
        msp = doc.modelspace()
        for ent in msp:
            dxftype = ent.dxftype()
            if dxftype == "TEXT":
                ent.dxf.height = max(0.1, float(ent.dxf.height) * scale)
            elif dxftype == "MTEXT":
                ent.dxf.char_height = max(0.1, float(ent.dxf.char_height) * scale)
        out = io.StringIO()
        doc.write(out)
        return out.getvalue().encode("utf-8")

    def _fallback_dxf(self, title: str, width_mm: float, height_mm: float) -> bytes:
        doc = ezdxf.new("R2010")
        msp = doc.modelspace()
        msp.add_lwpolyline([(0, 0), (width_mm, 0), (width_mm, height_mm), (0, height_mm)], close=True)
        msp.add_text(title, dxfattribs={"height": 25.0, "insert": (50.0, height_mm + 50.0)})
        out = io.StringIO()
        doc.write(out)
        return out.getvalue().encode("utf-8")

    def _post_template(self, endpoint: str, payload: dict[str, Any], fallback_title: str, w: float, h: float) -> bytes:
        try:
            with httpx.Client(timeout=5.0) as client:
                resp = client.post(f"{self.template_api_base}{endpoint}", json=payload)
                if resp.status_code == 200:
                    data = resp.json()
                    if isinstance(data, dict) and data.get("dxf_bytes"):
                        return str(data["dxf_bytes"]).encode("utf-8")
                    if resp.headers.get("content-type", "").startswith("application/dxf"):
                        return resp.content
        except Exception:
            pass
        return self._fallback_dxf(fallback_title, w, h)

    def beam_to_dxf(
        self,
        design: BeamDesignOutput,
        bbs: BarBendingSchedule,
        paper_width_mm: float = 420.0,
    ) -> bytes:
        drawing_scale = paper_width_mm / max(design.span_mm, 1.0)
        payload = {
            "member_type": "beam",
            "element_id": design.member_ref,
            "parameters": {
                "span_clear_mm": design.span_mm,
                "width_mm": design.width_mm,
                "depth_mm": design.depth_mm,
                "bars": [b.model_dump() for b in bbs.bars],
            },
        }
        raw = self._post_template("/templates/generate", payload, f"BEAM {design.member_ref}", design.span_mm, design.depth_mm)
        return self.fix_text_scale(raw, drawing_scale)

    def column_to_dxf(
        self,
        design: ColumnDesignOutput,
        bbs: BarBendingSchedule,
        paper_width_mm: float = 420.0,
    ) -> bytes:
        drawing_scale = paper_width_mm / max(design.storey_height_mm, 1.0)
        payload = {
            "member_type": "column",
            "element_id": design.member_ref,
            "parameters": {
                "width_mm": design.width_mm,
                "depth_mm": design.depth_mm,
                "height_mm": design.storey_height_mm,
                "bars": [b.model_dump() for b in bbs.bars],
            },
        }
        raw = self._post_template("/templates/generate", payload, f"COLUMN {design.member_ref}", design.width_mm, design.storey_height_mm)
        return self.fix_text_scale(raw, drawing_scale)

    def slab_to_dxf(
        self,
        design: SlabDesignOutput,
        bbs: BarBendingSchedule,
        paper_width_mm: float = 420.0,
    ) -> bytes:
        drawing_scale = paper_width_mm / max(design.span_x_mm, 1.0)
        payload = {
            "member_type": "slab_plan",
            "element_id": design.member_ref,
            "parameters": {
                "span_x_mm": design.span_x_mm,
                "span_y_mm": design.span_y_mm,
                "thickness_mm": design.thickness_mm,
                "bars": [b.model_dump() for b in bbs.bars],
            },
        }
        raw = self._post_template("/templates/generate", payload, f"SLAB {design.member_ref}", design.span_x_mm, design.span_y_mm)
        return self.fix_text_scale(raw, drawing_scale)

    def foundation_to_dxf(
        self,
        design: FoundationDesignOutput,
        bbs: BarBendingSchedule,
        paper_width_mm: float = 420.0,
    ) -> bytes:
        drawing_scale = paper_width_mm / max(design.length_mm, 1.0)
        payload = {
            "member_type": "strip_footing",
            "element_id": design.member_ref,
            "parameters": {
                "length_mm": design.length_mm,
                "width_mm": design.width_mm,
                "depth_mm": design.depth_mm,
                "bars": [b.model_dump() for b in bbs.bars],
            },
        }
        raw = self._post_template("/templates/generate", payload, f"FOUNDATION {design.member_ref}", design.length_mm, design.width_mm)
        return self.fix_text_scale(raw, drawing_scale)
