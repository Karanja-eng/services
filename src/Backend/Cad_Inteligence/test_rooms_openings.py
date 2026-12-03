"""Tests for room_classifier and opening_detector.

Every drawing is built in memory with ezdxf (no files, no DB).  Small adapter
classes below turn the ezdxf modelspace into RawSheet-like / RoomBoundary-like
objects; the detectors read them through tolerant accessors.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass
import importlib
import json
from pathlib import Path
import sys
from typing import Any, Optional

import ezdxf
import pytest
from shapely.geometry import Polygon

ROOT = Path(__file__).resolve().parents[1]
for extra in (ROOT, ROOT / "src"):
    if str(extra) not in sys.path:
        sys.path.insert(0, str(extra))


def _import(module: str):
    for prefix in ("src.Backend.drawing_intelligence", "Backend.drawing_intelligence",
                   "drawing_intelligence"):
        try:
            return importlib.import_module(f"{prefix}.{module}")
        except ModuleNotFoundError as exc:
            if exc.name and not (prefix.startswith(exc.name) or exc.name.startswith(prefix.split(".")[0])):
                raise
    raise ModuleNotFoundError(module)


rc = _import("room_classifier")
od = _import("opening_detector")
RoomType, classify_rooms = rc.RoomType, rc.classify_rooms
OpeningType, detect_openings = od.OpeningType, od.detect_openings


# --------------------------------------------------------------------------- #
# Adapters: ezdxf modelspace -> contract-like objects
# --------------------------------------------------------------------------- #

@dataclass
class Ent:
    entity_id: str
    entity_type: str
    layer: str = "0"
    start: Optional[tuple] = None
    end: Optional[tuple] = None
    center: Optional[tuple] = None
    radius: Optional[float] = None
    start_angle: Optional[float] = None
    end_angle: Optional[float] = None
    block_name: Optional[str] = None
    insert: Optional[tuple] = None
    rotation: float = 0.0
    text: Optional[str] = None


@dataclass
class Sheet:
    entities: list
    metres_per_unit: float = 1.0


@dataclass
class RoomBoundary:
    room_id: str
    polygon: list
    label_text: Optional[str]
    area_m2: float


@dataclass
class WallPair:
    wall_id: str
    start: tuple
    end: tuple
    thickness: float
    is_structural: bool = False


def sheet_from_dxf(doc, metres_per_unit: float) -> Sheet:
    out = []
    for e in doc.modelspace():
        kind, h, layer = e.dxftype(), e.dxf.handle, e.dxf.layer
        if kind == "LINE":
            out.append(Ent(h, kind, layer, start=tuple(e.dxf.start)[:2], end=tuple(e.dxf.end)[:2]))
        elif kind == "ARC":
            out.append(Ent(h, kind, layer, center=tuple(e.dxf.center)[:2], radius=e.dxf.radius,
                           start_angle=e.dxf.start_angle, end_angle=e.dxf.end_angle))
        elif kind == "INSERT":
            out.append(Ent(h, kind, layer, block_name=e.dxf.name, insert=tuple(e.dxf.insert)[:2],
                           rotation=e.dxf.get("rotation", 0.0)))
        elif kind == "TEXT":
            out.append(Ent(h, kind, layer, text=e.dxf.text, insert=tuple(e.dxf.insert)[:2]))
    return Sheet(out, metres_per_unit)


def room_from_polygon(width: float, height: float, label: Optional[str], rid: str = "R1"):
    """Room polygon drawn into an in-memory DXF as a closed LWPOLYLINE, read back as a boundary."""
    doc = ezdxf.new("R2010")
    pts = [(0, 0), (width, 0), (width, height), (0, height)]
    doc.modelspace().add_lwpolyline(pts, close=True, dxfattribs={"layer": "ROOM"})
    poly = [(x, y) for x, y in next(iter(doc.modelspace())).get_points("xy")]
    poly.append(poly[0])
    return RoomBoundary(rid, poly, label, Polygon(poly).area), doc


def classify_one(width, height, label):
    room, doc = room_from_polygon(width, height, label)
    return classify_rooms([room], sheet_from_dxf(doc, 1.0))[0]


# Wall of thickness 200 mm along +x, face lines at y = +/-100, drawn in millimetres.
def wall_drawing(length_mm=6000, gap=None, structural=False, extra=None):
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    for y in (100, -100):
        if gap is None:
            msp.add_line((0, y), (length_mm, y))
        else:
            msp.add_line((0, y), (gap[0], y))
            msp.add_line((gap[1], y), (length_mm, y))
    if extra:
        extra(msp)
    wall = WallPair("W1", (0, 0), (length_mm, 0), 200, structural)
    return sheet_from_dxf(doc, 0.001), [wall]


# --------------------------------------------------------------------------- #
# Room classification
# --------------------------------------------------------------------------- #

def test_1_bedroom_label():
    room = classify_one(4, 3.5, "BEDROOM")
    assert room.room_type == RoomType.BEDROOM
    assert room.type_confidence == pytest.approx(0.90)


def test_2_wc_label_is_wet():
    room = classify_one(1.5, 1.2, "WC")
    assert room.room_type == RoomType.WC
    assert room.is_wet_room is True


def test_3_small_unlabelled_room_is_wc_or_store():
    room = classify_one(1.5, 1.0, None)
    assert room.area_m2 == pytest.approx(1.5)
    assert room.room_type in {RoomType.WC, RoomType.STORE}
    assert room.type_confidence == pytest.approx(0.50)


def test_4_long_thin_room_is_corridor():
    room = classify_one(10.0, 1.2, None)
    assert room.room_type == RoomType.CORRIDOR
    assert room.type_confidence == pytest.approx(0.60)


def test_5_bathroom_is_wet_and_needs_slab():
    room = classify_one(2.4, 1.8, "BATHROOM")
    assert room.is_wet_room is True
    assert room.requires_structural_slab is True
    assert room.floor_area_m2 == pytest.approx(2.4 * 1.8)
    assert room.ceiling_area_m2 == room.floor_area_m2
    assert room.wall_perimeter_m == pytest.approx(2 * (2.4 + 1.8))


# --------------------------------------------------------------------------- #
# Opening detection
# --------------------------------------------------------------------------- #

def test_6_block_insert_door_900():
    def add(msp):
        msp.add_blockref("DOOR-900", (2000, 0), dxfattribs={"rotation": 0})
    sheet, walls = wall_drawing(extra=add)
    result = detect_openings(sheet, walls, [])
    assert len(result) == 1
    door = result[0]
    assert door.opening_type == OpeningType.DOOR_SINGLE
    assert door.width_m == pytest.approx(0.9, abs=0.01)
    assert door.confidence == pytest.approx(0.90)
    assert door.wall_id == "W1"
    assert door.swing_direction == "right"
    assert door.position == {"x": 2.0, "y": 0.0}


def test_7_arc_near_wall_gap_is_door():
    def add(msp):
        msp.add_arc((2000, 100), 900, 0, 90)
    sheet, walls = wall_drawing(gap=(2000, 2900), extra=add)
    result = detect_openings(sheet, walls, [])
    assert len(result) == 1                     # arc + gap analysis merged, not duplicated
    door = result[0]
    assert door.opening_type == OpeningType.DOOR_SINGLE
    assert door.width_m == pytest.approx(0.9, abs=0.01)
    assert door.confidence > 0.75               # corroborated by the wall gap
    assert door.swing_direction in {"left", "right"}


def test_8_three_parallel_lines_across_gap_is_window():
    def add(msp):
        for y in (-40, 0, 40):
            msp.add_line((2000, y), (3200, y))
    sheet, walls = wall_drawing(gap=(2000, 3200), extra=add)
    result = detect_openings(sheet, walls, [])
    assert len(result) == 1
    assert result[0].opening_type == OpeningType.WINDOW
    assert result[0].width_m == pytest.approx(1.2, abs=0.01)
    assert result[0].confidence == pytest.approx(0.55)


def test_9_wide_gap_is_unspecified_opening():
    sheet, walls = wall_drawing(length_mm=8000, gap=(2000, 4500))
    result = detect_openings(sheet, walls, [])
    assert len(result) == 1
    assert result[0].opening_type == OpeningType.OPENING_UNSPECIFIED
    assert not result[0].opening_type.value.startswith("door")
    assert result[0].width_m == pytest.approx(2.5, abs=0.01)


def test_10_opening_in_structural_wall():
    def add(msp):
        msp.add_blockref("DOOR-900", (2000, 0))
    sheet, walls = wall_drawing(structural=True, extra=add)
    assert detect_openings(sheet, walls, [])[0].is_in_structural_wall is True
    sheet, walls = wall_drawing(structural=False, extra=add)
    assert detect_openings(sheet, walls, [])[0].is_in_structural_wall is False


# --------------------------------------------------------------------------- #
# Extra coverage
# --------------------------------------------------------------------------- #

def test_double_door_from_two_symmetric_arcs():
    def add(msp):
        msp.add_arc((2000, 100), 900, 0, 90)       # hinge at left jamb
        msp.add_arc((3800, 100), 900, 90, 180)     # hinge at right jamb
    sheet, walls = wall_drawing(gap=(2000, 3800), extra=add)
    result = detect_openings(sheet, walls, [])
    assert len(result) == 1
    assert result[0].opening_type == OpeningType.DOOR_DOUBLE
    assert result[0].width_m == pytest.approx(1.8, abs=0.01)


def test_arc_far_from_wall_is_ignored():
    def add(msp):
        msp.add_arc((2000, 3000), 900, 0, 90)
    sheet, walls = wall_drawing(extra=add)
    assert detect_openings(sheet, walls, []) == []


def test_window_block_default_width_and_name_normalisation():
    assert od.match_block_name("win_03")[0] == OpeningType.WINDOW
    assert od.match_block_name("Double Door")[0] == OpeningType.DOOR_DOUBLE
    assert od.match_block_name("A-WALL")[0] is None

    def add(msp):
        msp.add_blockref("WINDOW", (3000, 0))
    sheet, walls = wall_drawing(extra=add)
    window = detect_openings(sheet, walls, [])[0]
    assert window.opening_type == OpeningType.WINDOW
    assert window.width_m == pytest.approx(1.2)


def test_label_modifiers_do_not_override_room_noun():
    assert classify_one(2, 1.5, "GUEST WC").room_type == RoomType.WC
    assert classify_one(2.5, 2, "MASTER BATH").room_type == RoomType.BATHROOM
    assert classify_one(4, 4, "MASTER BEDROOM").room_type == RoomType.BEDROOM
    assert classify_one(3, 3, "ENTRANCE HALL").room_type == RoomType.LOBBY
    assert classify_one(3, 3, "SERVER ROOM").room_type == RoomType.SERVER_ROOM


def test_label_taken_from_sheet_text_and_void_needs_no_slab():
    room, doc = room_from_polygon(4, 3, None)
    doc.modelspace().add_text("STAIRCASE VOID", dxfattribs={"insert": (2, 1.5)})
    classified = classify_rooms([room], sheet_from_dxf(doc, 1.0))[0]
    assert classified.room_type == RoomType.STAIRCASE
    assert classified.requires_structural_slab is False


def test_results_are_json_serialisable_and_rooms_add_evidence():
    def add(msp):
        msp.add_blockref("DOOR-900", (2000, 0))
    sheet, walls = wall_drawing(extra=add)
    room, _ = room_from_polygon(6, 4, "OFFICE")
    classified = classify_rooms([room], None)
    opening = detect_openings(sheet, walls, classified)[0]
    assert any("adjacent to room" in line for line in opening.evidence)
    json.dumps([asdict(r) for r in classified], default=str)
    json.dumps([asdict(opening)], default=str)
