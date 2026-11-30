"""
Service adapter connecting Fundi Studio's backend API to the updated
embedded CAD Generator (``src/Backend/Cad_Generator/engineering_system``).

Provides:
- Template catalogue & generation via ``TemplateAPI`` (no IfcOpenShell required)
- Shared Phase 12 engineering drawing contract (``draw_engineering_element``)
- DXF rasterization to PNG / SVG via ``DXFRasterizer``
- XDATA provenance attachment and validation via ``FundiXDataWriter`` / ``FundiXDataReader``
- Optional ISO paper-space sheet & title block generation via ``FundiSheetBuilder``
"""
from __future__ import annotations

import base64
import os
import sys
import uuid
from typing import Any, Dict, List, Optional

import ezdxf

from . import store

_CAD_GENERATOR_DIR = os.path.abspath(
    os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "Cad_Generator")
)
if _CAD_GENERATOR_DIR not in sys.path:
    sys.path.insert(0, _CAD_GENERATOR_DIR)

from engineering_system.template_api import TemplateAPI, SUPPORTED_MEMBERS
from engineering_system.drawing.xdata import FundiXDataWriter, FundiXDataReader, EngineeringXData
from engineering_system.drawing.sheet import FundiSheetBuilder, TitleBlockData
from engineering_system.rendering.rasterizer import DXFRasterizer


# Map canonical / frontend element types to TemplateAPI member_type keys
_ELEMENT_TYPE_ALIASES: Dict[str, str] = {
    "beam": "beam",
    "rc_beam": "beam",
    "column": "column",
    "rc_column": "column",
    "slab": "slab",
    "rc_slab": "slab",
    "slab_plan": "slab_plan",
    "wall": "wall",
    "rc_wall": "wall",
    "retaining_wall": "retaining_wall",
    "pad_footing": "pad_footing",
    "pad": "pad_footing",
    "strip_footing": "strip_footing",
    "strip": "strip_footing",
    "stair": "stair",
    "stair_mst2": "stair_mst2",
    "stair_detail_dxf": "stair_detail_dxf",
    "corbel": "corbel",
    "half_joint": "half_joint",
    "nib": "nib",
    "intersection": "intersection",
    "bs8666": "bs8666",
    "roof": "roof",
    "water_tank": "water_tank",
    "paving": "paving",
    "civil_manhole": "civil_manhole",
    "sanitation": "sanitation",
}


def list_templates() -> Dict[str, Any]:
    """Return all supported TemplateAPI generators and their default parameters."""
    items: List[Dict[str, Any]] = []
    for key in TemplateAPI.list_supported():
        items.append({
            "member_type": key,
            "default_params": TemplateAPI.default_params(key),
        })
    return {"templates": items, "count": len(items), "supported": sorted(SUPPORTED_MEMBERS)}


def _sanitize_drawing_id(raw_id: str) -> str:
    safe = "".join(ch if (ch.isalnum() or ch in "._-") else "-" for ch in raw_id)
    safe = safe.strip("-")[:110] or f"dwg-{uuid.uuid4().hex[:8]}"
    return safe


