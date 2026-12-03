"""Tests for mep.mep_classifier using synthetic CAD fixtures."""

from __future__ import annotations

import math
import sys
from pathlib import Path

import pytest
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from mep.mep_classifier import (  # noqa: E402
    CONF_EXACT,
    CONF_FALLBACK,
    CONF_KEYWORD,
    CADEntity,
    Discipline,
    ElectricalEntityType as E,
    FireEntityType as F,
    MechanicalEntityType as M,
    MEPClassifier,
    MEPModel,
    PlumbingEntityType as P,
    classify_mep,
    detect_discipline,
    parse_pipe_diameter,
)


# --------------------------------------------------------------------------- #
# Synthetic fixture builders
# --------------------------------------------------------------------------- #
def insert(layer, block, x=0.0, y=0.0):
    return CADEntity(kind="INSERT", layer=layer, block_name=block, position=(x, y))


def line(layer, p1, p2, width=None):
    return CADEntity(kind="LINE", layer=layer, vertices=[p1, p2], width=width)


def poly(layer, pts, closed=False, width=None):
    return CADEntity(kind="LWPOLYLINE", layer=layer, vertices=pts, closed=closed, width=width)


def circle(layer, x, y, r):
    return CADEntity(kind="CIRCLE", layer=layer, position=(x, y), radius=r)


def text(layer, s, x, y):
    return CADEntity(kind="TEXT", layer=layer, text=s, position=(x, y))


def rect(w, h, x0=0.0, y0=0.0):
    return [(x0, y0), (x0 + w, y0), (x0 + w, y0 + h), (x0, y0 + h)]


def ngon(n, r, cx=0.0, cy=0.0):
    return [
        (cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n))
        for i in range(n)
    ]


def only(model: MEPModel, discipline: str):
    entities = getattr(model, discipline).entities
    assert len(entities) == 1, entities
    return entities[0]


# --------------------------------------------------------------------------- #
# ELECTRICAL
# --------------------------------------------------------------------------- #
def test_electrical_db_block_on_exact_layer():
    ent = only(classify_mep([insert("E-POWER", "DB-1", 10, 20)]), "electrical")
    assert ent.entity_type == E.DISTRIBUTION_BOARD
    assert ent.confidence == CONF_EXACT
    assert (ent.position.x, ent.position.y) == (10, 20)
    assert ent.layer == "E-POWER"
    assert ent.properties["match_basis"] == "layer+block"


def test_electrical_mcb_block_unknown_layer_is_keyword_confidence():
    ent = only(classify_mep([insert("0", "MCB-16A")]), "electrical")
    assert ent.entity_type == E.ISOLATOR
    assert ent.confidence == CONF_KEYWORD
    assert ent.properties["match_basis"] == "block"


def test_electrical_led_block_on_light_layer():
    ent = only(classify_mep([insert("E-LIGHT", "LED-PANEL-600")]), "electrical")
    assert ent.entity_type == E.LIGHT_FITTING
    assert ent.confidence == CONF_EXACT


@pytest.mark.parametrize(
    ("block", "expected"),
    [
        ("SOCKET-13A", E.SOCKET_OUTLET),
        ("SW-2G", E.SWITCH),
        ("ISOLATOR-3P", E.ISOLATOR),
        ("MOTOR-5KW", E.MOTOR),
        ("EARTH-BAR", E.EARTHING_POINT),
        ("BUSBAR-800A", E.BUSBAR),
        ("TRAY-300", E.CABLE_TRAY),
        ("CONDUIT-20", E.CONDUIT),
        ("SMDB-L2", E.DISTRIBUTION_BOARD),
    ],
)
def test_electrical_block_name_patterns(block, expected):
    ent = only(classify_mep([insert("E-POWER", block)]), "electrical")
    assert ent.entity_type == expected
    assert ent.confidence == CONF_EXACT


