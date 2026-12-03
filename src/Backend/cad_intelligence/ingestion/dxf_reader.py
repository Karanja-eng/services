"""Layer A document ingestion for Fundi Studio drawing intelligence.

``ingest_file`` turns a file on disk into an ``IngestResult`` containing hashed source
metadata and raw sheets/entities. It interprets nothing: classification, unit detection and
proposal generation happen downstream.

Contract
--------
* Never raises. Every failure is captured in ``IngestResult.errors``.
* ``errors`` are reserved for files that cannot be used at all (unreadable, zero bytes,
  unsupported, DWG, PDF without pages). A structurally valid document that simply holds no
  entities (e.g. an empty DXF) is reported as a warning.
* Format is decided from magic bytes first; the extension is only a fallback and a mismatch
  is reported as a warning.

Coordinate conventions
----------------------
* DXF: raw drawing units, as stored.
* PDF: PDF user-space points (1/72 inch), origin flipped to bottom-left so that Y points up as
  in CAD. ``RawSheet.units == "pt"``; ``RawSheet.scale`` is the scale denominator found in the
  title block text (1:100 -> 100.0) or 1.0 when none was found.
* Raster: pixel space, ``RawSheet.units == "px"``.
"""

from __future__ import annotations

import hashlib
import math
import re
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from uuid import UUID, uuid4

import logging

from ..contracts.drawing_contract import DrawingUnits, IngestResult, RawEntity, RawSheet, SourceDocument

try:  # ezdxf is only required for DXF input
    import ezdxf
    from ezdxf import bbox as ezdxf_bbox
    from ezdxf import recover as ezdxf_recover
    from ezdxf.math import Vec3
except ImportError:  # pragma: no cover - depends on environment
    ezdxf = None  # type: ignore[assignment]
    ezdxf_bbox = None  # type: ignore[assignment]
    ezdxf_recover = None  # type: ignore[assignment]
    Vec3 = None  # type: ignore[assignment,misc]

try:  # PyMuPDF is only required for PDF input
    import pymupdf as fitz
except ImportError:  # pragma: no cover - depends on environment
    try:
        import fitz  # type: ignore[no-redef]
    except ImportError:
        fitz = None  # type: ignore[assignment]

try:  # Pillow is only required for raster input
    from PIL import Image
except ImportError:  # pragma: no cover - depends on environment
    Image = None  # type: ignore[assignment]

log = logging.getLogger(__name__)

DWG_ERROR_MESSAGE = "DWG requires external converter, see dwg_converter.py"

SUPPORTED_EXTENSIONS: dict[str, str] = {
    ".dxf": "dxf",
    ".pdf": "pdf",
    ".png": "png",
    ".jpg": "jpg",
    ".jpeg": "jpg",
    ".tif": "tiff",
    ".tiff": "tiff",
}
_EXTENSION_FORMATS: dict[str, str] = {**SUPPORTED_EXTENSIONS, ".dwg": "dwg"}
_RASTER_FORMATS = {"png", "jpg", "tiff"}

_HEAD_BYTES = 4096
_CHUNK_BYTES = 1 << 20
_MAX_DETAILED_CORRUPT_WARNINGS = 20

_INSUNITS_MAP: dict[int, DrawingUnits] = {
    0: DrawingUnits.UNKNOWN,
    1: DrawingUnits.INCH,
    2: DrawingUnits.FEET,
    4: DrawingUnits.MM,
    5: DrawingUnits.CM,
    6: DrawingUnits.M,
}
_METRIC_UNITS = {DrawingUnits.MM, DrawingUnits.CM, DrawingUnits.M}
_IMPERIAL_UNITS = {DrawingUnits.INCH, DrawingUnits.FEET}

_METRIC_TEXT = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mm|cm|m|metres?|meters?)\b", re.IGNORECASE
)
_IMPERIAL_TEXT = re.compile(
    r"""\d+\s*'(?:\s*-?\s*\d+(?:[ -]\d+/\d+)?\s*")?"""
    r"""|\b\d+(?:\.\d+)?\s*(?:ft|feet|inch(?:es)?)\b"""
    r"""|\d+\s*\"""",
    re.IGNORECASE,
)
_SCALE_LABELED = re.compile(
    r"\bSCALES?\b[^0-9\n]{0,12}1\s*[:/]\s*(\d+(?:\.\d+)?)", re.IGNORECASE
)
_SCALE_BARE = re.compile(r"(?<![\d:/.])1\s*:\s*(\d{2,4})(?![\d:])")
_NOT_TO_SCALE = re.compile(r"\b(?:NTS|NOT\s+TO\s+SCALE)\b", re.IGNORECASE)
_DWG_MAGIC = re.compile(rb"^AC\d{4}")

