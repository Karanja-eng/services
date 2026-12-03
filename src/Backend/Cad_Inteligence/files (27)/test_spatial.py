"""Tests for drawing_intelligence.spatial (geometric interpretation)."""

from __future__ import annotations

import sys
from pathlib import Path
from uuid import UUID

import ezdxf
import pytest

_BACKEND_ROOT = Path(__file__).resolve().parents[2] / "src" / "Backend"
if str(_BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(_BACKEND_ROOT))

from drawing_intelligence.contracts import DrawingUnits, RawSheet, SpatialInterpretation  # noqa: E402
from drawing_intelligence.ingestion import sheets_from_ezdxf_document  # noqa: E402
from drawing_intelligence.spatial import interpret_sheet  # noqa: E402


def new_mm_doc() -> ezdxf.document.Drawing:
    doc = ezdxf.new("R2018")
    doc.header["$INSUNITS"] = 4  # millimetres
    return doc


def interpret(doc: ezdxf.document.Drawing, **kwargs) -> tuple[RawSheet, SpatialInterpretation]:
    sheet = sheets_from_ezdxf_document(doc)[0]
    return sheet, interpret_sheet(sheet, **kwargs)


# ------------------------------- wall pairs ------------------------------- #


def test_wall_pairs_found_from_known_geometry() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_line((0, 0), (5000, 0))          # horizontal wall, 200 mm thick
    msp.add_line((0, 200), (5000, 200))
    msp.add_line((6000, 0), (6000, 4000))    # vertical wall, 250 mm thick
    msp.add_line((6250, 0), (6250, 4000))

    sheet, result = interpret(doc)

    assert len(result.wall_pairs) == 2
    by_thickness = sorted(result.wall_pairs, key=lambda w: w.thickness_m)
    horizontal, vertical = by_thickness
    assert horizontal.thickness_m == pytest.approx(0.200, abs=1e-6)
    assert vertical.thickness_m == pytest.approx(0.250, abs=1e-6)
    assert horizontal.length_m == pytest.approx(5.0)
    assert horizontal.midline == [[0.0, pytest.approx(0.1)], [5.0, pytest.approx(0.1)]]
    assert vertical.midline[0][0] == pytest.approx(6.125)
    # both source lines of each pair are recorded and consumed
    assert len(horizontal.entity_ids) == 2
    assert not set(horizontal.entity_ids) & set(result.unmatched_entities)


def test_wall_pairs_reject_non_parallel_lines() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_line((0, 0), (5000, 0))
    msp.add_line((0, 200), (5000, 200 + 5000 * 0.1763))  # 10 degrees off

    _, result = interpret(doc)

    assert result.wall_pairs == []


def test_wall_pairs_reject_lines_that_barely_overlap_or_are_too_far_apart() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_line((0, 0), (5000, 0))
    msp.add_line((4000, 200), (9000, 200))   # only 20 % overlap
    msp.add_line((0, 3000), (5000, 3000))
    msp.add_line((0, 3800), (5000, 3800))    # 800 mm apart: not a wall

    _, result = interpret(doc)

    assert result.wall_pairs == []


def test_unit_normalisation_makes_detection_unit_independent() -> None:
    doc = ezdxf.new("R2018")
    doc.header["$INSUNITS"] = 6  # metres
    msp = doc.modelspace()
    msp.add_line((0, 0), (5, 0))
    msp.add_line((0, 0.2), (5, 0.2))

    _, result = interpret(doc)

    assert len(result.wall_pairs) == 1
    assert result.wall_pairs[0].thickness_m == pytest.approx(0.2)


# -------------------------------- columns --------------------------------- #


def test_columns_found_in_size_range_and_others_rejected() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_lwpolyline([(0, 0), (400, 0), (400, 400), (0, 400)], close=True)          # 400 x 400 ok
    msp.add_lwpolyline([(1000, 0), (1300, 0), (1300, 500), (1000, 500)], close=True)  # 300 x 500 ok
    msp.add_lwpolyline([(3000, 0), (3100, 0), (3100, 100), (3000, 100)], close=True)  # 100 mm: too small
    msp.add_lwpolyline([(5000, 0), (7000, 0), (7000, 2000), (5000, 2000)], close=True)  # 2 m: too big
    msp.add_lwpolyline([(8000, 0), (8200, 0), (8200, 1000), (8000, 1000)], close=True)  # aspect 5

    sheet, result = interpret(doc)

    assert len(result.column_footprints) == 2
    first = min(result.column_footprints, key=lambda c: c.centroid[0])
    assert first.centroid == [pytest.approx(0.2), pytest.approx(0.2)]
    assert first.bbox == [pytest.approx(v) for v in (0.0, 0.0, 0.4, 0.4)]
    assert first.width_m == pytest.approx(0.4)
    assert first.depth_m == pytest.approx(0.4)
    assert first.source == "polyline"
    # accepted columns are never reused as wall faces
    column_ids = {i for c in result.column_footprints for i in c.entity_ids}
    assert not column_ids & {i for w in result.wall_pairs for i in w.entity_ids}


