"""Tests for spatial.room_classifier (synthetic fixtures only)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from pydantic import ValidationError

try:
    from cad_intelligence.spatial.room_classifier import (
        Room,
        RoomClassifierConfig,
        RoomType,
        classify_label,
        classify_rooms,
        clean_text,
        shoelace_area,
    )
except ImportError:  # flat layout
    from spatial.room_classifier import (
        Room,
        RoomClassifierConfig,
        RoomType,
        classify_label,
        classify_rooms,
        clean_text,
        shoelace_area,
    )


# ----------------------------- fixtures / builders ----------------------------- #
def mk(kind, layer, **kw):
    return SimpleNamespace(entity_type=kind, layer=layer, **kw)


def rect(x0, y0, x1, y1, layer="A-ROOM", closed=True):
    return mk("LWPOLYLINE", layer, vertices=[(x0, y0), (x1, y0), (x1, y1), (x0, y1)], closed=closed)


def txt(s, x, y, layer="A-ROOM-LABEL", kind="TEXT"):
    return mk(kind, layer, text=s, position=(x, y))


def drawing(entities, **kw):
    kw.setdefault("units", "mm")
    return SimpleNamespace(entities=list(entities), **kw)


def one_room(label, x1=4000, y1=3000):
    ents = [rect(0, 0, x1, y1)]
    if label:
        ents.append(txt(label, x1 / 2, y1 / 2))
    rooms = classify_rooms(drawing(ents), storey_id="L1")
    assert len(rooms) == 1
    return rooms[0]


# --------------------------------- shoelace ------------------------------------ #
def test_shoelace_rectangle():
    assert shoelace_area([(0, 0), (4, 0), (4, 3), (0, 3)]) == pytest.approx(12.0)


def test_shoelace_triangle_and_orientation_independent():
    ccw = [(0, 0), (4, 0), (0, 3)]
    assert shoelace_area(ccw) == pytest.approx(6.0)
    assert shoelace_area(list(reversed(ccw))) == pytest.approx(6.0)


def test_shoelace_degenerate():
    assert shoelace_area([(0, 0), (1, 1)]) == 0.0


# ------------------------------- extraction ------------------------------------ #
def test_basic_room_extraction():
    r = one_room("BEDROOM 1")
    assert r.room_type == RoomType.BEDROOM
    assert r.label == "BEDROOM 1"
    assert r.area_m2 == pytest.approx(12.0)
    assert r.perimeter_m == pytest.approx(14.0)
    assert r.id == "L1:R001"
    assert r.storey_id == "L1"
    assert r.confidence == pytest.approx(0.9)
    assert r.flags == []


def test_unlabelled_room_is_unknown():
    r = one_room("")
    assert r.room_type == RoomType.UNKNOWN
    assert r.label == ""
    assert r.confidence == pytest.approx(0.2)


def test_unrecognised_label_is_unknown_with_low_confidence():
    r = one_room("XYZ")
    assert r.room_type == RoomType.UNKNOWN
    assert r.label == "XYZ"
    assert r.confidence == pytest.approx(0.3)


def test_polygon_is_ccw_and_in_mm():
    cw = mk("LWPOLYLINE", "A-ROOM", vertices=[(0, 0), (0, 3000), (4000, 3000), (4000, 0)], closed=True)
    r = classify_rooms(drawing([cw]), storey_id="L1")[0]
    poly = r.polygon
    signed = sum(
        poly[i][0] * poly[(i + 1) % len(poly)][1] - poly[(i + 1) % len(poly)][0] * poly[i][1]
        for i in range(len(poly))
    ) / 2.0
    assert signed > 0
    assert max(p[0] for p in poly) == pytest.approx(4000.0)


def test_noise_area_below_threshold_discarded():
    assert classify_rooms(drawing([rect(0, 0, 600, 600)]), storey_id="L1") == []  # 0.36 m2


def test_area_exactly_half_square_metre_is_kept():
    rooms = classify_rooms(drawing([rect(0, 0, 500, 1000)]), storey_id="L1")  # 0.5 m2
    assert len(rooms) == 1


def test_site_boundary_flagged_above_2000_m2():
    r = classify_rooms(drawing([rect(0, 0, 50000, 50000)]), storey_id="L1")[0]  # 2500 m2
    assert "SITE_BOUNDARY" in r.flags
    assert r.room_type == RoomType.EXTERNAL
    assert r.confidence == pytest.approx(0.5)


def test_exactly_2000_m2_is_not_site_boundary():
    r = classify_rooms(drawing([rect(0, 0, 40000, 50000)]), storey_id="L1")[0]
    assert r.area_m2 == pytest.approx(2000.0)
    assert "SITE_BOUNDARY" not in r.flags


def test_open_polyline_ignored_but_coincident_endpoints_accepted():
    open_rect = rect(0, 0, 4000, 3000, closed=False)
    assert classify_rooms(drawing([open_rect, txt("KITCHEN", 2000, 1500)]), storey_id="L1") == []
    repeated = mk(
        "LWPOLYLINE", "A-ROOM",
        vertices=[(0, 0), (4000, 0), (4000, 3000), (0, 3000), (0, 0)], closed=False,
    )
    rooms = classify_rooms(drawing([repeated]), storey_id="L1")
    assert len(rooms) == 1
    assert rooms[0].area_m2 == pytest.approx(12.0)


def test_duplicate_polylines_deduplicated():
    rooms = classify_rooms(drawing([rect(0, 0, 4000, 3000), rect(0, 0, 4000, 3000)]), storey_id="L1")
    assert len(rooms) == 1


def test_self_intersecting_polygon_is_repaired_and_flagged():
    bow = mk("LWPOLYLINE", "A-ROOM", vertices=[(0, 0), (4000, 4000), (4000, 0), (0, 4000)], closed=True)
    r = classify_rooms(drawing([bow]), storey_id="L1")[0]
    assert "REPAIRED" in r.flags
    assert r.area_m2 == pytest.approx(4.0)


# ------------------------------ layer handling --------------------------------- #
def test_excluded_layers_are_ignored():
    ents = [rect(0, 0, 4000, 3000, layer="A-DIMENSIONS"), rect(0, 0, 4000, 3000, layer="A-HATCH")]
    assert classify_rooms(drawing(ents), storey_id="L1") == []


def test_room_layer_preferred_over_wall_layer():
    ents = [rect(1000, 1000, 4000, 5000, layer="A-ROOM"), rect(0, 0, 10000, 10000, layer="A-WALL")]
    rooms = classify_rooms(drawing(ents), storey_id="L1")
    assert len(rooms) == 1
    assert rooms[0].area_m2 == pytest.approx(12.0)


def test_wall_layer_used_only_as_last_resort():
    ents = [rect(0, 0, 4000, 3000, layer="A-WALL")]
    assert len(classify_rooms(drawing(ents), storey_id="L1")) == 1
    cfg = RoomClassifierConfig(fallback_all_layers=False)
    assert classify_rooms(drawing(ents), storey_id="L1", config=cfg) == []


# ---------------------------------- text --------------------------------------- #
def test_text_assigned_to_smallest_containing_polygon():
    ents = [rect(0, 0, 10000, 10000), rect(1000, 1000, 4000, 5000), txt("KITCHEN", 2500, 3000)]
    rooms = classify_rooms(drawing(ents), storey_id="L1")
    assert len(rooms) == 2
    kitchens = [r for r in rooms if r.room_type == RoomType.KITCHEN]
    assert len(kitchens) == 1 and kitchens[0].area_m2 == pytest.approx(12.0)
    outer = [r for r in rooms if r.area_m2 == pytest.approx(100.0)][0]
    assert outer.room_type == RoomType.UNKNOWN


def test_text_outside_polygon_is_ignored():
    r = classify_rooms(drawing([rect(0, 0, 4000, 3000), txt("KITCHEN", 9000, 9000)]), storey_id="L1")[0]
    assert r.room_type == RoomType.UNKNOWN


def test_mtext_formatting_codes_stripped():
    assert clean_text("\\fArial|b0|i0;BEDROOM\\P1") == "BEDROOM 1"
    ents = [rect(0, 0, 4000, 3000), txt("{\\H2.5;\\fArial;BEDROOM\\P1}", 2000, 1500, kind="MTEXT")]
    r = classify_rooms(drawing(ents), storey_id="L1")[0]
    assert r.label == "BEDROOM 1"
    assert r.room_type == RoomType.BEDROOM


def test_numeric_and_area_texts_are_noise():
    ents = [
        rect(0, 0, 4000, 3000),
        txt("BEDROOM", 1000, 1000),
        txt("12.0 m2", 2000, 1500),
        txt("101", 2500, 1500),
        txt("4000 x 3000", 3000, 1500),
    ]
    r = classify_rooms(drawing(ents), storey_id="L1")[0]
    assert r.label == "BEDROOM"


def test_multiline_labels_joined_in_reading_order():
    ents = [rect(0, 0, 4000, 3000), txt("BEDROOM", 2000, 1800), txt("MASTER", 2000, 2200)]
    r = classify_rooms(drawing(ents), storey_id="L1")[0]
    assert r.label == "MASTER BEDROOM"
    assert r.room_type == RoomType.BEDROOM


# ------------------------------ label keywords --------------------------------- #
@pytest.mark.parametrize(
    "label,expected",
    [
        ("MASTER BEDROOM", RoomType.BEDROOM), ("BR 2", RoomType.BEDROOM), ("BEDROOM1", RoomType.BEDROOM),
        ("KITCHEN", RoomType.KITCHEN), ("LIVING ROOM", RoomType.LIVING), ("DINING", RoomType.LIVING),
        ("BATHROOM", RoomType.BATHROOM), ("ENSUITE", RoomType.BATHROOM),
        ("W.C.", RoomType.TOILET), ("WC", RoomType.TOILET), ("TOILET", RoomType.TOILET),
        ("CORRIDOR", RoomType.CORRIDOR), ("ENTRANCE LOBBY", RoomType.CORRIDOR), ("HALL", RoomType.CORRIDOR),
        ("STAIRCASE", RoomType.STAIRWELL), ("LIFT", RoomType.STAIRWELL),
        ("STORE", RoomType.STORE), ("OFFICE", RoomType.OFFICE),
        ("GENERATOR ROOM", RoomType.PLANT_ROOM), ("PARKING", RoomType.PARKING),
        ("VERANDAH", RoomType.EXTERNAL), ("XYZ", RoomType.UNKNOWN), ("", RoomType.UNKNOWN),
        ("STOREY 1", RoomType.UNKNOWN),
    ],
)
def test_label_keyword_table(label, expected):
    assert classify_label(label)[0] == expected


def test_head_noun_wins_when_multiple_types_match():
    rt, conf = classify_label("KITCHEN STORE")
    assert rt == RoomType.STORE and conf == pytest.approx(0.7)
    rt, conf = classify_label("BATH & WC")
    assert rt == RoomType.TOILET and conf == pytest.approx(0.7)


def test_atypical_area_lowers_confidence_and_flags():
    r = one_room("TOILET", x1=5000, y1=5000)  # 25 m2 toilet
    assert r.room_type == RoomType.TOILET
    assert "AREA_ATYPICAL" in r.flags
    assert r.confidence == pytest.approx(0.72)


# --------------------------- units / storey / misc ------------------------------ #
def test_metre_drawing_is_scaled_to_mm():
    ents = [rect(0, 0, 4, 3), txt("BEDROOM", 2, 1.5)]
    r = classify_rooms(drawing(ents, units="m"), storey_id="L1")[0]
    assert r.area_m2 == pytest.approx(12.0)
    assert max(p[0] for p in r.polygon) == pytest.approx(4000.0)


def test_explicit_unit_scale_override():
    cfg = RoomClassifierConfig(unit_scale_to_mm=10.0)  # cm drawing
    r = classify_rooms(drawing([rect(0, 0, 400, 300)]), storey_id="L1", config=cfg)[0]
    assert r.area_m2 == pytest.approx(12.0)


def test_storey_id_resolution():
    d = drawing([rect(0, 0, 4000, 3000)], storey_id="GF")
    assert classify_rooms(d)[0].storey_id == "GF"
    assert classify_rooms(d, storey_id="L2")[0].storey_id == "L2"
    assert classify_rooms(drawing([rect(0, 0, 4000, 3000)]))[0].storey_id == "UNASSIGNED"


def test_deterministic_and_sequential_ids():
    ents = [
        rect(5000, 0, 9000, 3000), txt("KITCHEN", 7000, 1500),
        rect(0, 0, 4000, 3000), txt("BEDROOM", 2000, 1500),
    ]
    a = classify_rooms(drawing(ents), storey_id="L1")
    b = classify_rooms(drawing(list(ents)), storey_id="L1")
    assert a == b
    assert [r.id for r in a] == ["L1:R001", "L1:R002"]
    assert a[0].room_type == RoomType.BEDROOM  # leftmost first


def test_missing_entities_raises():
    with pytest.raises(ValueError):
        classify_rooms(SimpleNamespace(units="mm"))


def test_empty_entities_returns_empty():
    assert classify_rooms(drawing([]), storey_id="L1") == []


def test_room_model_validation():
    with pytest.raises(ValidationError):
        Room(
            id="x", label="", room_type=RoomType.UNKNOWN, polygon=[(0, 0), (1, 0), (1, 1)],
            area_m2=1.0, perimeter_m=3.0, storey_id="L1", confidence=1.5,
        )


def test_dict_entities_supported():
    ents = [
        {"type": "LWPOLYLINE", "layer": "A-ROOM", "vertices": [(0, 0), (4000, 0), (4000, 3000), (0, 3000)], "closed": True},
        {"type": "TEXT", "layer": "A-ROOM-LABEL", "text": "KITCHEN", "position": (2000, 1500)},
    ]
    r = classify_rooms(SimpleNamespace(entities=ents, units="mm"), storey_id="L1")[0]
    assert r.room_type == RoomType.KITCHEN


def test_ezdxf_style_entities_supported():
    class FakeLw:
        def __init__(self, pts, layer, closed):
            self.dxf = SimpleNamespace(layer=layer)
            self.closed = closed
            self._p = pts

        def dxftype(self):
            return "LWPOLYLINE"

        def get_points(self):
            return [(x, y, 0.0, 0.0, 0.0) for x, y in self._p]

    class FakeText:
        def __init__(self, t, pos, layer):
            self.dxf = SimpleNamespace(layer=layer, text=t, insert=pos)

        def dxftype(self):
            return "TEXT"

    ents = [
        FakeLw([(0, 0), (4000, 0), (4000, 3000), (0, 3000)], "A-ROOM", True),
        FakeText("OFFICE", (2000, 1500), "A-ROOM-LABEL"),
    ]
    r = classify_rooms(SimpleNamespace(entities=ents, units=4), storey_id="L1")[0]
    assert r.room_type == RoomType.OFFICE
    assert r.area_m2 == pytest.approx(12.0)


def test_negative_extrusion_mirrors_x():
    poly = mk(
        "LWPOLYLINE", "A-ROOM", vertices=[(0, 0), (4000, 0), (4000, 3000), (0, 3000)],
        closed=True, extrusion=(0, 0, -1),
    )
    r = classify_rooms(drawing([poly]), storey_id="L1")[0]
    assert max(p[0] for p in r.polygon) <= 0.0
    assert min(p[0] for p in r.polygon) == pytest.approx(-4000.0)
    assert r.area_m2 == pytest.approx(12.0)