_TEXT_WIDTH_FACTOR = 0.6
_MTEXT_LINE_SPACING = 1.67
_BEZIER_SEGMENTS = 8


# --------------------------------------------------------------------------- #
# Public helpers
# --------------------------------------------------------------------------- #


def compute_sha256(path: str | Path) -> str:
    """Return the hex SHA-256 of the file's bytes (streamed, deterministic)."""
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(_CHUNK_BYTES), b""):
            digest.update(chunk)
    return digest.hexdigest()


def detect_format(path: str | Path, head: bytes) -> tuple[str, list[str]]:
    """Decide the file format from magic bytes, falling back to the extension.

    Returns ``(format, warnings)``. ``format`` is one of dxf, dwg, pdf, png, jpg, tiff or
    ``"unknown"``.
    """
    warnings: list[str] = []
    ext_format = _EXTENSION_FORMATS.get(Path(path).suffix.lower())
    magic_format = _sniff_magic(head)

    if magic_format is not None:
        if ext_format is not None and ext_format != magic_format:
            warnings.append(
                f"file extension indicates '{ext_format}' but content is '{magic_format}'; "
                f"treating as '{magic_format}'"
            )
        return magic_format, warnings

    if ext_format is not None:
        warnings.append(
            f"content signature not recognised; relying on extension '{ext_format}'"
        )
        return ext_format, warnings

    return "unknown", warnings


def ingest_file(path: str | Path) -> IngestResult:
    """Ingest a drawing file. Never raises; problems are reported in ``errors``."""
    path_str = str(path)
    log.info("ingest_started", path=path_str)
    try:
        result = _ingest(path_str)
    except Exception as exc:  # noqa: BLE001 - the contract is "never raise"
        log.exception("ingest_unexpected_failure", path=path_str)
        result = _failure_result(
            path_str, f"unexpected ingestion failure: {type(exc).__name__}: {exc}"
        )
    log.info(
        "ingest_finished",
        path=path_str,
        format=result.source_doc.format,
        sheets=len(result.sheets),
        entities=result.entity_count,
        warnings=len(result.warnings),
        errors=len(result.errors),
    )
    return result


# --------------------------------------------------------------------------- #
# Orchestration
# --------------------------------------------------------------------------- #


def _ingest(path_str: str) -> IngestResult:
    path = Path(path_str)
    if not path.is_file():
        return _failure_result(path_str, f"file not found or not a regular file: {path_str}")

    try:
        sha256, head, size = _hash_and_head(path)
    except OSError as exc:
        return _failure_result(path_str, f"unreadable file: {exc}")

    if size == 0:
        return _failure_result(path_str, "file is empty (0 bytes)", sha256=sha256)

    fmt, warnings = detect_format(path, head)
    errors: list[str] = []
    source_doc = SourceDocument(
        path=str(path.resolve()), sha256=sha256, format=fmt
    )

    sheets: list[RawSheet] = []
    if fmt == "dwg":
        errors.append(DWG_ERROR_MESSAGE)
    elif fmt == "dxf":
        sheets = _ingest_dxf(path, source_doc.id, warnings, errors)
    elif fmt == "pdf":
        sheets = _ingest_pdf(path, source_doc.id, warnings, errors)
    elif fmt in _RASTER_FORMATS:
        sheets = _ingest_raster(path, fmt, source_doc.id, warnings, errors)
    else:
        suffix = path.suffix or "(no extension)"
        errors.append(
            f"unsupported or unrecognised file format {suffix}; supported: "
            f"{', '.join(sorted(SUPPORTED_EXTENSIONS))}"
        )

    return IngestResult(
        source_doc=source_doc,
        sheets=sheets,
        entity_count=sum(len(sheet.entities) for sheet in sheets),
        warnings=warnings,
        errors=errors,
    )


def _failure_result(
    path_str: str, message: str, sha256: str = "", fmt: str = "unknown"
) -> IngestResult:
    return IngestResult(
        source_doc=SourceDocument(path=path_str, sha256=sha256, format=fmt),
        sheets=[],
        entity_count=0,
        warnings=[],
        errors=[message],
    )


def _hash_and_head(path: Path) -> tuple[str, bytes, int]:
    digest = hashlib.sha256()
    head = b""
    size = 0
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(_CHUNK_BYTES), b""):
            if not head:
                head = chunk[:_HEAD_BYTES]
            digest.update(chunk)
            size += len(chunk)
    return digest.hexdigest(), head, size


