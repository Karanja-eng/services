"""Tests for spatial.aperture_detector (synthetic fixtures only)."""

from __future__ import annotations

import math
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

try:
    from cad_intelligence.spatial.aperture_detector import (
        Aperture,
        ApertureDetectorConfig,
        ApertureType,
        LineSegment,
        detect_apertures,
    )
    from cad_intelligence.spatial.room_classifier import Room, RoomType
except ImportError:  # flat layout
    from spatial.aperture_detector import (
        Aperture,
        ApertureDetectorConfig,
        ApertureType,
        LineSegment,
        detect_apertures,
    )
    from spatial.room_classifier import Room, RoomType


# ----------------------------- fixtures / builders ----------------------------- #
def ent(kind, layer, **kw):
    return SimpleNamespace(entity_type=kind, layer=layer, **kw)


def line(layer, p0, p1):
    return ent("LINE", layer, start=p0, end=p1)


def arc(layer, c, r, sa, ea):
    return ent("ARC", layer, center=c, radius=r, start_angle=sa, end_angle=ea)


def door_ents(hx, hy, r, sa, ea, leaf_to_end=True, layer="A-DOOR", with_leaf=True):
    """Arc about (hx,hy) from sa to ea (CCW) plus leaf line to one arc end."""
    ang = math.radians(ea if leaf_to_end else sa)
    tip = (hx + r * math.cos(ang), hy + r * math.sin(ang))
    out = [arc(layer, (hx, hy), r, sa, ea)]
    if with_leaf:
        out.append(line(layer, (hx, hy), tip))
    return out


def drawing(entities, **kw):
    kw.setdefault("units", "mm")
    return SimpleNamespace(entities=list(entities), **kw)


def room(rid, x0, y0, x1, y1, flags=None, storey="L1", rtype=RoomType.UNKNOWN):
    return Room(
        id=rid, label="", room_type=rtype,
        polygon=[(x0, y0), (x1, y0), (x1, y1), (x0, y1)],
        area_m2=(x1 - x0) * (y1 - y0) / 1e6,
        perimeter_m=2 * ((x1 - x0) + (y1 - y0)) / 1e3,
        storey_id=storey, confidence=0.9, flags=flags or [],
    )


# Two stacked rooms separated by a 200 mm wall whose centreline is y = 3100.
ROOM_A = room("L1:A", 0, 0, 4000, 3000)
ROOM_B = room("L1:B", 0, 3200, 4000, 6200)
BOTH = [ROOM_A, ROOM_B]


def wline(p0, p1, layer="A-WINDOW"):
    return line(layer, p0, p1)


# ---------------------------------- doors -------------------------------------- #
def test_door_detected_with_geometry_and_rooms():
    d = drawing(door_ents(1000, 3100, 900, 0, 90))
    aps = detect_apertures(d, BOTH)
    assert len(aps) == 1
    a = aps[0]
    assert a.aperture_type == ApertureType.DOOR
    assert a.width_mm == pytest.approx(900.0)
    assert a.height_mm is None
    assert a.wall_segment.start == pytest.approx((1000.0, 3100.0))
    assert a.wall_segment.end == pytest.approx((1900.0, 3100.0))
    assert a.swing_direction == "CCW"
    assert a.host_room_id == "L1:B"      # leaf opens upward into B
    assert a.adjacent_room_id == "L1:A"
    assert a.id == "L1:D-001"


def test_mirrored_door_is_clockwise_and_opens_into_b():
    d = drawing(door_ents(1900, 3100, 900, 90, 180, leaf_to_end=False))
    a = detect_apertures(d, BOTH)[0]
    assert a.swing_direction == "CW"
    assert a.wall_segment.start == pytest.approx((1900.0, 3100.0))
    assert a.wall_segment.end == pytest.approx((1000.0, 3100.0))
    assert a.host_room_id == "L1:B" and a.adjacent_room_id == "L1:A"


def test_door_swinging_down_hosts_room_a():
    d = drawing(door_ents(1000, 3100, 900, 270, 360, leaf_to_end=False))
    a = detect_apertures(d, BOTH)[0]
    assert a.swing_direction == "CW"
    assert a.host_room_id == "L1:A" and a.adjacent_room_id == "L1:B"