def test_column_found_from_four_separate_lines() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_line((0, 0), (300, 0))
    msp.add_line((300, 0), (300, 450))
    msp.add_line((300, 450), (0, 450))
    msp.add_line((0, 450), (0, 0))

    _, result = interpret(doc)

    assert len(result.column_footprints) == 1
    column = result.column_footprints[0]
    assert column.source == "line_group"
    assert len(column.entity_ids) == 4
    assert column.centroid == [pytest.approx(0.15), pytest.approx(0.225)]
    assert result.wall_pairs == []


# ------------------------------- grid lines ------------------------------- #


def test_grid_lines_identify_long_orthogonal_lines_and_labels() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    for x in (0, 6000, 12000, 18000):               # vertical grids
        msp.add_line((x, -1000), (x, 13000))
    for y in (0, 6000, 12000):                      # horizontal grids
        msp.add_line((-1000, y), (19000, y))
    msp.add_line((3000, 3000), (3500, 3000))        # short stub: not a grid
    msp.add_line((0, 0), (10000, 10000))            # diagonal: not a grid
    for index, x in enumerate((0, 6000, 12000, 18000)):
        msp.add_text(str(index + 1), height=300, dxfattribs={"insert": (x, 13500)})
    for label, y in zip("ABC", (0, 6000, 12000)):
        msp.add_text(label, height=300, dxfattribs={"insert": (-1800, y)})

    _, result = interpret(doc)

    verticals = [g for g in result.grid_lines if g.orientation == "vertical"]
    horizontals = [g for g in result.grid_lines if g.orientation == "horizontal"]
    assert [round(g.position_m, 6) for g in verticals] == [0.0, 6.0, 12.0, 18.0]
    assert [round(g.position_m, 6) for g in horizontals] == [0.0, 6.0, 12.0]
    assert [g.label for g in verticals] == ["1", "2", "3", "4"]
    assert [g.label for g in horizontals] == ["A", "B", "C"]
    assert verticals[0].start_m == pytest.approx(-1.0)
    assert verticals[0].end_m == pytest.approx(13.0)


def test_dashed_grid_line_pieces_merge_into_one_grid() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    for start in range(0, 20000, 2000):             # dashes with 100 mm gaps
        msp.add_line((start, 0), (start + 1900, 0))
    msp.add_line((0, -5000), (0, 5000))

    _, result = interpret(doc)

    horizontals = [g for g in result.grid_lines if g.orientation == "horizontal"]
    assert len(horizontals) == 1
    assert horizontals[0].start_m == pytest.approx(0.0)
    assert horizontals[0].end_m == pytest.approx(19.9)


# ------------------------------ rooms & slabs ------------------------------ #


def test_room_boundary_area_is_correct_for_known_polygon() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_lwpolyline([(0, 0), (5000, 0), (5000, 4000), (0, 4000)], close=True)  # 20 m2
    msp.add_text("LIVING", height=200, dxfattribs={"insert": (1500, 1800)})

    _, result = interpret(doc)

    assert len(result.room_boundaries) == 1
    room = result.room_boundaries[0]
    assert room.area_m2 == pytest.approx(20.0, abs=1e-6)
    assert room.label == "LIVING"
    assert room.suspicious is False
    assert room.source == "closed_polyline"


def test_irregular_room_area_matches_shoelace() -> None:
    doc = new_mm_doc()
    # L-shape: 6 x 4 m minus 3 x 2 m notch = 18 m2
    doc.modelspace().add_lwpolyline(
        [(0, 0), (6000, 0), (6000, 2000), (3000, 2000), (3000, 4000), (0, 4000)], close=True
    )

    _, result = interpret(doc)

    assert result.room_boundaries[0].area_m2 == pytest.approx(18.0, abs=1e-6)


def test_tiny_and_huge_rooms_are_flagged_suspicious() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    # 0.63 m2, drawn open with a 50 mm gap that must be closed
    msp.add_lwpolyline([(2000, 0), (2900, 0), (2900, 700), (2000, 700), (2000, 50)], close=False)
    # 5,050 m2 (101 m x 50 m)
    msp.add_lwpolyline([(0, 100000), (101000, 100000), (101000, 150000), (0, 150000)], close=True)
    # 20 m2: perfectly ordinary
    msp.add_lwpolyline([(0, 0), (5000, 0), (5000, 4000), (0, 4000)], close=True)

    _, result = interpret(doc)

    by_area = sorted(result.room_boundaries, key=lambda r: r.area_m2)
    assert [r.suspicious for r in by_area] == [True, False, True]
    assert by_area[0].area_m2 == pytest.approx(0.63)
    assert by_area[0].source == "gap_closed_polyline"
    assert by_area[2].area_m2 == pytest.approx(5050.0)
    assert sum("suspicious room" in w for w in result.warnings) == 2


