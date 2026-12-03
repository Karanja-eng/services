"""Tests for classifiers.sheet_classifier using synthetic drawings only."""

from __future__ import annotations

from typing import Any

import pytest
from pydantic import BaseModel, ValidationError

from cad_intelligence.classifiers.sheet_classifier import (
    SheetClassification,
    SheetType,
    build_view,
    classify_sheet,
)


# --------------------------------------------------------------------------- #
# Synthetic stand-ins shaped like ParsedDrawing (duck-typed by the classifier)
# --------------------------------------------------------------------------- #
class FakeEntity(BaseModel):
    entity_type: str
    layer: str = "0"
    text: str | None = None


class FakeDrawing(BaseModel):
    sheet_name: str = ""
    title_block: Any = None
    entities: list[FakeEntity] = []
    layers: list[str] = []


def ents(kind: str, layer: str, n: int) -> list[FakeEntity]:
    return [FakeEntity(entity_type=kind, layer=layer) for _ in range(n)]


def text(content: str, layer: str = "ANNO") -> FakeEntity:
    return FakeEntity(entity_type="TEXT", layer=layer, text=content)


def drawing(
    title: Any = None,
    entities: list[FakeEntity] | None = None,
    sheet_name: str = "",
) -> FakeDrawing:
    return FakeDrawing(sheet_name=sheet_name, title_block=title, entities=entities or [])


# --------------------------------------------------------------------------- #
# Title block
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    "title, expected",
    [
        ("GROUND FLOOR PLAN - ARCHITECTURAL", SheetType.ARCHITECTURAL),
        ("STRUCTURAL FOUNDATION LAYOUT", SheetType.STRUCTURAL),
        ("ELECTRICAL LIGHTING LAYOUT", SheetType.ELECTRICAL),
        ("PLUMBING AND SANITARY LAYOUT", SheetType.PLUMBING),
        ("HVAC VENTILATION PLAN", SheetType.MECHANICAL),
        ("FIRE FIGHTING SPRINKLER LAYOUT", SheetType.FIRE),
        ("ACCESS ROAD AND CULVERT DETAILS PLAN", SheetType.CIVIL),
        ("TOPOGRAPHIC SURVEY WITH CONTOURS", SheetType.SURVEY),
        ("TYPICAL DETAIL SHEET", SheetType.DETAIL),
    ],
)
def test_title_block_keywords_per_discipline(title: str, expected: SheetType) -> None:
    result = classify_sheet(drawing(title={"title": title}))
    assert result.sheet_type == expected
    assert result.confidence > 0.0


def test_title_block_accepts_plain_string() -> None:
    assert classify_sheet(drawing(title="Structural Notes")).sheet_type == SheetType.STRUCTURAL


def test_title_block_accepts_nested_object() -> None:
    nested = FakeDrawing(sheet_name="x", title_block={"a": ["ELECTRICAL", {"b": "LIGHTING"}]})
    assert classify_sheet(nested).sheet_type == SheetType.ELECTRICAL


def test_title_block_layer_text_counts_as_title_block() -> None:
    d = drawing(entities=[text("MECHANICAL HVAC LAYOUT", layer="TITLE_BLOCK")])
    result = classify_sheet(d)
    assert result.sheet_type == SheetType.MECHANICAL
    assert any(line.startswith("title block") for line in result.evidence)


def test_mtext_formatting_codes_are_stripped() -> None:
    d = drawing(entities=[FakeEntity(
        entity_type="MTEXT", layer="TITLE",
        text=r"{\fArial|b1;STRUCTURAL}\PFOUNDATION PLAN",
    )])
    assert classify_sheet(d).sheet_type == SheetType.STRUCTURAL


def test_sheet_name_with_underscores_is_used() -> None:
    result = classify_sheet(drawing(sheet_name="E-201_Lighting_Layout.dxf", title=""))
    assert result.sheet_type == SheetType.ELECTRICAL


def test_plural_keywords_match() -> None:
    assert classify_sheet(drawing(title="Roof beams and slabs")).sheet_type == SheetType.STRUCTURAL


def test_word_boundaries_prevent_partial_matches() -> None:
    # "fireplace" must not trigger fire protection; "broadband" must not hit "road".
    result = classify_sheet(drawing(title="Fireplace broadband notes"))
    assert result.sheet_type == SheetType.UNKNOWN


# --------------------------------------------------------------------------- #
# Layers
# --------------------------------------------------------------------------- #
def test_layer_frequency_classifies_architectural() -> None:
    d = drawing(entities=[
        *ents("LINE", "WALL", 120), *ents("LINE", "DOOR", 30),
        *ents("LINE", "ROOM", 20), *ents("LINE", "WINDOW", 25),
    ])
    result = classify_sheet(d)
    assert result.sheet_type == SheetType.ARCHITECTURAL
    assert any(line.startswith("layers:") for line in result.evidence)