@pytest.mark.parametrize("radius,expected", [(599, 0), (600, 1), (900, 1), (1200, 1), (1201, 0)])
def test_door_radius_bounds(radius, expected):
    d = drawing(door_ents(1000, 3100, radius, 0, 90))
    assert len(detect_apertures(d, BOTH)) == expected


def test_arc_without_leaf_line_is_ignored():
    d = drawing(door_ents(1000, 3100, 900, 0, 90, with_leaf=False))
    assert detect_apertures(d, BOTH) == []


def test_arc_with_small_sweep_is_ignored():
    d = drawing(door_ents(1000, 3100, 900, 0, 30))
    assert detect_apertures(d, BOTH) == []


def test_arc_on_excluded_layer_is_ignored():
    d = drawing(door_ents(1000, 3100, 900, 0, 90, layer="A-STAIR"))
    assert detect_apertures(d, BOTH) == []


def test_leaf_endpoint_tolerance():
    near = [arc("A-DOOR", (1000, 3100), 900, 0, 90), line("A-DOOR", (1000, 3100), (1000, 4020))]
    far = [arc("A-DOOR", (1000, 3100), 900, 0, 90), line("A-DOOR", (1000, 3100), (1000, 4060))]
    assert len(detect_apertures(drawing(near), BOTH)) == 1
    assert detect_apertures(drawing(far), BOTH) == []


def test_duplicate_door_entities_deduplicated():
    ents = door_ents(1000, 3100, 900, 0, 90) * 2
    assert len(detect_apertures(drawing(ents), BOTH)) == 1


def test_door_without_rooms_has_no_room_links():
    a = detect_apertures(drawing(door_ents(1000, 3100, 900, 0, 90)), [])[0]
    assert a.host_room_id is None and a.adjacent_room_id is None
    assert a.id == "D-001"


def test_exterior_door_swinging_outward_keeps_inside_room_as_host():
    only_a = [ROOM_A]
    d = drawing(door_ents(1000, 3100, 900, 0, 90))  # swings up, away from A
    a = detect_apertures(d, only_a)[0]
    assert a.host_room_id == "L1:A"
    assert a.adjacent_room_id is None


# --------------------------------- windows ------------------------------------- #
def test_window_from_collinear_pair():
    ents = [wline((0, 3100), (1000, 3100)), wline((2000, 3100), (4000, 3100))]
    aps = detect_apertures(drawing(ents), [ROOM_A])
    assert len(aps) == 1
    w = aps[0]
    assert w.aperture_type == ApertureType.WINDOW
    assert w.width_mm == pytest.approx(1000.0)
    assert w.wall_segment.start == pytest.approx((1000.0, 3100.0))
    assert w.wall_segment.end == pytest.approx((2000.0, 3100.0))
    assert w.host_room_id == "L1:A"
    assert w.adjacent_room_id is None
    assert w.swing_direction is None and w.height_mm is None
    assert w.id == "L1:W-001"


def test_window_between_two_rooms_has_host_and_adjacent():
    ents = [wline((0, 3100), (1000, 3100)), wline((2000, 3100), (4000, 3100))]
    w = detect_apertures(drawing(ents), BOTH)[0]
    assert {w.host_room_id, w.adjacent_room_id} == {"L1:A", "L1:B"}


@pytest.mark.parametrize("gap,expected", [(500, 0), (600, 1), (2400, 1), (2500, 0)])
def test_window_gap_bounds(gap, expected):
    ents = [wline((0, 3100), (1000, 3100)), wline((1000 + gap, 3100), (1000 + gap + 800, 3100))]
    assert len(detect_apertures(drawing(ents), [])) == expected


def test_non_collinear_pair_ignored():
    ents = [wline((0, 3100), (1000, 3100)), wline((2000, 3150), (4000, 3150))]
    assert detect_apertures(drawing(ents), []) == []


def test_window_requires_window_layer():
    ents = [wline((0, 3100), (1000, 3100), "A-WALL"), wline((2000, 3100), (4000, 3100), "A-WALL")]
    assert detect_apertures(drawing(ents), []) == []


def test_intervening_segment_blocks_long_pairing():
    ents = [
        wline((0, 3100), (1000, 3100)),
        wline((1700, 3100), (1800, 3100)),
        wline((2500, 3100), (4000, 3100)),
    ]
    aps = detect_apertures(drawing(ents), [])
    assert sorted(round(a.width_mm) for a in aps) == [700, 700]


