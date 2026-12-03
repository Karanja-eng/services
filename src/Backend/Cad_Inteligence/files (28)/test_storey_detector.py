"""Tests for classifiers.storey_detector using synthetic drawings only."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import BaseModel

from cad_intelligence.classifiers.storey_detector import (
    Storey,
    StoreyStack,
    detect_storeys,
)


class FakeEntity(BaseModel):
    entity_type: str = "TEXT"
    layer: str = "ANNO"
    text: str | None = None


class FakeDrawing(BaseModel):
    sheet_name: str = ""
    title_block: Any = None
    entities: list[FakeEntity] = []


def sheet(
    title: str | None = None,
    markers: list[str] | None = None,
    grid: list[str] | None = None,
    sheet_name: str = "",
) -> FakeDrawing:
    entities = [FakeEntity(text=m) for m in (markers or [])]
    entities += [FakeEntity(layer="S-GRID", text=g) for g in (grid or [])]
    return FakeDrawing(sheet_name=sheet_name, title_block={"title": title} if title else None, entities=entities)


def by_label(stack: StoreyStack) -> dict[str, Storey]:
    return {s.label: s for s in stack.storeys}


# --------------------------------------------------------------------------- #
# Single sheet / empty
# --------------------------------------------------------------------------- #
def test_single_sheet_defaults_to_ground_at_zero() -> None:
    stack = detect_storeys([sheet()])
    assert [(s.label, s.elevation_m, s.source_sheet_index) for s in stack.storeys] == [("G", 0.0, 0)]
    assert stack.detection_method == "single_sheet_default"


def test_empty_input_yields_no_storeys() -> None:
    stack = detect_storeys([])
    assert stack.storeys == []
    assert stack.detection_method == "undetected"


def test_single_sheet_with_explicit_title_is_not_forced_to_ground() -> None:
    stack = detect_storeys([sheet(title="FIRST FLOOR PLAN")])
    assert [s.label for s in stack.storeys] == ["01"]
    assert stack.detection_method == "title_block"


def test_multi_sheet_without_any_signal_is_undetected() -> None:
    stack = detect_storeys([sheet(), sheet()])
    assert stack.storeys == []
    assert stack.detection_method == "undetected"


# --------------------------------------------------------------------------- #
# Title block
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "title, label",
    [
        ("GROUND FLOOR PLAN", "G"),
        ("First Floor Plan", "01"),
        ("SECOND FLOOR LAYOUT", "02"),
        ("LEVEL 01 FLOOR PLAN", "01"),
        ("Level 3 Plan", "03"),
        ("3rd Floor Plan", "03"),
        ("BASEMENT PLAN", "B1"),
        ("BASEMENT 2 PLAN", "B2"),
        ("SECOND BASEMENT", "B2"),
        ("ROOF PLAN", "R"),
        ("LOWER GROUND FLOOR", "LG"),
        ("LEVEL 0 PLAN", "G"),
    ],
)
def test_title_block_keywords(title: str, label: str) -> None:
    stack = detect_storeys([sheet(title=title), sheet(title="GROUND FLOOR PLAN" if label != "G" else "FIRST FLOOR PLAN")])
    assert label in by_label(stack)


def test_title_from_sheet_name_with_underscores() -> None:
    stack = detect_storeys([sheet(sheet_name="A-101_Ground_Floor_Plan.dxf")])
    assert [s.label for s in stack.storeys] == ["G"]


def test_combined_title_uses_leftmost_storey() -> None:
    stack = detect_storeys([sheet(title="GROUND FLOOR AND FIRST FLOOR PLAN")])
    assert [s.label for s in stack.storeys] == ["G"]


def test_plain_floor_plan_is_not_a_storey() -> None:
    stack = detect_storeys([sheet(title="FLOOR PLAN - DOOR SCHEDULE"), sheet()])
    assert stack.storeys == []


def test_stack_is_sorted_bottom_to_top() -> None:
    sheets = [
        sheet(title="ROOF PLAN"),
        sheet(title="SECOND FLOOR PLAN"),
        sheet(title="BASEMENT PLAN"),
        sheet(title="GROUND FLOOR PLAN"),
        sheet(title="FIRST FLOOR PLAN"),
    ]
    stack = detect_storeys(sheets)
    assert [s.label for s in stack.storeys] == ["B1", "G", "01", "02", "R"]


def test_storey_ids_and_sources() -> None:
    stack = detect_storeys([sheet(title="BASEMENT PLAN"), sheet(title="GROUND FLOOR PLAN")])
    mapping = by_label(stack)
    assert mapping["B1"].id == "storey_b1"
    assert mapping["G"].id == "storey_g"
    assert mapping["B1"].source_sheet_index == 0
    assert mapping["G"].source_sheet_index == 1


def test_same_storey_from_several_disciplines_is_deduplicated() -> None:
    sheets = [
        sheet(title="ARCHITECTURAL GROUND FLOOR PLAN"),
        sheet(title="STRUCTURAL GROUND FLOOR LAYOUT"),
        sheet(title="FIRST FLOOR PLAN"),
    ]
    stack = detect_storeys(sheets)
    assert [s.label for s in stack.storeys] == ["G", "01"]
    assert by_label(stack)["G"].source_sheet_index == 0


# --------------------------------------------------------------------------- #
# Elevation markers
# --------------------------------------------------------------------------- #
def test_elevations_attach_to_titled_storeys() -> None:
    stack = detect_storeys([
        sheet(title="GROUND FLOOR PLAN", markers=["FFL ±0.000", "±0.000"]),
        sheet(title="FIRST FLOOR PLAN", markers=["FFL +3.150"]),
    ])
    mapping = by_label(stack)
    assert mapping["G"].elevation_m == pytest.approx(0.0)
    assert mapping["01"].elevation_m == pytest.approx(3.15)
    assert stack.detection_method == "title_block+elevation_markers"


def test_titled_storey_without_markers_has_no_elevation() -> None:
    stack = detect_storeys([sheet(title="GROUND FLOOR PLAN"), sheet(title="FIRST FLOOR PLAN")])
    assert all(s.elevation_m is None for s in stack.storeys)


def test_elevation_only_sheets_get_derived_labels() -> None:
    stack = detect_storeys([
        sheet(markers=["+3.000"]),
        sheet(markers=["±0.000"]),
        sheet(markers=["-3.150"]),
        sheet(markers=["+6.000"]),
    ])
    mapping = by_label(stack)
    assert mapping["B1"].elevation_m == pytest.approx(-3.15)
    assert mapping["G"].elevation_m == pytest.approx(0.0)
    assert mapping["01"].elevation_m == pytest.approx(3.0)
    assert mapping["02"].elevation_m == pytest.approx(6.0)
    assert [s.label for s in stack.storeys] == ["B1", "G", "01", "02"]
    assert stack.detection_method == "elevation_markers"


def test_unicode_minus_and_plus_minus_forms() -> None:
    stack = detect_storeys([sheet(markers=["\u22123.000"]), sheet(markers=["+/-0.000"])])
    mapping = by_label(stack)
    assert mapping["B1"].elevation_m == pytest.approx(-3.0)
    assert mapping["G"].elevation_m == pytest.approx(0.0)


def test_section_sheet_with_many_levels_gives_no_elevation() -> None:
    section = sheet(markers=["±0.000", "+3.000", "+6.000"])
    stack = detect_storeys([section, sheet(title="GROUND FLOOR PLAN")])
    assert by_label(stack)["G"].elevation_m is None


def test_site_levels_and_tolerances_are_not_storey_elevations() -> None:
    # RL 1650.250 (4 digits) and "±0.005" tolerance must not be read as levels.
    stack = detect_storeys([sheet(markers=["+1650.250", "±0.005"]), sheet()])
    assert stack.storeys == []


def test_duplicate_elevation_across_sheets_is_one_storey() -> None:
    stack = detect_storeys([sheet(markers=["+3.000"]), sheet(markers=["+3.000"])])
    assert len(stack.storeys) == 1


# --------------------------------------------------------------------------- #
# Grid cross-reference
# --------------------------------------------------------------------------- #
GRID = ["A", "B", "C", "1", "2", "3"]


def test_grid_signature_stacks_unlabeled_sheets_in_order() -> None:
    stack = detect_storeys([sheet(grid=GRID), sheet(grid=GRID), sheet(grid=GRID)])
    assert [s.label for s in stack.storeys] == ["G", "01", "02"]
    assert [s.source_sheet_index for s in stack.storeys] == [0, 1, 2]
    assert all(s.elevation_m is None for s in stack.storeys)
    assert stack.detection_method == "grid_cross_reference"


def test_grid_not_used_when_a_resolved_sheet_shares_the_grid() -> None:
    stack = detect_storeys([
        sheet(title="GROUND FLOOR PLAN", grid=GRID),
        sheet(grid=GRID),  # most likely another discipline's drawing
        sheet(grid=GRID),
    ])
    assert [s.label for s in stack.storeys] == ["G"]
    assert stack.detection_method == "title_block"


def test_different_grids_are_not_stacked() -> None:
    stack = detect_storeys([sheet(grid=GRID), sheet(grid=["X", "Y", "Z", "7", "8", "9"])])
    assert stack.storeys == []


def test_too_few_grid_labels_are_ignored() -> None:
    stack = detect_storeys([sheet(grid=["A", "B"]), sheet(grid=["A", "B"])])
    assert stack.storeys == []


def test_grid_labels_must_be_on_grid_layers() -> None:
    noisy = FakeDrawing(entities=[FakeEntity(layer="ANNO", text=t) for t in GRID])
    stack = detect_storeys([noisy, noisy])
    assert stack.storeys == []


def test_mixed_methods_are_reported_in_order() -> None:
    stack = detect_storeys([
        sheet(title="GROUND FLOOR PLAN"),
        sheet(markers=["+6.000"]),
        sheet(grid=["P", "Q", "R", "8", "9", "10"]),
        sheet(grid=["P", "Q", "R", "8", "9", "10"]),
    ])
    assert stack.detection_method == "title_block+elevation_markers+grid_cross_reference"
    assert [s.label for s in stack.storeys] == ["G", "01", "02", "03"]


# --------------------------------------------------------------------------- #
# Model contract
# --------------------------------------------------------------------------- #
def test_output_models_are_pydantic_and_serialisable() -> None:
    stack = detect_storeys([sheet()])
    assert isinstance(stack, StoreyStack)
    assert isinstance(stack.storeys[0], Storey)
    dumped = stack.model_dump()
    assert dumped["detection_method"] == "single_sheet_default"