def test_electrical_layer_only_exact_match_without_block_pattern():
    ent = only(classify_mep([insert("E-LIGHT", "CUSTOM-SYMBOL")]), "electrical")
    assert ent.entity_type == E.LIGHT_FITTING
    assert ent.confidence == CONF_EXACT
    assert ent.properties["circuit"] == "lighting"


def test_electrical_layer_keyword_match():
    ent = only(classify_mep([insert("E-LIGHTING-L1", "CUSTOM-SYMBOL")]), "electrical")
    assert ent.entity_type == E.LIGHT_FITTING
    assert ent.confidence == CONF_KEYWORD


def test_electrical_comm_layer_tagged():
    ent = only(classify_mep([insert("E-COMM", "XYZ")]), "electrical")
    assert ent.entity_type == E.SOCKET_OUTLET
    assert ent.properties["service"] == "comms"


def test_electrical_wide_polyline_inferred_as_cable_tray():
    ent = only(
        classify_mep([poly("E-POWER", [(0, 0), (4000, 0)], width=300)]), "electrical"
    )
    assert ent.entity_type == E.CABLE_TRAY
    assert ent.confidence == CONF_KEYWORD
    assert ent.properties["tray_width_mm"] == 300
    assert ent.properties["match_basis"] == "width_inference"


def test_electrical_thin_line_is_conduit():
    ent = only(classify_mep([line("E-POWER", (0, 0), (1000, 0), width=20)]), "electrical")
    assert ent.entity_type == E.CONDUIT
    assert ent.confidence == CONF_EXACT


def test_electrical_tray_layer_exact_line():
    ent = only(classify_mep([line("E-TRAY", (0, 0), (5000, 0))]), "electrical")
    assert ent.entity_type == E.CABLE_TRAY
    assert ent.confidence == CONF_EXACT


def test_electrical_conduit_layer_not_overridden_by_width():
    ent = only(classify_mep([line("E-COND", (0, 0), (5000, 0), width=300)]), "electrical")
    assert ent.entity_type == E.CONDUIT


def test_electrical_fallback_confidence():
    ent = only(classify_mep([insert("E-MISC", "ZZZ-1")]), "electrical")
    assert ent.confidence == CONF_FALLBACK
    assert ent.properties["match_basis"] == "fallback"


# --------------------------------------------------------------------------- #
# PLUMBING
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("layer", "expected"),
    [
        ("P-CW", P.PIPE_COLD),
        ("P-HW", P.PIPE_HOT),
        ("P-SW", P.PIPE_SOIL),
        ("P-WW", P.PIPE_WASTE),
        ("P-VENT", P.PIPE_VENT),
    ],
)
def test_plumbing_pipe_layers(layer, expected):
    ent = only(classify_mep([line(layer, (0, 0), (3000, 0))]), "plumbing")
    assert ent.entity_type == expected
    assert ent.confidence == CONF_EXACT
    assert ent.properties["length"] == pytest.approx(3000)


def test_plumbing_pipe_keyword_layer():
    ent = only(classify_mep([line("P-HW-SUPPLY", (0, 0), (3000, 0))]), "plumbing")
    assert ent.entity_type == P.PIPE_HOT
    assert ent.confidence == CONF_KEYWORD


@pytest.mark.parametrize(
    ("block", "expected"),
    [
        ("WC-1", P.WC),
        ("WHB-600", P.BASIN),
        ("SHWR-900", P.SHOWER),
        ("BATH-1700", P.BATH),
        ("URINAL-1", P.URINAL),
        ("MH-3", P.MANHOLE),
        ("GULLEY-100", P.GULLEY),
        ("GV-50", P.VALVE),
    ],
)
def test_plumbing_fixture_blocks(block, expected):
    ent = only(classify_mep([insert("P-FIXT", block)]), "plumbing")
    assert ent.entity_type == expected
    assert ent.confidence == CONF_EXACT