def _sniff_magic(head: bytes) -> str | None:
    if head.startswith(b"%PDF"):
        return "pdf"
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if head[:4] in (b"II*\x00", b"MM\x00*", b"II+\x00", b"MM\x00+"):
        return "tiff"
    if _DWG_MAGIC.match(head):
        return "dwg"
    if _looks_like_dxf(head):
        return "dxf"
    return None


def _looks_like_dxf(head: bytes) -> bool:
    if head.startswith(b"AutoCAD Binary DXF"):
        return True
    text = head.decode("utf-8-sig", errors="replace").lstrip()
    lines = text.splitlines()
    index = 0
    while index + 1 < len(lines):
        code = lines[index].strip()
        value = lines[index + 1].strip()
        if code == "999":  # comment pair
            index += 2
            continue
        return code == "0" and value.upper() == "SECTION"
    return False


# --------------------------------------------------------------------------- #
# Shared text-signal helpers
# --------------------------------------------------------------------------- #


def _unit_text_signal_counts(texts: list[str]) -> tuple[int, int]:
    metric = sum(1 for text in texts if _METRIC_TEXT.search(text))
    imperial = sum(1 for text in texts if _IMPERIAL_TEXT.search(text))
    return metric, imperial


def _warn_mixed_text_units(texts: list[str], warnings: list[str]) -> None:
    metric, imperial = _unit_text_signal_counts(texts)
    if metric and imperial:
        warnings.append(
            f"mixed units signals in text: {metric} metric and {imperial} imperial "
            "dimension-like text entities"
        )


def _bbox_dict(x0: float, y0: float, x1: float, y1: float) -> dict[str, list[float]]:
    return {"min": [min(x0, x1), min(y0, y1)], "max": [max(x0, x1), max(y0, y1)]}


# --------------------------------------------------------------------------- #
# DXF
# --------------------------------------------------------------------------- #


@dataclass
class _DxfContext:
    unknown_layers: Counter = field(default_factory=Counter)
    missing_blocks: Counter = field(default_factory=Counter)
    skipped_types: Counter = field(default_factory=Counter)
    corrupt: list[str] = field(default_factory=list)
    texts: list[str] = field(default_factory=list)


def _finite(values: list[float], label: str) -> list[float]:
    for value in values:
        if not math.isfinite(value):
            raise ValueError(f"non-finite value in {label}")
    return values


def _vec(value: Any, label: str = "point") -> list[float]:
    point = Vec3(value)
    return _finite([float(point.x), float(point.y), float(point.z)], label)


def _text_bbox(
    insert: list[float], width: float, height: float, rotation_deg: float
) -> dict[str, list[float]]:
    angle = math.radians(rotation_deg)
    cos_a, sin_a = math.cos(angle), math.sin(angle)
    corners = [(0.0, 0.0), (width, 0.0), (width, height), (0.0, height)]
    xs = [insert[0] + cx * cos_a - cy * sin_a for cx, cy in corners]
    ys = [insert[1] + cx * sin_a + cy * cos_a for cx, cy in corners]
    return _bbox_dict(min(xs), min(ys), max(xs), max(ys))


def _dxf_line(entity: Any) -> tuple[dict, dict]:
    return (
        {"start": _vec(entity.dxf.start, "LINE start"), "end": _vec(entity.dxf.end, "LINE end")},
        {},
    )


def _dxf_lwpolyline(entity: Any) -> tuple[dict, dict]:
    points: list[list[float]] = []
    bulges: list[float] = []
    for x, y, bulge in entity.get_points("xyb"):
        points.append(_finite([float(x), float(y)], "LWPOLYLINE vertex"))
        bulges.append(float(bulge))
    if not points:
        raise ValueError("LWPOLYLINE has no vertices")
    geometry: dict[str, Any] = {"points": points, "closed": bool(entity.closed)}
    if any(bulges):
        geometry["bulges"] = bulges
    properties = {"elevation": float(entity.dxf.get("elevation", 0.0))}
    return geometry, properties


def _dxf_arc(entity: Any) -> tuple[dict, dict]:
    geometry = {
        "center": _vec(entity.dxf.center, "ARC center"),
        "radius": float(entity.dxf.radius),
        "start_angle": float(entity.dxf.start_angle),
        "end_angle": float(entity.dxf.end_angle),
    }
    _finite([geometry["radius"], geometry["start_angle"], geometry["end_angle"]], "ARC")
    return geometry, {}