def test_rooms_from_wall_pairs_and_slab_from_outer_boundary() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()

    def wall(p0, p1, thickness=200):
        (x0, y0), (x1, y1) = p0, p1
        if y0 == y1:   # horizontal wall: faces at y0 +/- t/2
            msp.add_line((x0, y0 - thickness / 2), (x1, y1 - thickness / 2))
            msp.add_line((x0, y0 + thickness / 2), (x1, y1 + thickness / 2))
        else:
            msp.add_line((x0 - thickness / 2, y0), (x1 - thickness / 2, y1))
            msp.add_line((x0 + thickness / 2, y0), (x1 + thickness / 2, y1))

    # 6 x 4 m room, wall centrelines
    wall((0, 0), (6000, 0))
    wall((0, 4000), (6000, 4000))
    wall((0, 0), (0, 4000))
    wall((6000, 0), (6000, 4000))
    msp.add_text("OFFICE", height=200, dxfattribs={"insert": (2500, 1800)})

    _, result = interpret(doc, level="Ground Floor")

    assert len(result.wall_pairs) == 4
    wall_rooms = [r for r in result.room_boundaries if r.source == "wall_pairs"]
    assert len(wall_rooms) == 1
    assert wall_rooms[0].area_m2 == pytest.approx(5.8 * 3.8, rel=0.02)  # clear internal size
    assert wall_rooms[0].label == "OFFICE"

    assert len(result.slab_boundaries) == 1
    slab = result.slab_boundaries[0]
    assert slab.level == "Ground Floor"
    assert slab.area_m2 == pytest.approx(6.2 * 4.2, rel=0.02)  # outer face to outer face


def test_slab_without_level_uses_largest_boundary_and_warns() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_lwpolyline([(0, 0), (10000, 0), (10000, 8000), (0, 8000)], close=True)
    msp.add_lwpolyline([(1000, 1000), (4000, 1000), (4000, 4000), (1000, 4000)], close=True)

    sheet, result = interpret(doc)

    assert len(result.slab_boundaries) == 1
    assert result.slab_boundaries[0].area_m2 == pytest.approx(80.0)
    assert result.slab_boundaries[0].level == sheet.sheet_name
    assert any("no level context" in w for w in result.warnings)


# ------------------------------ housekeeping ------------------------------- #


def test_unmatched_entities_are_returned_and_ids_valid() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_line((0, 0), (5000, 0))
    msp.add_line((0, 200), (5000, 200))
    msp.add_circle((9000, 9000), 150)
    msp.add_arc((9000, 9000), 500, 0, 90)

    sheet, result = interpret(doc)

    unmatched = set(result.unmatched_entities)
    circle = next(e for e in sheet.entities if e.entity_type == "CIRCLE")
    arc = next(e for e in sheet.entities if e.entity_type == "ARC")
    assert {circle.id, arc.id} <= unmatched
    assert all(isinstance(i, UUID) for i in unmatched)
    assert unmatched <= {e.id for e in sheet.entities}


def test_undeclared_units_are_detected_with_warning() -> None:
    doc = ezdxf.new("R2018")
    doc.header["$INSUNITS"] = 0
    msp = doc.modelspace()
    msp.add_line((0, 0), (5000, 0))
    msp.add_line((0, 200), (5000, 200))
    msp.add_line((0, 3000), (5000, 3000))
    msp.add_line((0, 3200), (5000, 3200))

    _, result = interpret(doc)

    assert len(result.wall_pairs) == 2
    assert result.wall_pairs[0].thickness_m == pytest.approx(0.2)
    assert any("units not declared" in w for w in result.warnings)


def test_explicit_units_override_sheet_units() -> None:
    doc = new_mm_doc()
    msp = doc.modelspace()
    msp.add_line((0, 0), (5, 0))
    msp.add_line((0, 0.2), (5, 0.2))

    _, result = interpret(doc, units=DrawingUnits.M)

    assert len(result.wall_pairs) == 1
    assert result.wall_pairs[0].thickness_m == pytest.approx(0.2)


def test_empty_sheet_returns_empty_interpretation() -> None:
    _, result = interpret(new_mm_doc())

    assert result.wall_pairs == result.column_footprints == result.grid_lines == []
    assert result.room_boundaries == result.slab_boundaries == []
    assert result.unmatched_entities == []
    assert any("no closed boundary" in w for w in result.warnings)