@pytest.mark.parametrize(
    ("txt", "expected"),
    [
        ("Ø50", 50.0),
        ("DN100", 100.0),
        ("25mm", 25.0),
        ("%%c32 CW", 32.0),
        ("{\\fArial;DN 80}", 80.0),
        ("40 DIA", 40.0),
        ("ROOM 12", None),
    ],
)
def test_parse_pipe_diameter(txt, expected):
    assert parse_pipe_diameter(txt) == expected


def test_plumbing_diameter_from_nearby_annotation():
    model = classify_mep(
        [
            line("P-CW", (0, 0), (5000, 0)),
            text("P-ANNO", "Ø50", 2500, 100),
            text("P-ANNO", "Ø80", 2500, 4000),  # too far
        ]
    )
    pipe = only(model, "plumbing")
    assert pipe.properties["diameter_mm"] == 50.0
    assert pipe.properties["diameter_source"] == "annotation"
    assert model.annotation_count == 2


def test_plumbing_nearest_annotation_wins_per_pipe():
    model = classify_mep(
        [
            line("P-CW", (0, 0), (5000, 0)),
            line("P-HW", (0, 3000), (5000, 3000)),
            text("P-ANNO", "Ø50", 1000, 150),
            text("P-ANNO", "DN80", 1000, 3150),
        ]
    )
    cold = model.plumbing.by_type(P.PIPE_COLD)[0]
    hot = model.plumbing.by_type(P.PIPE_HOT)[0]
    assert cold.properties["diameter_mm"] == 50.0
    assert hot.properties["diameter_mm"] == 80.0


def test_plumbing_ignores_fire_layer_annotation():
    model = classify_mep([line("P-CW", (0, 0), (5000, 0)), text("F-ANNO", "DN65", 2500, 50)])
    assert "diameter_mm" not in only(model, "plumbing").properties


# --------------------------------------------------------------------------- #
# MECHANICAL
# --------------------------------------------------------------------------- #
def test_mechanical_rect_duct_from_closed_polyline():
    ent = only(classify_mep([poly("M-DUCT", rect(3000, 300), closed=True)]), "mechanical")
    assert ent.entity_type == M.DUCT_RECT
    assert ent.confidence == CONF_EXACT
    assert ent.properties["length_mm"] == pytest.approx(3000)
    assert ent.properties["width_mm"] == pytest.approx(300)
    assert ent.properties["size"] == "3000x300"


def test_mechanical_rotated_rect_duct_uses_side_lengths():
    c = 1 / math.sqrt(2)
    pts = [
        (0, 0),
        (3000 * c, 3000 * c),
        (3000 * c - 300 * c, 3000 * c + 300 * c),
        (-300 * c, 300 * c),
    ]
    ent = only(classify_mep([poly("M-DUCT", pts, closed=True)]), "mechanical")
    assert ent.entity_type == M.DUCT_RECT
    assert ent.properties["width_mm"] == pytest.approx(300, rel=1e-6)


def test_mechanical_round_duct_from_polygon():
    ent = only(classify_mep([poly("M-DUCT", ngon(12, 200), closed=True)]), "mechanical")
    assert ent.entity_type == M.DUCT_ROUND
    assert ent.properties["diameter_mm"] == pytest.approx(400, rel=0.05)


def test_mechanical_round_duct_from_circle():
    ent = only(classify_mep([circle("M-DUCT", 0, 0, 150)]), "mechanical")
    assert ent.entity_type == M.DUCT_ROUND
    assert ent.properties["diameter_mm"] == pytest.approx(300)


def test_mechanical_squarish_rect_has_reduced_confidence():
    ent = only(classify_mep([poly("M-DUCT", rect(600, 500), closed=True)]), "mechanical")
    assert ent.entity_type == M.DUCT_RECT
    assert ent.confidence == CONF_KEYWORD


