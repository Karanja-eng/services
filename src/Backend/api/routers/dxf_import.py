"""DXF import endpoint for Fundi Studio BIM.

POST /api/bim/import-dxf
    Accepts a multipart .dxf upload and returns parsed DXF JSON that the
    frontend DXFImporter turns into BIMCore elements:

        {
          "entities": [{type, layer, vertices, closed, blockName, attributes, z, handle}],
          "layers":   [{name, color, linetype, zOffset, frozen, off}],
          "blocks":   [{name, entities: [...same entity shape...]}],
          "extents":  {minX, minY, maxX, maxY},
          "units":    "mm" | ...,
          "unitScale": <millimetres per drawing unit>
        }

Entity types emitted: LINE, LWPOLYLINE (2D POLYLINE is mapped to it), ARC,
CIRCLE, SPLINE (flattened), INSERT, TEXT (MTEXT is mapped to it). Bulged
polyline segments are flattened so the frontend only deals with straight
segments. Geometry is returned in the drawing's own units; the frontend scales
by ``unitScale``.
"""

from __future__ import annotations

import base64
import io
import logging
import math
import os
import shutil
import subprocess
import tempfile
from typing import Any

import ezdxf
from ezdxf import bbox as ezbbox
from ezdxf import recover
from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/bim", tags=["bim"])

MAX_UPLOAD_BYTES = 50 * 1024 * 1024
FLATTEN_DISTANCE = 2.0  # max sagitta (drawing units) when flattening bulges/splines

# $INSUNITS code -> (name, millimetres per unit)
_INSUNITS = {
    0: ("unitless", 1.0),
    1: ("in", 25.4),
    2: ("ft", 304.8),
    4: ("mm", 1.0),
    5: ("cm", 10.0),
    6: ("m", 1000.0),
    8: ("microinch", 0.0000254),
    9: ("mil", 0.0254),
    10: ("yd", 914.4),
    13: ("micron", 0.001),
    14: ("dm", 100.0),
}

_ZOFFSET_APPID_HINTS = ("ELEV", "LEVEL", "Z_", "ZOFF", "OFFSET", "HEIGHT")


def _f(v: Any) -> float:
    return float(v)


def _xdata_values(entity) -> dict[str, list]:
    """Extract extended entity data as {appid: [values]} (best effort)."""
    out: dict[str, list] = {}
    try:
        xd = entity.xdata
        if xd is None:
            return out
        for appid, tags in xd.data.items():
            vals = []
            for tag in tags:
                code, value = tag.code, tag.value
                if code in (1000, 1001, 1002, 1070, 1071, 1040, 1041, 1042):
                    vals.append(value if isinstance(value, (int, float, str)) else str(value))
            out[str(appid)] = vals
    except Exception:  # xdata is optional metadata
        return {}
    return out


def _z_from_xdata(xdata: dict[str, list]) -> float | None:
    """Pick a numeric Z offset from xdata whose appid hints at an elevation."""
    for appid, vals in xdata.items():
        if any(h in appid.upper() for h in _ZOFFSET_APPID_HINTS):
            for v in vals:
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    return float(v)
                if isinstance(v, str):
                    try:
                        return float(v)
                    except ValueError:
                        continue
    return None


def _path_vertices(entity, distance: float = FLATTEN_DISTANCE) -> list[list[float]]:
    from ezdxf import path as ezpath

    p = ezpath.make_path(entity)
    return [[v.x, v.y] for v in p.flattening(distance)]