def draw_engineering_element(payload: Dict[str, Any]) -> Dict[str, Any]:
    """
    Shared Phase 12 engineering drawing contract.

    Accepts verified engineering parameters and generates an editable DXF via
    the embedded Python CAD Generator, attaches FUNDI_ENGINE XDATA provenance,
    optionally adds a paper-space sheet, validates DXF readability, and
    optionally renders a PNG/SVG preview from the same DXF.
    """
    element_type_raw = str(payload.get("element_type") or payload.get("template") or "beam").strip().lower()
    member_type = _ELEMENT_TYPE_ALIASES.get(element_type_raw, element_type_raw)

    project_id = str(payload.get("project_id") or "fundi-project")
    element_id = str(payload.get("element_id") or f"{member_type}-1")
    design_rev = int(payload.get("design_revision") or 1)
    drawing_rev = int(payload.get("drawing_revision") or 1)

    base_id = _sanitize_drawing_id(f"{project_id}-{element_id}-d{design_rev}-r{drawing_rev}")
    dxf_path = store.path_for(base_id, "dxf")

    params = dict(payload.get("parameters") or payload.get("params") or {})
    result = TemplateAPI.generate(
        member_type=member_type,
        params_dict=params,
        output_path=dxf_path,
    )

    if not result.success or not result.dxf_path or not os.path.exists(result.dxf_path):
        return {
            "success": False,
            "drawing_id": base_id,
            "element_id": element_id,
            "element_type": member_type,
            "design_revision": design_rev,
            "drawing_revision": drawing_rev,
            "dxf_url": None,
            "preview_url": None,
            "validation": {"valid": False, "errors": result.errors, "warnings": result.warnings},
            "errors": result.errors,
        }

    # Post-process DXF: attach XDATA provenance + optional paper-space sheet
    xdata_count = 0
    entity_count = 0
    layers: List[str] = []
    try:
        doc = ezdxf.readfile(result.dxf_path)
        msp = doc.modelspace()
        entities = list(msp)
        entity_count = len(entities)
        layers = [lyr.dxf.name for lyr in doc.layers]

        rebar_meta = dict(payload.get("reinforcement") or {})
        mat_meta = dict(payload.get("materials") or {})
        code_meta = dict(payload.get("code_checks") or {})
        if result.model is not None and hasattr(result.model, "metadata"):
            m_meta = getattr(result.model, "metadata") or {}
            if not code_meta:
                code_meta = {k: v for k, v in m_meta.items() if isinstance(v, (str, int, float, bool))}

        xdata = EngineeringXData(
            object_id=element_id,
            member_type=member_type,
            dimensions=result.params_used or params,
            reinforcement=rebar_meta,
            material_grades=mat_meta,
            code_checks=code_meta,
        )
        # Attach to first 20 concrete/rebar entities for fast round-trip provenance
        target_entities = [e for e in entities if getattr(e.dxf, "layer", "") in ("CONCRETE", "REBAR_MAIN", "REBAR_BOT", "REBAR_TOP")][:20]
        if not target_entities and entities:
            target_entities = entities[:5]
        xdata_count = FundiXDataWriter.attach_to_entities(doc, target_entities, xdata)

        sheet_size = payload.get("sheet_size")
        if sheet_size:
            tb_raw = payload.get("title_block") or {}
            tb = TitleBlockData(
                drawing_number=str(tb_raw.get("drawing_number") or element_id.upper()),
                project_name=str(tb_raw.get("project_name") or project_id),
                drawing_title=str(tb_raw.get("drawing_title") or f"{member_type.replace('_', ' ').title()} Detail"),
                revision=f"R{drawing_rev}",
                drawing_scale=str(payload.get("scale") or tb_raw.get("scale") or "1:20"),
                client=str(tb_raw.get("client") or "Fundi Client"),
            )
            FundiSheetBuilder.create_sheet(doc, sheet_size=str(sheet_size), title_data=tb)

        doc.saveas(result.dxf_path)
    except Exception as exc:
        result.warnings.append(f"DXF post-processing warning: {exc}")

    # Optional rasterization preview (PNG or SVG)
    preview_url: Optional[str] = None
    preview_fmt = str(payload.get("preview_format") or "").lower().lstrip(".")
    if preview_fmt in ("png", "svg"):
        try:
            prev_path = store.path_for(base_id, preview_fmt)
            if preview_fmt == "png":
                DXFRasterizer.dxf_to_png(result.dxf_path, prev_path, dpi=int(payload.get("dpi") or 120))
            else:
                DXFRasterizer.dxf_to_svg(result.dxf_path, prev_path)
            preview_url = store.url_for(base_id, preview_fmt)
        except Exception as exc:
            result.warnings.append(f"Preview render warning: {exc}")

    dxf_b64: Optional[str] = None
    if payload.get("include_dxf_base64"):
        with open(result.dxf_path, "rb") as f:
            dxf_b64 = base64.b64encode(f.read()).decode("ascii")

    return {
        "success": True,
        "drawing_id": base_id,
        "project_id": project_id,
        "element_id": element_id,
        "element_type": member_type,
        "design_revision": design_rev,
        "drawing_revision": drawing_rev,
        "units": str(payload.get("units") or "mm"),
        "scale": str(payload.get("scale") or "1:20"),
        "dxf_url": store.url_for(base_id, "dxf"),
        "dxf_api_url": f"/api/cad-ifc/file/{base_id}.dxf",
        "preview_url": preview_url,
        "preview_api_url": f"/api/cad-ifc/file/{base_id}.{preview_fmt}" if preview_url else None,
        "dxf_base64": dxf_b64,
        "params_used": result.params_used,
        "layers": layers,
        "entity_count": entity_count,
        "xdata_count": xdata_count,
        "validation": {
            "valid": True,
            "warnings": result.warnings,
            "errors": [],
        },
        "errors": [],
    }


def render_dxf_artefact(
    drawing_id: Optional[str] = None,
    dxf_base64: Optional[str] = None,
    fmt: str = "png",
    dpi: int = 150,
    bg: str = "#FFFFFF",
) -> bytes:
    """Render an existing stored DXF or base64-encoded DXF to PNG or SVG bytes."""
    fmt_clean = fmt.lower().lstrip(".")
    if fmt_clean not in ("png", "svg"):
        raise ValueError(f"Unsupported render format {fmt!r}; expected 'png' or 'svg'.")

    if drawing_id:
        dxf_path = store.path_for(drawing_id, "dxf")
        if not os.path.exists(dxf_path):
            raise FileNotFoundError(f"DXF artefact {drawing_id!r} not found.")
        source: Any = dxf_path
    elif dxf_base64:
        import tempfile
        raw = base64.b64decode(dxf_base64)
        with tempfile.NamedTemporaryFile(suffix=".dxf", delete=False) as tmp:
            tmp.write(raw)
            tmp_path = tmp.name
        try:
            if fmt_clean == "png":
                return DXFRasterizer.dxf_to_png_bytes(tmp_path, dpi=dpi, bg=bg)
            return DXFRasterizer.dxf_to_svg_string(tmp_path, bg=bg).encode("utf-8")
        finally:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
    else:
        raise ValueError("Either 'drawing_id' or 'dxf_base64' must be provided.")

    if fmt_clean == "png":
        return DXFRasterizer.dxf_to_png_bytes(source, dpi=dpi, bg=bg)
    return DXFRasterizer.dxf_to_svg_string(source, bg=bg).encode("utf-8")