def _dxf_circle(entity: Any) -> tuple[dict, dict]:
    geometry = {"center": _vec(entity.dxf.center, "CIRCLE center"), "radius": float(entity.dxf.radius)}
    _finite([geometry["radius"]], "CIRCLE radius")
    return geometry, {}


def _dxf_insert(entity: Any) -> tuple[dict, dict]:
    geometry = {
        "insertion": _vec(entity.dxf.insert, "INSERT insertion"),
        "rotation": float(entity.dxf.get("rotation", 0.0)),
        "scale": [
            float(entity.dxf.get("xscale", 1.0)),
            float(entity.dxf.get("yscale", 1.0)),
            float(entity.dxf.get("zscale", 1.0)),
        ],
    }
    _finite([geometry["rotation"], *geometry["scale"]], "INSERT")
    properties: dict[str, Any] = {"block_name": str(entity.dxf.name)}
    attribs = {str(a.dxf.tag): str(a.dxf.text) for a in getattr(entity, "attribs", [])}
    if attribs:
        properties["attribs"] = attribs
    return geometry, properties


def _dxf_text(entity: Any) -> tuple[dict, dict]:
    text = str(entity.dxf.text)
    height = float(entity.dxf.get("height", 2.5))
    width_factor = float(entity.dxf.get("width", 1.0))
    rotation = float(entity.dxf.get("rotation", 0.0))
    insert = _vec(entity.dxf.insert, "TEXT insertion")
    _finite([height, width_factor, rotation], "TEXT")
    width = len(text) * height * _TEXT_WIDTH_FACTOR * width_factor
    geometry = {
        "insertion": insert,
        "bounding_box": _text_bbox(insert, width, height, rotation),
    }
    properties = {"text": text, "height": height, "rotation": rotation, "bbox_is_estimate": True}
    return geometry, properties


def _dxf_mtext(entity: Any) -> tuple[dict, dict]:
    raw = str(entity.text)
    try:
        plain = str(entity.plain_text())
    except Exception:  # noqa: BLE001 - fall back to raw text if the parser rejects the markup
        plain = raw
    height = float(entity.dxf.get("char_height", 2.5))
    declared_width = float(entity.dxf.get("width", 0.0))
    rotation = float(entity.dxf.get("rotation", 0.0))
    insert = _vec(entity.dxf.insert, "MTEXT insertion")
    _finite([height, declared_width, rotation], "MTEXT")
    lines = plain.splitlines() or [plain]
    longest = max((len(line) for line in lines), default=0)
    width = declared_width if declared_width > 0 else longest * height * _TEXT_WIDTH_FACTOR
    box_height = len(lines) * height * _MTEXT_LINE_SPACING
    geometry = {
        "insertion": insert,
        "bounding_box": _text_bbox(insert, width, box_height, rotation),
    }
    properties = {
        "text": plain,
        "raw_text": raw,
        "height": height,
        "rotation": rotation,
        "bbox_is_estimate": True,
    }
    return geometry, properties


def _dxf_hatch(entity: Any) -> tuple[dict, dict]:
    box = ezdxf_bbox.extents([entity])
    if not box.has_data:
        raise ValueError("HATCH has no boundary extents")
    geometry = {
        "bounding_box": _bbox_dict(
            float(box.extmin.x), float(box.extmin.y), float(box.extmax.x), float(box.extmax.y)
        )
    }
    _finite([*geometry["bounding_box"]["min"], *geometry["bounding_box"]["max"]], "HATCH")
    properties = {
        "pattern_name": str(entity.dxf.get("pattern_name", "")),
        "solid_fill": bool(entity.dxf.get("solid_fill", 0)),
        "path_count": len(entity.paths),
    }
    return geometry, properties


def _dxf_dimension(entity: Any) -> tuple[dict, dict]:
    geometry: dict[str, Any] = {"defpoint": _vec(entity.dxf.defpoint, "DIMENSION defpoint")}
    if entity.dxf.hasattr("text_midpoint"):
        geometry["text_midpoint"] = _vec(entity.dxf.text_midpoint, "DIMENSION text midpoint")
    override = str(entity.dxf.get("text", "")).strip()
    if override == "<>":
        override = ""
    measurement: float | None = None
    try:
        value = entity.get_measurement()
        if isinstance(value, (int, float)) and math.isfinite(float(value)):
            measurement = float(value)
    except Exception:  # noqa: BLE001 - measurement is optional supporting data
        measurement = None
    properties = {
        "text": override,
        "measurement": measurement,
        "dim_type": int(entity.dxf.get("dimtype", 0)),
    }
    return geometry, properties