def _entity_to_dict(e) -> dict | None:
    """Convert one DXF entity to the JSON shape; None if unsupported."""
    t = e.dxftype()
    dxf = e.dxf
    layer = dxf.get("layer", "0")

    entity: dict[str, Any] = {
        "type": t,
        "layer": layer,
        "vertices": [],
        "closed": False,
        "blockName": None,
        "attributes": {},
        "z": None,
        "handle": dxf.get("handle"),
    }

    if t == "LINE":
        entity["vertices"] = [[dxf.start.x, dxf.start.y], [dxf.end.x, dxf.end.y]]
        entity["z"] = _f(dxf.start.z)
    elif t == "LWPOLYLINE":
        pts = list(e.get_points("xyb"))
        has_bulge = any(abs(p[2]) > 1e-9 for p in pts)
        if has_bulge:
            try:
                verts = _path_vertices(e)
            except Exception:
                verts = [[p[0], p[1]] for p in pts]
        else:
            verts = [[p[0], p[1]] for p in pts]
        entity["vertices"] = verts
        entity["closed"] = bool(e.closed)
        entity["z"] = _f(dxf.get("elevation", 0.0))
        entity["attributes"] = {"hasBulges": has_bulge}
    elif t == "POLYLINE":
        if not e.is_2d_polyline:
            return None
        entity["type"] = "LWPOLYLINE"
        entity["vertices"] = [[v.dxf.location.x, v.dxf.location.y] for v in e.vertices]
        entity["closed"] = bool(e.is_closed)
        if len(entity["vertices"]) < 2:
            return None
    elif t == "INSERT":
        entity["blockName"] = dxf.name
        entity["vertices"] = [[dxf.insert.x, dxf.insert.y]]
        entity["z"] = _f(dxf.insert.z)
        attrs: dict[str, Any] = {
            "xscale": _f(dxf.get("xscale", 1.0)),
            "yscale": _f(dxf.get("yscale", 1.0)),
            "rotation": _f(dxf.get("rotation", 0.0)),
        }
        tags = {}
        for a in getattr(e, "attribs", []):
            tags[a.dxf.tag] = a.dxf.text
        if tags:
            attrs["attribs"] = tags
        entity["attributes"] = attrs
    elif t == "ARC":
        entity["vertices"] = [[dxf.center.x, dxf.center.y]]
        entity["z"] = _f(dxf.center.z)
        entity["attributes"] = {
            "radius": _f(dxf.radius),
            "start_angle": _f(dxf.start_angle),
            "end_angle": _f(dxf.end_angle),
        }
    elif t == "CIRCLE":
        entity["vertices"] = [[dxf.center.x, dxf.center.y]]
        entity["z"] = _f(dxf.center.z)
        entity["attributes"] = {"radius": _f(dxf.radius)}
    elif t == "SPLINE":
        try:
            pts = [[v.x, v.y] for v in e.flattening(FLATTEN_DISTANCE)]
        except Exception:
            pts = [[v[0], v[1]] for v in (e.control_points or [])]
        if len(pts) < 2:
            return None
        entity["vertices"] = pts
        entity["closed"] = bool(e.closed)
    elif t == "TEXT":
        entity["vertices"] = [[dxf.insert.x, dxf.insert.y]]
        entity["z"] = _f(dxf.insert.z)
        entity["attributes"] = {"text": dxf.get("text", ""), "height": _f(dxf.get("height", 0.0))}
    elif t == "MTEXT":
        entity["type"] = "TEXT"
        entity["vertices"] = [[dxf.insert.x, dxf.insert.y]]
        entity["z"] = _f(dxf.insert.z)
        entity["attributes"] = {"text": e.plain_text(), "height": _f(dxf.get("char_height", 0.0))}
    else:
        return None

    xdata = _xdata_values(e)
    if xdata:
        entity["attributes"]["xdata"] = xdata
        zx = _z_from_xdata(xdata)
        if zx is not None:
            entity["attributes"]["elevation"] = zx
    return entity


def _extents(msp) -> dict[str, float]:
    default = {"minX": 0.0, "minY": 0.0, "maxX": 10000.0, "maxY": 10000.0}
    try:
        box = ezbbox.extents(msp)
        if not box.has_data:
            return default
        return {
            "minX": _f(box.extmin.x),
            "minY": _f(box.extmin.y),
            "maxX": _f(box.extmax.x),
            "maxY": _f(box.extmax.y),
        }
    except Exception:
        logger.warning("Could not compute DXF extents", exc_info=True)
        return default


def _read_doc(path: str):
    try:
        return ezdxf.readfile(path)
    except ezdxf.DXFStructureError:
        # Damaged file: try ezdxf's recovery mode before giving up.
        doc, _auditor = recover.readfile(path)
        return doc


def parse_dxf_file(path: str) -> dict[str, Any]:
    """Parse a DXF file on disk into the JSON structure the frontend expects."""
    doc = _read_doc(path)
    msp = doc.modelspace()

    entities = []
    for e in msp:
        d = _entity_to_dict(e)
        if d is not None:
            entities.append(d)

    layers = []
    for layer in doc.layers:
        xdata = _xdata_values(layer)
        layers.append(
            {
                "name": layer.dxf.name,
                "color": layer.dxf.get("color", 7),
                "linetype": layer.dxf.get("linetype", "Continuous"),
                "frozen": bool(layer.is_frozen()),
                "off": bool(layer.is_off()),
                "zOffset": _z_from_xdata(xdata),
            }
        )

    blocks = []
    for block in doc.blocks:
        if block.name.startswith("*"):
            continue
        b_entities = []
        for be in block:
            d = _entity_to_dict(be)
            if d is not None:
                b_entities.append(d)
        blocks.append({"name": block.name, "entities": b_entities})

    units_code = int(doc.header.get("$INSUNITS", 0) or 0)
    units_name, mm_per_unit = _INSUNITS.get(units_code, ("unitless", 1.0))

    return {
        "entities": entities,
        "layers": layers,
        "blocks": blocks,
        "extents": _extents(msp),
        "units": units_name,
        "unitScale": mm_per_unit,
    }