def test_mechanical_open_duct_path_is_fallback_confidence():
    ent = only(classify_mep([line("M-DUCT", (0, 0), (4000, 0))]), "mechanical")
    assert ent.entity_type == M.DUCT_RECT
    assert ent.confidence == CONF_FALLBACK


@pytest.mark.parametrize(
    ("block", "expected"),
    [
        ("AHU-01", M.AHU),
        ("FCU-3", M.FCU),
        ("SG-1", M.GRILLE_SUPPLY),
        ("RG-1", M.GRILLE_RETURN),
        ("DIFF-600", M.DIFFUSER),
        ("PUMP-2", M.PUMP),
        ("CHILLER-1", M.CHILLER),
        ("CT-1", M.COOLING_TOWER),
    ],
)
def test_mechanical_equipment_blocks(block, expected):
    ent = only(classify_mep([insert("M-EQUIP", block)]), "mechanical")
    assert ent.entity_type == expected
    assert ent.confidence == CONF_EXACT


def test_mechanical_grille_layer_direction():
    model = classify_mep(
        [insert("M-GRILLE-SUPPLY", "XYZ"), insert("M-GRILLE-RETURN", "XYZ")]
    )
    assert model.mechanical.by_type(M.GRILLE_SUPPLY)
    assert model.mechanical.by_type(M.GRILLE_RETURN)


# --------------------------------------------------------------------------- #
# FIRE
# --------------------------------------------------------------------------- #
def test_fire_sprinkler_layer_without_known_block():
    ent = only(classify_mep([insert("F-SPKR", "SYM-17")]), "fire")
    assert ent.entity_type == F.SPRINKLER_HEAD
    assert ent.confidence == CONF_EXACT


def test_fire_sprinkler_circle_symbol():
    ent = only(classify_mep([circle("F-SPKR", 5, 5, 50)]), "fire")
    assert ent.entity_type == F.SPRINKLER_HEAD


@pytest.mark.parametrize(
    ("block", "expected"),
    [
        ("DET-HEAT-1", F.DETECTOR_HEAT),
        ("SD-1", F.DETECTOR_SMOKE),
        ("HD-2", F.DETECTOR_HEAT),
    ],
)
def test_fire_detector_blocks(block, expected):
    ent = only(classify_mep([insert("F-DETC", block)]), "fire")
    assert ent.entity_type == expected
    assert ent.confidence == CONF_EXACT


def test_fire_detector_layer_only_is_ambiguous_and_capped():
    ent = only(classify_mep([insert("F-DETC", "UNKNOWN")]), "fire")
    assert ent.entity_type == F.DETECTOR_SMOKE
    assert ent.confidence == CONF_KEYWORD


@pytest.mark.parametrize(
    ("block", "expected"),
    [
        ("MCP-1", F.CALL_POINT),
        ("BELL-1", F.ALARM_BELL),
        ("HYD-1", F.HYDRANT),
        ("HR-1", F.HOSE_REEL),
        ("EXT-CO2", F.EXTINGUISHER),
    ],
)
def test_fire_device_blocks_on_unknown_layer(block, expected):
    ent = only(classify_mep([insert("0", block)]), "fire")
    assert ent.entity_type == expected
    assert ent.confidence == CONF_KEYWORD


def test_fire_sprinkler_pipe_with_diameter():
    model = classify_mep([line("F-PIPE", (0, 0), (6000, 0)), text("F-PIPE", "DN65", 3000, 80)])
    pipe = only(model, "fire")
    assert pipe.entity_type == F.PIPE_SPRINKLER
    assert pipe.properties["diameter_mm"] == 65.0


