"""Tests for sheet_identifier and storey_detector.

All DXF documents are built in memory with ezdxf (no files, no DB). Each document
is converted to a small duck-typed sheet (entities, layers, bbox) so the tests
exercise the modules without depending on ingestion.py.
"""
from __future__ import annotations

import sys
from dataclasses import dataclass, field
from pathlib import Path

import ezdxf
import pytest

_PACKAGE_DIR = Path(__file__).resolve().parents[1]
for _path in (_PACKAGE_DIR.parent, _PACKAGE_DIR):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

try:
    from drawing_intelligence.sheet_identifier import DrawingDiscipline, identify_sheet
    from drawing_intelligence.storey_detector import detect_storeys
except ImportError:
    from sheet_identifier import DrawingDiscipline, identify_sheet
    from storey_detector import detect_storeys

SHEET_W, SHEET_H = 420.0, 297.0
BOTTOM_RIGHT = (380.0, 20.0)


@dataclass
class _Entity:
    entity_type: str
    layer: str
    text: str | None = None
    insert: tuple[float, float] | None = None
    start: tuple[float, float] | None = None
    end: tuple[float, float] | None = None


@dataclass
class _Sheet:
    sheet_id: str = "sheet-1"
    source_doc_id: str = "doc-1"
    entities: list[_Entity] = field(default_factory=list)
    layers: list[str] = field(default_factory=list)
    bbox: tuple[float, float, float, float] | None = None
    units: str = "mm"


def _new_doc() -> ezdxf.document.Drawing:
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    msp.add_line((0, 0), (SHEET_W, SHEET_H), dxfattribs={"layer": "FRAME"})
    if "FRAME" not in doc.layers:
        doc.layers.new("FRAME")
    return doc


def _add_text(doc, text: str, at: tuple[float, float] = BOTTOM_RIGHT, layer: str = "TEXT") -> None:
    if layer not in doc.layers:
        doc.layers.new(layer)
    doc.modelspace().add_text(text, dxfattribs={"insert": at, "layer": layer, "height": 3.5})


def _add_line_on(doc, layer: str) -> None:
    if layer not in doc.layers:
        doc.layers.new(layer)
    doc.modelspace().add_line((10, 10), (100, 10), dxfattribs={"layer": layer})


def _to_sheet(doc) -> _Sheet:
    entities: list[_Entity] = []
    for e in doc.modelspace():
        kind = e.dxftype()
        layer = e.dxf.layer
        if kind == "TEXT":
            entities.append(_Entity(kind, layer, text=e.dxf.text, insert=(e.dxf.insert.x, e.dxf.insert.y)))
        elif kind == "MTEXT":
            entities.append(_Entity(kind, layer, text=e.text, insert=(e.dxf.insert.x, e.dxf.insert.y)))
        elif kind == "LINE":
            entities.append(
                _Entity(kind, layer, start=(e.dxf.start.x, e.dxf.start.y), end=(e.dxf.end.x, e.dxf.end.y))
            )
    return _Sheet(entities=entities, layers=[layer.dxf.name for layer in doc.layers])


# --------------------------------------------------------------------------- #
# sheet_identifier
# --------------------------------------------------------------------------- #

def test_01_title_block_text_gives_structural_discipline():
    doc = _new_doc()
    _add_text(doc, "GROUND FLOOR STRUCTURAL PLAN")
    result = identify_sheet(_to_sheet(doc))
    assert result.discipline == DrawingDiscipline.STRUCTURAL
    assert result.title_block_found is True
    assert result.drawing_title == "GROUND FLOOR STRUCTURAL PLAN"


def test_02_scale_denominator_is_extracted():
    doc = _new_doc()
    _add_text(doc, "1:50")
    result = identify_sheet(_to_sheet(doc))
    assert result.scale_denominator == 50


def test_03_drawing_number_is_extracted():
    doc = _new_doc()
    _add_text(doc, "Drawing No: FDS-001-S-01")
    result = identify_sheet(_to_sheet(doc))
    assert result.drawing_number == "FDS-001-S-01"
    assert result.confidence == pytest.approx(0.95)


def test_04_layer_names_infer_structural_without_title_block():
    doc = _new_doc()
    for layer in ("S-WALL", "S-COL", "S-BM"):
        _add_line_on(doc, layer)
    result = identify_sheet(_to_sheet(doc))
    assert result.title_block_found is False
    assert result.discipline == DrawingDiscipline.STRUCTURAL
    assert result.confidence == pytest.approx(0.55)


# --------------------------------------------------------------------------- #
# storey_detector
# --------------------------------------------------------------------------- #

def test_05_level_markers_give_two_storeys_at_correct_levels():
    doc = _new_doc()
    _add_text(doc, "+3.600", at=(50, 150))
    _add_text(doc, "\u00b10.000", at=(50, 50))
    sheet = _to_sheet(doc)
    storeys = detect_storeys(sheet, identify_sheet(sheet))
    assert [s.level_m for s in storeys] == pytest.approx([0.0, 3.6])
    assert [s.ordinal for s in storeys] == [0, 1]
    assert [s.name for s in storeys] == ["Ground Floor", "First Floor"]
    assert all(s.source == "level_marker" for s in storeys)


def test_06_markers_within_tolerance_are_one_storey():
    doc = _new_doc()
    _add_text(doc, "+3.600", at=(50, 150))
    _add_text(doc, "+3.620", at=(200, 150))
    sheet = _to_sheet(doc)
    storeys = detect_storeys(sheet, identify_sheet(sheet))
    assert len(storeys) == 1
    assert storeys[0].level_m == pytest.approx(3.6, abs=0.03)
    assert len(storeys[0].source_refs) == 2


def test_07_no_markers_returns_single_low_confidence_storey():
    doc = _new_doc()
    _add_line_on(doc, "S-WALL")
    sheet = _to_sheet(doc)
    storeys = detect_storeys(sheet, identify_sheet(sheet))
    assert len(storeys) == 1
    assert storeys[0].name == "Ground Floor"
    assert storeys[0].source == "inferred"
    assert storeys[0].confidence <= 0.3


def test_08_layer_named_first_yields_ordinal_one():
    doc = _new_doc()
    _add_line_on(doc, "FIRST")
    sheet = _to_sheet(doc)
    storeys = detect_storeys(sheet, identify_sheet(sheet))
    assert len(storeys) == 1
    assert storeys[0].ordinal == 1
    assert storeys[0].source == "layer_name"
    assert storeys[0].name == "First Floor"