def _convert_dwg_to_dxf(dwg_path: str, dxf_path: str) -> None:
    """Convert a .dwg file to .dxf via LibreDWG (dwg2dxf) or configured converter."""
    try:
        from drawing_intelligence.dwg_converter import convert_dwg_to_dxf
        out = convert_dwg_to_dxf(dwg_path, os.path.dirname(dxf_path))
        if str(out) != dxf_path and os.path.exists(out):
            shutil.copy2(out, dxf_path)
        return
    except Exception:
        pass

    exe = shutil.which("dwg2dxf") or "dwg2dxf"
    proc = subprocess.run([exe, dwg_path, "-o", dxf_path], capture_output=True, text=True, timeout=120)
    if proc.returncode != 0 or not os.path.exists(dxf_path) or os.path.getsize(dxf_path) == 0:
        raise HTTPException(422, f"DWG conversion failed: {(proc.stderr or proc.stdout)[:400]}")


@router.post("/import-dxf")
async def import_dxf(file: UploadFile = File(...)):
    filename = file.filename or ""
    lower = filename.lower()
    if not (lower.endswith(".dxf") or lower.endswith(".dwg")):
        raise HTTPException(400, "Only .dxf or .dwg files accepted")

    content = await file.read()
    if not content:
        raise HTTPException(400, "Uploaded file is empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"File too large (limit {MAX_UPLOAD_BYTES // (1024 * 1024)} MB)")

    tmp_path = None
    tmp_dwg_path = None
    try:
        if lower.endswith(".dwg"):
            with tempfile.NamedTemporaryFile(suffix=".dwg", delete=False) as tmp_dwg:
                tmp_dwg.write(content)
                tmp_dwg_path = tmp_dwg.name
            fd, tmp_path = tempfile.mkstemp(suffix=".dxf")
            os.close(fd)
            await run_in_threadpool(_convert_dwg_to_dxf, tmp_dwg_path, tmp_path)
        else:
            with tempfile.NamedTemporaryFile(suffix=".dxf", delete=False) as tmp:
                tmp.write(content)
                tmp_path = tmp.name
        # ezdxf parsing is CPU bound: keep it off the event loop.
        return await run_in_threadpool(parse_dxf_file, tmp_path)
    except HTTPException:
        raise
    except (ezdxf.DXFError, IOError, UnicodeDecodeError) as exc:
        logger.warning("DXF parse failed for %s: %s", filename, exc)
        raise HTTPException(422, f"Could not read DXF file: {exc}") from exc
    finally:
        if tmp_dwg_path and os.path.exists(tmp_dwg_path):
            os.unlink(tmp_dwg_path)
        if tmp_path and os.path.exists(tmp_path):
            os.unlink(tmp_path)


@router.post("/import-pdf")
async def import_pdf(file: UploadFile = File(...)):
    filename = file.filename or ""
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(400, "Only .pdf files accepted")

    content = await file.read()
    if not content:
        raise HTTPException(400, "Uploaded file is empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"File too large (limit {MAX_UPLOAD_BYTES // (1024 * 1024)} MB)")

    try:
        from pdf2image import convert_from_bytes
    except ImportError as exc:
        raise HTTPException(500, f"pdf2image is not installed: {exc}") from exc

    def _render_first_page() -> dict[str, Any]:
        images = convert_from_bytes(content, first_page=1, last_page=1, dpi=150)
        if not images:
            raise ValueError("PDF produced no pages")
        img = images[0]
        buf = io.BytesIO()
        img.save(buf, format="PNG")
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        return {
            "filename": filename,
            "width": img.width,
            "height": img.height,
            "imageUrl": f"data:image/png;base64,{b64}",
        }

    try:
        return await run_in_threadpool(_render_first_page)
    except Exception as exc:
        logger.warning("PDF render failed for %s: %s", filename, exc)
        raise HTTPException(422, f"Could not render PDF page: {exc}") from exc


@router.post("/import-ifc")
async def import_ifc(file: UploadFile = File(...)):
    filename = file.filename or ""
    if not filename.lower().endswith(".ifc"):
        raise HTTPException(400, "Only .ifc files accepted")
    content = await file.read()
    if not content:
        raise HTTPException(400, "Uploaded file is empty")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, f"File too large (limit {MAX_UPLOAD_BYTES // (1024 * 1024)} MB)")
    b64 = base64.b64encode(content).decode("ascii")
    return {
        "filename": filename,
        "size": len(content),
        "ifcBase64": b64,
    }