_DXF_EXTRACTORS: dict[str, Callable[[Any], tuple[dict, dict]]] = {
    "LINE": _dxf_line,
    "LWPOLYLINE": _dxf_lwpolyline,
    "ARC": _dxf_arc,
    "CIRCLE": _dxf_circle,
    "INSERT": _dxf_insert,
    "TEXT": _dxf_text,
    "MTEXT": _dxf_mtext,
    "HATCH": _dxf_hatch,
    "DIMENSION": _dxf_dimension,
}


def _ingest_dxf(
    path: Path, source_doc_id: UUID, warnings: list[str], errors: list[str]
) -> list[RawSheet]:
    if ezdxf is None:
        errors.append("ezdxf is not installed; DXF files cannot be ingested")
        return []

    try:
        doc = ezdxf.readfile(str(path))
    except Exception as first_error:  # noqa: BLE001 - try structural recovery before giving up
        log.warning("dxf_read_failed_trying_recovery", path=str(path), error=str(first_error))
        try:
            doc, auditor = ezdxf_recover.readfile(str(path))
        except Exception as recovery_error:  # noqa: BLE001
            errors.append(
                f"unreadable DXF file: {first_error}; recovery also failed: {recovery_error}"
            )
            return []
        warnings.append(
            f"DXF structure was damaged ({first_error}); recovered with "
            f"{len(auditor.fixes)} fixes and {len(auditor.errors)} unresolved errors"
        )

    return sheets_from_ezdxf_document(doc, source_doc_id, warnings)


def sheets_from_ezdxf_document(
    doc: Any, source_doc_id: UUID | None = None, warnings: list[str] | None = None
) -> list[RawSheet]:
    """Convert an already-loaded ezdxf document into raw sheets (no file access).

    ``warnings`` is appended to when supplied. Used by ``ingest_file`` and by callers that
    build documents in memory.
    """
    if warnings is None:
        warnings = []
    if source_doc_id is None:
        source_doc_id = uuid4()
    units = _dxf_units(doc, warnings)
    ctx = _DxfContext()
    sheets: list[RawSheet] = []

    for layout in doc.layouts:
        entities = _extract_layout(doc, layout, source_doc_id, ctx)
        if not entities:
            if layout.is_modelspace:
                warnings.append("modelspace is empty")
            else:
                warnings.append(f"layout '{layout.name}' is empty and was skipped")
                continue
        sheets.append(
            RawSheet(
                source_doc_id=source_doc_id,
                sheet_name=str(layout.name),
                units=units.value,
                scale=1.0,
                entities=entities,
            )
        )

    for layer_name, count in sorted(ctx.unknown_layers.items()):
        warnings.append(
            f"unknown layer '{layer_name}' referenced by {count} entities but not defined "
            "in the layer table"
        )
    for block_name, count in sorted(ctx.missing_blocks.items()):
        warnings.append(
            f"missing block definition '{block_name}' referenced by {count} INSERT entities"
        )
    for message in ctx.corrupt[:_MAX_DETAILED_CORRUPT_WARNINGS]:
        warnings.append(f"corrupt entity skipped: {message}")
    if len(ctx.corrupt) > _MAX_DETAILED_CORRUPT_WARNINGS:
        warnings.append(
            f"{len(ctx.corrupt) - _MAX_DETAILED_CORRUPT_WARNINGS} further corrupt entities "
            "were skipped"
        )
    if ctx.skipped_types:
        summary = ", ".join(f"{name} x{count}" for name, count in sorted(ctx.skipped_types.items()))
        warnings.append(f"unsupported entity types not extracted: {summary}")

    _warn_mixed_text_units(ctx.texts, warnings)

    if sum(len(sheet.entities) for sheet in sheets) == 0:
        warnings.append("DXF contains no extractable entities")

    return sheets


def _dxf_units(doc: Any, warnings: list[str]) -> DrawingUnits:
    raw_code = doc.header.get("$INSUNITS", 0)
    code = int(raw_code) if raw_code is not None else 0
    units = _INSUNITS_MAP.get(code)
    if units is None:
        warnings.append(f"unsupported $INSUNITS code {code}; units treated as unknown")
        units = DrawingUnits.UNKNOWN
    elif units is DrawingUnits.UNKNOWN:
        warnings.append("$INSUNITS is unitless or undeclared; drawing units are unknown")

    measurement = doc.header.get("$MEASUREMENT")
    if measurement is not None:
        if units in _METRIC_UNITS and int(measurement) == 0:
            warnings.append(
                f"mixed units signals: $INSUNITS declares {units.value} but $MEASUREMENT is imperial"
            )
        elif units in _IMPERIAL_UNITS and int(measurement) == 1:
            warnings.append(
                f"mixed units signals: $INSUNITS declares {units.value} but $MEASUREMENT is metric"
            )
    return units


