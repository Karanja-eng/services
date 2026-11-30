"""
Drawing Ingestion — deterministic DXF / PDF / raster loading.
No AI/ML.  All coordinate normalisation goes through units.py.
"""
from __future__ import annotations

import hashlib
import io
import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import ezdxf

from .units import detect_units, UnitsReport
from .dwg_converter import convert_dwg_to_dxf

# ---------------------------------------------------------------------------
# Public data types
# ---------------------------------------------------------------------------

@dataclass
class RawEntity:
    entity_type: str          # LINE, CIRCLE, LWPOLYLINE, TEXT, INSERT …
    layer: str
    geometry: dict[str, Any]  # type-specific coords / params
    extra: dict[str, Any] = field(default_factory=dict)


@dataclass
class RawSheet:
    name: str
    source: str               # 'modelspace' | 'paperspace' | 'pdf-page-N'
    entities: list[RawEntity] = field(default_factory=list)
    bounding_box: tuple[float, float, float, float] | None = None  # minx,miny,maxx,maxy


@dataclass
class NormalisedDrawingDocument:
    source_hash: str
    file_path: str
    file_format: str          # 'dxf' | 'pdf-vector' | 'pdf-raster' | 'image'
    units_report: UnitsReport
    sheets: list[RawSheet]
    metadata: dict[str, Any]
    warnings: list[str]


# ---------------------------------------------------------------------------
# Internal helpers
# ---------------------------------------------------------------------------