# --------------------------------------------------------------------------- #
# Cross-discipline / model behaviour
# --------------------------------------------------------------------------- #
@pytest.mark.parametrize(
    ("layer", "expected"),
    [
        ("E-POWER", (Discipline.ELECTRICAL, CONF_EXACT)),
        ("P-CW", (Discipline.PLUMBING, CONF_EXACT)),
        ("M-DUCT", (Discipline.MECHANICAL, CONF_EXACT)),
        ("F-SPKR", (Discipline.FIRE, CONF_EXACT)),
        ("e-power", (Discipline.ELECTRICAL, CONF_EXACT)),
        ("XREF$0$E-POWER", (Discipline.ELECTRICAL, CONF_EXACT)),
        ("E-POWER-LV", (Discipline.ELECTRICAL, CONF_KEYWORD)),
        ("HVAC-DUCT", (Discipline.MECHANICAL, CONF_KEYWORD)),
        ("A-ELEC-POWER", (Discipline.ELECTRICAL, CONF_KEYWORD)),
        ("A-WALL", None),
        ("0", None),
    ],
)
def test_detect_discipline(layer, expected):
    assert detect_discipline(layer) == expected


def test_mixed_drawing_populates_all_four_disciplines():
    model = classify_mep(
        [
            insert("E-POWER", "DB-1"),
            insert("P-FIXT", "WC-1"),
            insert("M-EQUIP", "AHU-1"),
            insert("F-SPKR", "SPK-1"),
        ]
    )
    assert len(model.electrical.entities) == 1
    assert len(model.plumbing.entities) == 1
    assert len(model.mechanical.entities) == 1
    assert len(model.fire.entities) == 1
    assert len(model.all_entities()) == 4
    assert model.summary()["plumbing"] == {"WC": 1}


def test_unclassified_and_annotation_counts():
    model = classify_mep(
        [
            insert("A-WALL", "CHAIR"),
            line("A-WALL", (0, 0), (100, 0)),
            text("A-ANNO", "ROOM 101", 0, 0),
        ]
    )
    assert model.unclassified_count == 2
    assert model.annotation_count == 1
    assert not model.all_entities()


def test_discipline_hint_drives_fallback_classification():
    plumbing = classify_mep([line("0", (0, 0), (1000, 0))], discipline_hint=Discipline.PLUMBING)
    ent = only(plumbing, "plumbing")
    assert ent.entity_type == P.PIPE_COLD
    assert ent.confidence == CONF_FALLBACK

    fire = classify_mep([insert("0", "XYZ")], discipline_hint=Discipline.FIRE)
    assert only(fire, "fire").confidence == CONF_FALLBACK


def test_ids_are_unique_and_prefixed_per_discipline():
    model = classify_mep(
        [insert("E-POWER", "DB-1"), insert("E-POWER", "DB-2"), insert("P-FIXT", "WC-1")]
    )
    assert [e.id for e in model.electrical.entities] == ["E-0001", "E-0002"]
    assert [e.id for e in model.plumbing.entities] == ["P-0001"]


def test_accepts_plain_dict_input():
    model = MEPClassifier().classify(
        [{"kind": "INSERT", "layer": "F-SPKR", "block_name": "SPK-1", "position": [10, 20]}]
    )
    assert only(model, "fire").position.x == 10


def test_entity_fields_and_json_roundtrip():
    model = classify_mep([insert("E-POWER", "DB-1"), line("P-CW", (0, 0), (100, 0))])
    for ent in model.all_entities():
        assert ent.id and ent.layer and isinstance(ent.properties, dict)
        assert 0.0 <= ent.confidence <= 1.0
    assert MEPModel.model_validate_json(model.model_dump_json()) == model


@pytest.mark.parametrize(
    "kwargs",
    [
        {"kind": "INSERT", "layer": "E-POWER", "position": (0, 0)},
        {"kind": "LINE", "layer": "E-POWER", "vertices": [(0, 0)]},
        {"kind": "TEXT", "layer": "0", "position": (0, 0)},
        {"kind": "CIRCLE", "layer": "0", "position": (0, 0)},
    ],
)
def test_cad_entity_validation(kwargs):
    with pytest.raises(ValidationError):
        CADEntity(**kwargs)


def test_empty_input_gives_empty_model():
    model = classify_mep([])
    assert model == MEPModel()