def _extract_layout(
    doc: Any, layout: Any, source_doc_id: UUID, ctx: _DxfContext
) -> list[RawEntity]:
    entities: list[RawEntity] = []
    for index, entity in enumerate(layout):
        entity_type = entity.dxftype()
        extractor = _DXF_EXTRACTORS.get(entity_type)
        if extractor is None:
            ctx.skipped_types[entity_type] += 1
            continue

        handle = ""
        try:
            handle = str(entity.dxf.get("handle") or "")
            source_ref = handle or f"{layout.name}#{index}"
            layer = str(entity.dxf.get("layer", "0"))
            geometry, properties = extractor(entity)
            if entity_type == "INSERT":
                block_name = properties["block_name"]
                if block_name not in doc.blocks:
                    ctx.missing_blocks[block_name] += 1
            if not doc.layers.has_entry(layer):
                ctx.unknown_layers[layer] += 1
            if entity_type in ("TEXT", "MTEXT", "DIMENSION") and properties.get("text"):
                ctx.texts.append(properties["text"])
            entities.append(
                RawEntity(
                    source_doc_id=source_doc_id,
                    entity_type=entity_type,
                    layer=layer,
                    geometry=geometry,
                    properties=properties,
                    source_ref=source_ref,
                )
            )
        except Exception as exc:  # noqa: BLE001 - one bad entity must not abort the sheet
            ctx.corrupt.append(f"{layout.name}/{handle or index} {entity_type}: {exc}")
            log.warning(
                "dxf_corrupt_entity",
                layout=str(layout.name),
                handle=handle,
                entity_type=entity_type,
                error=str(exc),
            )
    return entities


# --------------------------------------------------------------------------- #
# PDF
# --------------------------------------------------------------------------- #


def _ingest_pdf(
    path: Path, source_doc_id: UUID, warnings: list[str], errors: list[str]
) -> list[RawSheet]:
    if fitz is None:
        errors.append("PyMuPDF is not installed; PDF files cannot be ingested")
        return []

    try:
        pdf = fitz.open(str(path))
    except Exception as exc:  # noqa: BLE001
        errors.append(f"unreadable PDF file: {exc}")
        return []

    sheets: list[RawSheet] = []
    all_texts: list[str] = []
    try:
        if pdf.needs_pass:
            errors.append("PDF is password protected and cannot be read")
            return []
        if pdf.page_count == 0:
            errors.append("PDF contains no pages")
            return []

        for page_index in range(pdf.page_count):
            number = page_index + 1
            try:
                sheet, texts = _ingest_pdf_page(pdf[page_index], number, source_doc_id, warnings)
            except Exception as exc:  # noqa: BLE001
                warnings.append(f"page {number}: extraction failed ({exc}); page skipped")
                log.warning("pdf_page_failed", page=number, error=str(exc))
                continue
            sheets.append(sheet)
            all_texts.extend(texts)
    finally:
        pdf.close()

    if not sheets:
        errors.append("no PDF page could be read")
    _warn_mixed_text_units(all_texts, warnings)
    return sheets


