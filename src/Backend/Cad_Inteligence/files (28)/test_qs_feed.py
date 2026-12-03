"""Tests for src/Backend/drawing_intelligence/qs_feed.py.

No DXF needed. Inputs are built directly from small duck-typed stand-ins that
carry the attributes qs_feed reads (the real ClassifiedRoom, DetectedOpening,
MEPEntity and wall-pair objects expose the same names).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from enum import Enum
from typing import Optional

import pytest
from shapely.geometry import LineString

from src.Backend.drawing_intelligence.qs_feed import (
    QSFeedResult,
    extract_mep_schedule,
    generate_qs_feed,
)


class RoomType(Enum):
    BEDROOM = "bedroom"
    KITCHEN = "kitchen"
    WC = "wc"


class OpeningType(Enum):
    DOOR_SINGLE = "door_single"
    WINDOW = "window"


class MEPType(Enum):
    WC_PAN = "wc_pan"
    LIGHT_FITTING = "light_fitting"
    SOIL_PIPE = "soil_pipe"
    SOCKET_OUTLET = "socket_outlet"


@dataclass
class Wall:
    id: str
    centreline: LineString
    is_structural: bool = True
    is_external: bool = True


@dataclass
class Room:
    id: str
    area_m2: float
    perimeter_m: float
    room_type: RoomType
    is_wet_room: bool = False


@dataclass
class Opening:
    id: str
    width_m: float
    height_m: Optional[float]
    opening_type: OpeningType
    is_in_structural_wall: bool = True
    wall_id: Optional[str] = None


@dataclass
class MEP:
    id: str
    mep_type: MEPType
    length_m: Optional[float] = None
    count: int = 1
    unit: str = "nr"


@dataclass
class Storey:
    name: str = "Ground Floor"
    level_m: float = 0.0
    height_m: float = 3.0


def _wall(wall_id: str, length: float = 6.0, y: float = 0.0, **kwargs) -> Wall:
    return Wall(id=wall_id, centreline=LineString([(0.0, y), (length, y)]), **kwargs)


def _feed(
    walls=None, rooms=None, openings=None, mep=None, storey: Optional[Storey] = None
) -> QSFeedResult:
    return generate_qs_feed(
        wall_pairs=walls or [],
        classified_rooms=rooms or [],
        openings=openings or [],
        mep_entities=mep or [],
        canonical_objects=[],
        storey=storey,
        project_id="11111111-1111-1111-1111-111111111111",
        source_doc_id="doc-1",
    )


def _full_feed() -> QSFeedResult:
    return _feed(
        walls=[_wall("w1"), _wall("w2", y=4.0, is_structural=False, is_external=False)],
        rooms=[
            Room("r1", 20.0, 18.0, RoomType.BEDROOM),
            Room("r2", 8.0, 11.0, RoomType.KITCHEN),
        ],
        openings=[
            Opening("o1", 0.9, 2.1, OpeningType.DOOR_SINGLE, wall_id="w1"),
            Opening("o2", 1.2, 1.2, OpeningType.WINDOW, wall_id="w1"),
        ],
        mep=[
            MEP("m1", MEPType.WC_PAN),
            MEP("m2", MEPType.LIGHT_FITTING, count=3),
            MEP("m3", MEPType.SOIL_PIPE, length_m=10.0, count=1, unit="m"),
        ],
        storey=Storey(),
    )


def _by_code(result: QSFeedResult, code: str):
    return [m for m in result.measurements if m.item_code == code]


# 1
def test_two_wall_pairs_total_length_in_summary():
    result = _feed(walls=[_wall("w1", 6.0), _wall("w2", 6.0, y=4.0)], storey=Storey())
    assert result.summary["total_wall_length_m"] == pytest.approx(12.0)
    assert result.summary["structural_wall_m"] == pytest.approx(12.0)
    assert result.summary["partition_wall_m"] == pytest.approx(0.0)


# 2
def test_door_deduction_reduces_net_wall_area():
    door = Opening("o1", 0.9, 3.0, OpeningType.DOOR_SINGLE, wall_id="w1")
    result = _feed(walls=[_wall("w1", 6.0)], openings=[door], storey=Storey(height_m=3.0))
    wall = _by_code(result, "F10.1.1")[0]
    assert wall.quantity == pytest.approx(18.0)
    assert wall.quantity - wall.net_quantity == pytest.approx(0.9 * 3.0)
    assert wall.net_quantity < wall.quantity
    assert len(wall.deductions) == 1
    lintel = _by_code(result, "G20.1.1")[0]
    assert lintel.quantity == 1 and lintel.unit == "nr"
    assert "Lintel for 900mm opening" in lintel.notes


# 3
def test_room_area_becomes_floor_slab_quantity():
    result = _feed(rooms=[Room("r1", 20.0, 18.0, RoomType.BEDROOM)], storey=Storey())
    slab = _by_code(result, "E10.4.1")[0]
    assert slab.quantity == pytest.approx(20.0, rel=1e-3)
    assert slab.unit == "m2"
    assert result.summary["total_floor_area_m2"] == pytest.approx(20.0, rel=1e-3)


# 4
def test_four_wc_fixtures_counted():
    entities = [MEP(f"wc{i}", MEPType.WC_PAN) for i in range(4)]
    items = [m for m in extract_mep_schedule(entities, "doc-1") if m.item_code == "R10.1"]
    assert len(items) == 1
    assert items[0].quantity == 4
    assert items[0].unit == "nr"


# 5
def test_three_light_fittings_counted():
    entities = [MEP(f"l{i}", MEPType.LIGHT_FITTING) for i in range(3)]
    items = [m for m in extract_mep_schedule(entities, "doc-1") if m.item_code == "V20.1"]
    assert len(items) == 1
    assert items[0].quantity == 3


# 6
def test_soil_pipe_length_summed():
    entities = [MEP("p1", MEPType.SOIL_PIPE, length_m=10.0, count=1, unit="m")]
    items = [m for m in extract_mep_schedule(entities, "doc-1") if m.item_code == "R11.1"]
    assert len(items) == 1
    assert items[0].quantity == pytest.approx(10.0)
    assert items[0].unit == "m"


# 7
def test_every_measurement_has_item_code():
    result = _full_feed()
    assert result.measurements
    assert all(m.item_code.strip() for m in result.measurements)
    assert all(m.notes and "verify before submission" in m.notes for m in result.measurements)


# 8
def test_net_quantity_never_exceeds_gross():
    # An oversized opening must be capped, not allowed to push net negative.
    huge = Opening("o1", 8.0, 3.0, OpeningType.WINDOW, wall_id="w1")
    result = _feed(walls=[_wall("w1", 6.0)], openings=[huge], storey=Storey(height_m=3.0))
    for measurement in _full_feed().measurements + result.measurements:
        assert 0.0 <= measurement.net_quantity <= measurement.quantity
    capped = _by_code(result, "F10.1.1")[0]
    assert capped.net_quantity == pytest.approx(0.0)
    assert any("capped" in w for w in result.warnings)


# 9
def test_result_is_json_serialisable():
    result = _full_feed()
    payload = json.loads(json.dumps(result.to_dict()))
    assert payload["project_id"] == "11111111-1111-1111-1111-111111111111"
    assert payload["summary"]["wc_pan_count"] == 1
    assert payload["summary"]["light_fitting_count"] == 3
    assert payload["summary"]["door_count"] == 1
    assert payload["summary"]["window_count"] == 1
    assert payload["summary"]["total_measurement_items"] == len(payload["measurements"])


# 10
def test_empty_inputs_return_empty_result():
    result = _feed()
    assert result.measurements == []
    assert result.summary["total_measurement_items"] == 0
    assert result.summary["total_wall_length_m"] == 0.0
    assert isinstance(result.generated_at, str) and result.generated_at