def _file_hash(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _dxf_entity_to_raw(e) -> RawEntity | None:
    """Convert an ezdxf entity to a RawEntity.  Returns None for unsupported types."""
    t = e.dxftype()
    layer = getattr(e.dxf, "layer", "0")
    try:
        if t == "LINE":
            return RawEntity("LINE", layer, {
                "start": list(e.dxf.start),
                "end":   list(e.dxf.end),
            })
        if t == "CIRCLE":
            return RawEntity("CIRCLE", layer, {
                "center": list(e.dxf.center),
                "radius": e.dxf.radius,
            })
        if t in ("LWPOLYLINE", "POLYLINE"):
            pts = [(p[0], p[1]) for p in e.get_points()]
            closed = bool(getattr(e.dxf, "closed", False) or
                          getattr(e, "is_closed", False))
            return RawEntity(t, layer, {"points": pts, "closed": closed})
        if t == "ARC":
            return RawEntity("ARC", layer, {
                "center":      list(e.dxf.center),
                "radius":      e.dxf.radius,
                "start_angle": e.dxf.start_angle,
                "end_angle":   e.dxf.end_angle,
            })
        if t == "TEXT":
            return RawEntity("TEXT", layer, {
                "insert": list(e.dxf.insert),
                "text":   e.dxf.text,
                "height": getattr(e.dxf, "height", 0),
            })
        if t == "MTEXT":
            return RawEntity("MTEXT", layer, {
                "insert": list(e.dxf.insert),
                "text":   e.text if hasattr(e, "text") else "",
                "height": getattr(e.dxf, "char_height", 0),
            })
        if t == "INSERT":
            return RawEntity("INSERT", layer, {
                "name":   e.dxf.name,
                "insert": list(e.dxf.insert),
                "xscale": getattr(e.dxf, "xscale", 1),
                "yscale": getattr(e.dxf, "yscale", 1),
            })
        if t in ("DIMENSION",):
            return RawEntity("DIMENSION", layer, {
                "dimtype": getattr(e.dxf, "dimtype", -1),
                "text":    getattr(e.dxf, "text", ""),
            })
    except Exception:
        pass
    return None


def _bbox(entities: list[RawEntity]) -> tuple[float, float, float, float] | None:
    xs, ys = [], []
    for ent in entities:
        g = ent.geometry
        for key in ("start", "end", "center", "insert"):
            if key in g:
                xs.append(g[key][0]); ys.append(g[key][1])
        if "points" in g:
            for p in g["points"]:
                xs.append(p[0]); ys.append(p[1])
    if not xs:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


# ---------------------------------------------------------------------------
# DXF ingestion
# ---------------------------------------------------------------------------

def _ingest_dxf(path: str | Path, warnings: list[str]) -> tuple[list[RawSheet], dict]:
    doc = ezdxf.readfile(str(path))
    msp = doc.modelspace()
    entities: list[RawEntity] = []
    for e in msp:
        raw = _dxf_entity_to_raw(e)
        if raw:
            entities.append(raw)
    sheet = RawSheet("Model", "modelspace", entities, _bbox(entities))
    fundi_xdata: list[dict] = []
    try:
        import sys as _sys
        from pathlib import Path as _Path
        _cg = str(_Path(__file__).resolve().parent.parent / "Cad_Generator")
        if _cg not in _sys.path:
            _sys.path.insert(0, _cg)
        from engineering_system.drawing.xdata import FundiXDataReader
        fundi_xdata = FundiXDataReader.read_document(doc)
    except Exception:
        fundi_xdata = []
    metadata = {
        "dxf_version": doc.dxfversion,
        "insunits": int(doc.header.get("$INSUNITS", 0)),
        "layer_names": [l.dxf.name for l in doc.layers],
        "block_names": [b.name for b in doc.blocks if not b.name.startswith("*")],
        "fundi_xdata": fundi_xdata,
    }
    return [sheet], metadata


# ---------------------------------------------------------------------------
# PDF ingestion
# ---------------------------------------------------------------------------

def _ingest_pdf(path: str | Path, warnings: list[str]) -> tuple[list[RawSheet], dict]:
    try:
        import fitz  # PyMuPDF
    except ImportError:
        warnings.append("PyMuPDF not available; PDF ingestion limited to raster fallback.")
        return _ingest_pdf_raster(path, warnings)

    pdf = fitz.open(str(path))
    sheets: list[RawSheet] = []
    for page_no, page in enumerate(pdf):
        entities: list[RawEntity] = []
        # Vector paths
        for path_obj in page.get_drawings():
            pts = [(p.x, p.y) for item in path_obj.get("items", [])
                   for p in ([item[1]] if item[0] == "l" else
                              [item[1], item[4]] if item[0] == "c" else [])]
            if pts:
                entities.append(RawEntity("PDF_PATH", "0", {"points": pts, "closed": False}))
        # Text blocks
        for block in page.get_text("dict").get("blocks", []):
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    bbox = span.get("bbox", [0, 0, 0, 0])
                    entities.append(RawEntity("TEXT", "0", {
                        "insert": [bbox[0], bbox[1]],
                        "text":   span.get("text", ""),
                        "height": span.get("size", 0),
                    }))
        rect = page.rect
        sheets.append(RawSheet(
            f"Page-{page_no+1}", f"pdf-page-{page_no+1}", entities,
            (rect.x0, rect.y0, rect.x1, rect.y1),
        ))
    return sheets, {"page_count": len(pdf)}


def _ingest_pdf_raster(path: str | Path, warnings: list[str]) -> tuple[list[RawSheet], dict]:
    warnings.append("PDF loaded as raster; vector geometry not available.")
    return [], {"page_count": 0}


# ---------------------------------------------------------------------------
# Raster / image ingestion
# ---------------------------------------------------------------------------

def _ingest_image(path: str | Path, warnings: list[str]) -> tuple[list[RawSheet], dict]:
    try:
        import cv2
        import numpy as np
    except ImportError:
        warnings.append("OpenCV not available; image line detection skipped.")
        return [], {}
    img = cv2.imread(str(path), cv2.IMREAD_GRAYSCALE)
    if img is None:
        warnings.append(f"Could not open image: {path}")
        return [], {}
    edges = cv2.Canny(img, 50, 150, apertureSize=3)
    lines = cv2.HoughLinesP(edges, 1, 3.14159 / 180, 80, minLineLength=20, maxLineGap=5)
    entities: list[RawEntity] = []
    if lines is not None:
        for line in lines:
            x1, y1, x2, y2 = line[0]
            entities.append(RawEntity("LINE", "0", {
                "start": [float(x1), float(y1)],
                "end":   [float(x2), float(y2)],
            }))
    h, w = img.shape
    sheet = RawSheet("Image", "image", entities, (0.0, 0.0, float(w), float(h)))
    return [sheet], {"width": w, "height": h}


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def ingest_drawing(file_path: str | Path) -> NormalisedDrawingDocument:
    """
    Load, hash, detect units and normalise a drawing file.
    Supports .dxf, .pdf, .png, .jpg, .tif.
    """
    path = Path(file_path).resolve()
    if not path.exists():
        raise FileNotFoundError(f"Drawing not found: {path}")

    warnings: list[str] = []
    source_hash = _file_hash(path)
    suffix = path.suffix.lower()

    if suffix == ".dxf":
        sheets, metadata = _ingest_dxf(path, warnings)
        fmt = "dxf"
    elif suffix == ".dwg":
        converted = convert_dwg_to_dxf(path)
        sheets, metadata = _ingest_dxf(converted, warnings)
        metadata["converted_from_dwg"] = str(path)
        fmt = "dwg"
    elif suffix == ".pdf":
        sheets, metadata = _ingest_pdf(path, warnings)
        fmt = "pdf-vector"
    elif suffix in (".png", ".jpg", ".jpeg", ".tif", ".tiff", ".bmp"):
        sheets, metadata = _ingest_image(path, warnings)
        fmt = "image"
    else:
        warnings.append(f"Unsupported format '{suffix}'; returning empty document.")
        sheets, metadata = [], {}
        fmt = "unknown"

    # Collect label heights and plan window for multi-signal unit detection
    label_heights: list[float] = []
    for sheet in sheets:
        for ent in sheet.entities:
            h = ent.geometry.get("height")
            if isinstance(h, (int, float)) and h > 0:
                label_heights.append(float(h))

    declared_code = int(metadata.get("insunits", 0))
    plan_window = sheets[0].bounding_box if sheets else None
    units_report = detect_units(
        declared_code=declared_code,
        label_heights=label_heights or None,
        plan_window=plan_window,
    )
    metadata["source_path"] = str(path)

    return NormalisedDrawingDocument(
        source_hash=source_hash,
        file_path=str(path),
        file_format=fmt,
        units_report=units_report,
        sheets=sheets,
        metadata=metadata,
        warnings=warnings,
    )