def _ingest_pdf_page(
    page: Any, number: int, source_doc_id: UUID, warnings: list[str]
) -> tuple[RawSheet, list[str]]:
    rect = page.rect
    origin_x, top_y = float(rect.x0), float(rect.y1)

    if page.rotation:
        warnings.append(
            f"page {number}: rotated {page.rotation} degrees; coordinates are in unrotated page space"
        )

    def to_cad(point: Any) -> list[float]:
        x, y = (point.x, point.y) if hasattr(point, "x") else (point[0], point[1])
        return [float(x) - origin_x, top_y - float(y)]

    entities: list[RawEntity] = []

    drawings = page.get_drawings()
    for drawing_index, drawing in enumerate(drawings):
        entities.extend(_pdf_drawing_entities(drawing, number, drawing_index, to_cad, source_doc_id))

    texts: list[str] = []
    text_entity_count = 0
    for block in page.get_text("dict").get("blocks", []):
        if block.get("type") != 0:
            continue
        lines: list[str] = []
        sizes: list[float] = []
        for line in block.get("lines", []):
            spans = line.get("spans", [])
            lines.append("".join(str(span.get("text", "")) for span in spans))
            sizes.extend(float(span.get("size", 0.0)) for span in spans)
        text = "\n".join(line for line in lines if line.strip())
        if not text.strip():
            continue
        x0, y0, x1, y1 = block["bbox"]
        low = to_cad((x0, y1))
        high = to_cad((x1, y0))
        texts.append(text)
        text_entity_count += 1
        entities.append(
            RawEntity(
                source_doc_id=source_doc_id,
                entity_type="TEXT",
                layer="PDF_TEXT",
                geometry={"bounding_box": _bbox_dict(low[0], low[1], high[0], high[1])},
                properties={
                    "text": text,
                    "font_size": max(sizes) if sizes else None,
                    "line_count": len(lines),
                    "block_no": block.get("number"),
                },
                source_ref=f"p{number}:t{block.get('number', text_entity_count)}",
            )
        )

    image_count = len(page.get_images(full=True))
    if not drawings and image_count:
        warnings.append(
            f"page {number}: raster-only page (no vector paths, {image_count} images); "
            "flagged for raster processing pipeline"
        )
        low, high = to_cad((rect.x0, rect.y1)), to_cad((rect.x1, rect.y0))
        entities.append(
            RawEntity(
                source_doc_id=source_doc_id,
                entity_type="RASTER_IMAGE",
                layer="RASTER",
                geometry={"bounding_box": _bbox_dict(low[0], low[1], high[0], high[1])},
                properties={
                    "raster_only": True,
                    "image_count": image_count,
                    "requires_raster_processing": True,
                },
                source_ref=f"p{number}:raster",
            )
        )
    elif not drawings and not texts:
        warnings.append(f"page {number}: empty page (no vectors, text or images)")

    scale, scale_warnings = _detect_pdf_scale(texts)
    warnings.extend(f"page {number}: {message}" for message in scale_warnings)

    sheet = RawSheet(
        source_doc_id=source_doc_id,
        sheet_name=f"Page {number}",
        units="pt",
        scale=scale,
        entities=entities,
    )
    return sheet, texts


def _pdf_drawing_entities(
    drawing: dict,
    page_number: int,
    drawing_index: int,
    to_cad: Callable[[Any], list[float]],
    source_doc_id: UUID,
) -> list[RawEntity]:
    layer = str(drawing.get("layer") or "PDF_VECTOR")
    base_properties = {
        "stroke_color": _json_color(drawing.get("color")),
        "fill_color": _json_color(drawing.get("fill")),
        "line_width": drawing.get("width"),
    }
    close_path = bool(drawing.get("closePath"))
    entities: list[RawEntity] = []
    chain: list[list[float]] = []

    def emit(entity_type: str, geometry: dict, extra: dict | None = None) -> None:
        entities.append(
            RawEntity(
                source_doc_id=source_doc_id,
                entity_type=entity_type,
                layer=layer,
                geometry=geometry,
                properties={**base_properties, **(extra or {})},
                source_ref=f"p{page_number}:d{drawing_index}:{len(entities)}",
            )
        )

    def flush() -> None:
        nonlocal chain
        points, chain = chain, []
        if len(points) < 2:
            return
        if len(points) == 2:
            emit("LINE", {"start": [*points[0], 0.0], "end": [*points[1], 0.0]})
            return
        closed = close_path
        if _same_point(points[0], points[-1]):
            points = points[:-1]
            closed = True
        emit("LWPOLYLINE", {"points": points, "closed": closed})

    for item in drawing.get("items", []):
        kind = item[0]
        if kind == "l":
            start, end = to_cad(item[1]), to_cad(item[2])
            if chain and not _same_point(chain[-1], start):
                flush()
            if not chain:
                chain.append(start)
            chain.append(end)
        elif kind == "re":
            flush()
            rect = item[1]
            corners = [
                to_cad((rect.x0, rect.y0)),
                to_cad((rect.x1, rect.y0)),
                to_cad((rect.x1, rect.y1)),
                to_cad((rect.x0, rect.y1)),
            ]
            emit("LWPOLYLINE", {"points": corners, "closed": True}, {"source_primitive": "rect"})
        elif kind == "qu":
            flush()
            quad = item[1]
            corners = [to_cad(quad.ul), to_cad(quad.ur), to_cad(quad.lr), to_cad(quad.ll)]
            emit("LWPOLYLINE", {"points": corners, "closed": True}, {"source_primitive": "quad"})
        elif kind == "c":
            flush()
            control = [to_cad(item[i]) for i in range(1, 5)]
            emit(
                "LWPOLYLINE",
                {"points": _sample_bezier(control), "closed": False},
                {"source_primitive": "bezier"},
            )
    flush()
    return entities