def test_layer_frequency_classifies_structural() -> None:
    d = drawing(entities=[*ents("LINE", "BEAM", 80), *ents("LINE", "COLUMN", 40), *ents("LINE", "SLAB", 40)])
    assert classify_sheet(d).sheet_type == SheetType.STRUCTURAL


def test_aia_prefix_layers() -> None:
    d = drawing(entities=[*ents("LINE", "E-LITE", 60), *ents("LINE", "E-POWR", 60)])
    assert classify_sheet(d).sheet_type == SheetType.ELECTRICAL


def test_layer_share_is_entity_weighted() -> None:
    d = drawing(entities=[*ents("LINE", "A-WALL", 5), *ents("LINE", "S-BEAM", 200)])
    assert classify_sheet(d).sheet_type == SheetType.STRUCTURAL


def test_generic_layers_do_not_dilute_or_classify() -> None:
    d = drawing(entities=[*ents("LINE", "0", 500), *ents("LINE", "DEFPOINTS", 100), *ents("LINE", "A-WALL", 10)])
    assert classify_sheet(d).sheet_type == SheetType.ARCHITECTURAL


# --------------------------------------------------------------------------- #
# Entity ratios
# --------------------------------------------------------------------------- #
def test_hatch_heavy_alone_is_never_enough() -> None:
    d = drawing(entities=[*ents("HATCH", "X1", 50), *ents("LINE", "X2", 50)])
    result = classify_sheet(d)
    assert result.sheet_type == SheetType.UNKNOWN
    assert result.confidence == 0.0


def test_hatch_ratio_adds_supporting_evidence() -> None:
    d = drawing(
        title="Floor plan",
        entities=[*ents("HATCH", "X1", 40), *ents("LINE", "X2", 60)],
    )
    result = classify_sheet(d)
    assert result.sheet_type == SheetType.ARCHITECTURAL
    assert any("hatch" in line for line in result.evidence)


def test_ratios_ignored_for_tiny_sheets() -> None:
    d = drawing(entities=ents("HATCH", "X1", 5))
    assert classify_sheet(d).sheet_type == SheetType.UNKNOWN


# --------------------------------------------------------------------------- #
# Fallback, confidence, model contract
# --------------------------------------------------------------------------- #
def test_empty_drawing_is_unknown_with_zero_confidence() -> None:
    result = classify_sheet(FakeDrawing())
    assert result.sheet_type == SheetType.UNKNOWN
    assert result.confidence == 0.0
    assert result.evidence


def test_combined_evidence_beats_title_only() -> None:
    title_only = classify_sheet(drawing(title="Structural"))
    combined = classify_sheet(drawing(
        title="Structural foundation beams",
        entities=[*ents("LINE", "S-BEAM", 80), *ents("LINE", "S-COLS", 40)],
    ))
    assert combined.confidence > title_only.confidence


def test_conflicting_evidence_lowers_confidence_and_is_reported() -> None:
    clean = classify_sheet(drawing(title="Structural foundation"))
    mixed = classify_sheet(drawing(title="Structural foundation and electrical lighting"))
    assert mixed.confidence < clean.confidence
    assert any(line.startswith("competing:") for line in mixed.evidence)


def test_detail_wins_exact_tie_with_discipline() -> None:
    result = classify_sheet(drawing(title="Structural details"))
    assert result.sheet_type == SheetType.DETAIL


def test_confidence_is_bounded_and_validated() -> None:
    strong = classify_sheet(drawing(
        title="Structural foundation footing beams slab reinforcement",
        entities=ents("LINE", "S-BEAM", 300),
    ))
    assert 0.0 < strong.confidence <= 1.0
    with pytest.raises(ValidationError):
        SheetClassification(sheet_type=SheetType.UNKNOWN, confidence=1.5, evidence=[])


def test_sheet_type_enum_values() -> None:
    names = {t.value for t in SheetType}
    assert names == {
        "ARCHITECTURAL", "STRUCTURAL", "ELECTRICAL", "PLUMBING", "MECHANICAL",
        "FIRE", "CIVIL", "SURVEY", "DETAIL", "UNKNOWN",
    }


def test_build_view_counts_types_and_layers() -> None:
    view = build_view(drawing(entities=[*ents("LINE", "A", 3), *ents("HATCH", "B", 2), text("hi")]))
    assert view.entity_type_counts == {"LINE": 3, "HATCH": 2, "TEXT": 1}
    assert view.layer_weights["A"] == 3
    assert view.texts == ("hi",)