def test_overlapping_collinear_segments_make_no_window():
    ents = [wline((0, 3100), (1500, 3100)), wline((1000, 3100), (4000, 3100))]
    assert detect_apertures(drawing(ents), []) == []


# --------------------------------- openings ------------------------------------ #
def test_opening_detected_on_opening_layer():
    ents = [wline((0, 3100), (1000, 3100), "A-OPENING"), wline((2500, 3100), (4000, 3100), "A-OPENING")]
    aps = detect_apertures(drawing(ents), BOTH)
    assert len(aps) == 1
    assert aps[0].aperture_type == ApertureType.OPENING
    assert aps[0].width_mm == pytest.approx(1500.0)
    assert aps[0].id == "L1:O-001"


def test_opening_gap_too_large_ignored():
    ents = [wline((0, 3100), (1000, 3100), "A-OPENING"), wline((4500, 3100), (6000, 3100), "A-OPENING")]
    assert detect_apertures(drawing(ents), []) == []


# ----------------------------- room proximity ---------------------------------- #
def _window_at_y(y):
    return drawing([wline((0, y), (1000, y)), wline((2000, y), (4000, y))])


def test_room_tolerance_inclusive_window():
    assert detect_apertures(_window_at_y(3140), [ROOM_A])[0].host_room_id == "L1:A"
    assert detect_apertures(_window_at_y(3160), [ROOM_A])[0].host_room_id is None


def test_site_boundary_rooms_excluded_by_default():
    site = room("L1:SITE", -1000, -1000, 5000, 3000, flags=["SITE_BOUNDARY"])
    d = _window_at_y(3100)
    assert detect_apertures(d, [site])[0].host_room_id is None
    cfg = ApertureDetectorConfig(exclude_site_boundary_rooms=False)
    assert detect_apertures(d, [site], config=cfg)[0].host_room_id == "L1:SITE"


def test_external_room_not_preferred_as_window_host():
    outside = room("L1:OUT", 0, 3200, 4000, 6200, rtype=RoomType.EXTERNAL)
    w = detect_apertures(_window_at_y(3100), [ROOM_A, outside])[0]
    assert w.host_room_id == "L1:A"
    assert w.adjacent_room_id == "L1:OUT"


# ------------------------------ ids / ordering / units ------------------------- #
def test_ids_and_ordering_are_deterministic():
    ents = door_ents(3000, 3100, 900, 0, 90) + door_ents(1000, 3100, 900, 0, 90)
    a = detect_apertures(drawing(ents), BOTH)
    b = detect_apertures(drawing(list(reversed(ents))), BOTH)
    assert [x.id for x in a] == ["L1:D-001", "L1:D-002"]
    assert a == b
    assert a[0].wall_segment.start == pytest.approx((1000.0, 3100.0))


def test_metre_drawing_is_scaled_to_mm():
    d = drawing(door_ents(1.0, 3.1, 0.9, 0, 90), units="m")
    a = detect_apertures(d, BOTH)[0]
    assert a.width_mm == pytest.approx(900.0)
    assert a.wall_segment.start == pytest.approx((1000.0, 3100.0))
    assert a.host_room_id == "L1:B"


def test_default_heights_configurable():
    cfg = ApertureDetectorConfig(default_door_height_mm=2100.0, default_window_height_mm=1200.0)
    a = detect_apertures(drawing(door_ents(1000, 3100, 900, 0, 90)), BOTH, config=cfg)[0]
    assert a.height_mm == 2100.0
    w = detect_apertures(_window_at_y(3100), BOTH, config=cfg)[0]
    assert w.height_mm == 1200.0


def test_empty_drawing_returns_empty():
    assert detect_apertures(drawing([]), BOTH) == []


def test_missing_entities_raises():
    with pytest.raises(ValueError):
        detect_apertures(SimpleNamespace(units="mm"), BOTH)


# --------------------------------- models -------------------------------------- #
def test_line_segment_properties():
    s = LineSegment(start=(0.0, 0.0), end=(3.0, 4.0))
    assert s.length == pytest.approx(5.0)
    assert s.midpoint == pytest.approx((1.5, 2.0))


def test_aperture_width_must_be_positive():
    with pytest.raises(ValidationError):
        Aperture(
            id="x", aperture_type=ApertureType.DOOR, width_mm=0.0,
            wall_segment=LineSegment(start=(0, 0), end=(1, 0)),
        )