def _json_color(value: Any) -> list[float] | None:
    if value is None:
        return None
    return [float(component) for component in value]


def _same_point(a: list[float], b: list[float], tolerance: float = 1e-6) -> bool:
    return abs(a[0] - b[0]) <= tolerance and abs(a[1] - b[1]) <= tolerance


def _sample_bezier(control: list[list[float]]) -> list[list[float]]:
    p0, p1, p2, p3 = control
    points: list[list[float]] = []
    for step in range(_BEZIER_SEGMENTS + 1):
        t = step / _BEZIER_SEGMENTS
        u = 1.0 - t
        x = u**3 * p0[0] + 3 * u**2 * t * p1[0] + 3 * u * t**2 * p2[0] + t**3 * p3[0]
        y = u**3 * p0[1] + 3 * u**2 * t * p1[1] + 3 * u * t**2 * p2[1] + t**3 * p3[1]
        points.append([x, y])
    return points


def _detect_pdf_scale(texts: list[str]) -> tuple[float, list[str]]:
    """Find the drawing scale denominator in page text. Returns ``(scale, warnings)``."""
    warnings: list[str] = []
    joined = "\n".join(texts)

    labeled = [float(match.group(1)) for match in _SCALE_LABELED.finditer(joined)]
    labeled = [value for value in labeled if value > 0]
    if labeled:
        distinct = list(dict.fromkeys(labeled))
        if len(distinct) > 1:
            warnings.append(
                "multiple drawing scales declared "
                f"({', '.join('1:' + format(v, 'g') for v in distinct)}); using the first"
            )
        return distinct[0], warnings

    bare = list(dict.fromkeys(float(m.group(1)) for m in _SCALE_BARE.finditer(joined)))
    if len(bare) == 1:
        warnings.append(
            f"scale 1:{bare[0]:g} inferred from unlabelled ratio text; verify against the title block"
        )
        return bare[0], warnings
    if len(bare) > 1:
        warnings.append("ambiguous scale-like ratios found; drawing scale not set")
        return 1.0, warnings

    if _NOT_TO_SCALE.search(joined):
        warnings.append("sheet is marked not to scale; drawing scale not set")
    else:
        warnings.append("no drawing scale found in title block text")
    return 1.0, warnings


# --------------------------------------------------------------------------- #
# Raster
# --------------------------------------------------------------------------- #


def _ingest_raster(
    path: Path, fmt: str, source_doc_id: UUID, warnings: list[str], errors: list[str]
) -> list[RawSheet]:
    if Image is None:
        errors.append("Pillow is not installed; raster images cannot be ingested")
        return []

    sheets: list[RawSheet] = []
    try:
        with Image.open(str(path)) as image:
            frame_count = int(getattr(image, "n_frames", 1))
            image_format = str(image.format or fmt).lower()
            for frame_index in range(frame_count):
                try:
                    image.seek(frame_index)
                    width, height = image.size
                    dpi = _image_dpi(image)
                    mode = str(image.mode)
                except Exception as exc:  # noqa: BLE001
                    if frame_index == 0:
                        raise
                    warnings.append(f"frame {frame_index + 1}: unreadable ({exc}); skipped")
                    continue

                entity = RawEntity(
                    source_doc_id=source_doc_id,
                    entity_type="RASTER_IMAGE",
                    layer="RASTER",
                    geometry={
                        "width_px": int(width),
                        "height_px": int(height),
                        "bounding_box": _bbox_dict(0.0, 0.0, float(width), float(height)),
                    },
                    properties={
                        "mode": mode,
                        "dpi": dpi,
                        "image_format": image_format,
                        "frame_index": frame_index,
                        "frame_count": frame_count,
                        "requires_raster_processing": True,
                    },
                    source_ref=f"frame:{frame_index}",
                )
                sheets.append(
                    RawSheet(
                        source_doc_id=source_doc_id,
                        sheet_name=f"Frame {frame_index + 1}" if frame_count > 1 else "Image",
                        units="px",
                        scale=1.0,
                        entities=[entity],
                    )
                )
    except Exception as exc:  # noqa: BLE001
        errors.append(f"unreadable image file: {exc}")
        return []

    warnings.append(
        f"{len(sheets)} raster sheet(s) flagged for raster processing pipeline; "
        "no vector entities were extracted"
    )
    return sheets


def _image_dpi(image: Any) -> list[float] | None:
    dpi = image.info.get("dpi")
    if not dpi:
        return None
    try:
        return [float(dpi[0]), float(dpi[1])]
    except (TypeError, ValueError, IndexError):
        return None
