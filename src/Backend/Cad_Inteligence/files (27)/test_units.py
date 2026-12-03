"""Tests for drawing_intelligence.units (unit detection and conversion)."""

from __future__ import annotations

import sys
from pathlib import Path

import ezdxf
import pytest

_BACKEND_ROOT = Path(__file__).resolve().parents[2] / "src" / "Backend"
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from drawing_intelligence.contracts import DrawingUnits, RawSheet  # noqa: E402
from drawing_intelligence.ingestion import sheets_from_ezdxf_document  # noqa: E402
from drawing_intelligence.units import (  # noqa: E402
    convert_geometry,
    convert_to_metres,
    detect_units,
)


def build_sheet(doc: ezdxf.document.Drawing) -> RawSheet:
    return sheets_from_ezdxf_document(doc)[0]


def new_doc(insunits: int) -> ezdxf.document.Drawing:
    doc = ezdxf.new("R2018")
    doc.header["$INSUNITS"] = insunits
    return doc


def add_texts(doc: ezdxf.document.Drawing, values: list[str]) -> None:
    msp = doc.modelspace()
    for index, value in enumerate(values):
        msp.add_text(value, height=100, dxfattribs={"insert": (index * 1000, -500)})


# ------------------------------- conversion ------------------------------- #


@pytest.mark.parametrize(
    ("value", "units", "expected"),
    [
        (1234.5, DrawingUnits.MM, 1.2345),
        (250.0, DrawingUnits.CM, 2.5),
        (3.6, DrawingUnits.M, 3.6),
        (12.0, DrawingUnits.INCH, 0.3048),
        (12.0, DrawingUnits.FEET, 3.6576),
    ],
)
def test_convert_to_metres_is_correct_to_six_decimals(value, units, expected) -> None:
    assert round(convert_to_metres(value, units), 6) == round(expected, 6)


def test_convert_to_metres_rejects_unknown_units() -> None:
    with pytest.raises(ValueError):
        convert_to_metres(1.0, DrawingUnits.UNKNOWN)


def test_convert_geometry_scales_lengths_but_not_angles_or_flags() -> None:
    geometry = {
        "start": [1000.0, 2000.0, 0.0],
        "points": [[0.0, 0.0], [500.0, 250.0]],
        "closed": True,
        "radius": 300.0,
        "start_angle": 45.0,
        "scale": [1.0, 1.0, 1.0],
        "bounding_box": {"min": [0.0, 0.0], "max": [100.0, 200.0]},
    }

    converted = convert_geometry(geometry, DrawingUnits.MM)

    assert converted["start"] == [1.0, 2.0, 0.0]
    assert converted["points"] == [[0.0, 0.0], [0.5, 0.25]]
    assert converted["radius"] == pytest.approx(0.3)
    assert converted["closed"] is True
    assert converted["start_angle"] == 45.0
    assert converted["scale"] == [1.0, 1.0, 1.0]
    assert converted["bounding_box"] == {"min": [0.0, 0.0], "max": [0.1, 0.2]}
    assert geometry["start"] == [1000.0, 2000.0, 0.0]  # input untouched


# ------------------------------- detection -------------------------------- #


def test_header_and_text_agree_gives_high_confidence() -> None:
    doc = new_doc(4)
    add_texts(doc, ["3600", "4200", "5000", "ALL DIMENSIONS IN MM"])

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.MM
    assert result.confidence == pytest.approx(0.9)
    assert result.requires_calibration is False
    assert any("$INSUNITS" in s for s in result.signals)


def test_header_only_gives_0_7_without_calibration() -> None:
    doc = new_doc(4)
    doc.modelspace().add_line((0, 0), (10000, 0))

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.MM
    assert result.confidence == pytest.approx(0.7)
    assert result.requires_calibration is False


def test_text_only_gives_0_5_and_requires_calibration() -> None:
    doc = new_doc(0)
    add_texts(doc, ["3600mm", "4200mm", "5000mm"])

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.MM
    assert result.confidence == pytest.approx(0.5)
    assert result.requires_calibration is True


def test_heuristic_only_returns_low_confidence_and_requires_calibration() -> None:
    doc = new_doc(0)
    msp = doc.modelspace()
    msp.add_line((0, 0), (20000, 0))
    msp.add_line((0, 0), (0, 12000))

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.MM
    assert result.confidence == pytest.approx(0.3)
    assert result.requires_calibration is True


def test_no_signals_returns_unknown_requiring_calibration() -> None:
    doc = new_doc(0)

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.UNKNOWN
    assert result.requires_calibration is True


def test_header_contradicted_by_text_and_walls_is_flagged() -> None:
    doc = new_doc(6)  # header claims metres
    add_texts(doc, ["3600", "4200", "5000"])  # millimetre-sized numbers
    msp = doc.modelspace()
    for y in (0, 3000):  # 200-unit wall gaps: only plausible in mm
        msp.add_line((0, y), (4000, y))
        msp.add_line((0, y + 200), (4000, y + 200))

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.MM
    assert result.confidence < 0.7
    assert result.requires_calibration is True
    assert any("conflict" in s for s in result.signals)


def test_wall_thickness_heuristic_identifies_feet() -> None:
    doc = new_doc(0)
    msp = doc.modelspace()
    for y in (0.0, 20.0):  # 0.75 ft = 229 mm wall thickness
        msp.add_line((0, y), (30, y))
        msp.add_line((0, y + 0.75), (30, y + 0.75))

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.FEET
    assert any("wall thickness" in s for s in result.signals)


def test_dimension_entity_measurement_is_used() -> None:
    doc = new_doc(0)
    msp = doc.modelspace()
    for index in range(3):
        msp.add_linear_dim(
            base=(0, 1000 + index), p1=(0, 0), p2=(3600 + 100 * index, 0)
        ).render()

    result = detect_units(build_sheet(doc))

    assert result.detected is DrawingUnits.MM
    assert any("dimension magnitudes" in s for s in result.signals)
