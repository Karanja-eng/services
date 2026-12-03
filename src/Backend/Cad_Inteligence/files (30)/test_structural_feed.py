"""Tests for structural_feed.py and load_generator.py.

Canonical objects, storeys, grids and rooms are built directly as small
duck-typed stand-ins (the attribute names are the ones the modules read).
No DXF, no DB. Plain asserts, so these run under pytest or as a script.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from enum import Enum
from typing import Optional

from src.Backend.drawing_intelligence.load_generator import generate_default_loads
from src.Backend.drawing_intelligence.structural_feed import (
    AnalysisModel,
    AnalyticalElement,
    AnalyticalNode,
    EndReleases,
    build_analytical_model,
    validate_model,
)


class RoomType(Enum):
    OFFICE = "office"
    BEDROOM = "bedroom"


@dataclass
class Storey:
    name: str
    level_m: float
    height_m: float = 3.0


@dataclass
class Grid:
    start: tuple
    end: tuple
    name: str = "G"


@dataclass
class Column:
    id: str
    x: float
    y: float
    storey_name: str = "Ground"
    object_type: str = "COLUMN"
    section_name: Optional[str] = "300x300RC"
    material: Optional[str] = "concrete"


@dataclass
class Beam:
    id: str
    start_position: tuple
    end_position: tuple
    storey_name: str = "Ground"
    object_type: str = "BEAM"
    section_name: Optional[str] = "300x600RC"
    material: Optional[str] = "concrete"


@dataclass
class Room:
    room_type: RoomType
    centroid: tuple
    area_m2: float = 20.0


GROUND = Storey("Ground", 0.0, 3.0)
UPPER = Storey("L1", 3.0, 3.0)
GRIDS = [
    Grid((0.0, 0.0), (5.0, 0.0)),
    Grid((0.0, 4.0), (5.0, 4.0)),
    Grid((0.0, 0.0), (0.0, 4.0)),
    Grid((5.0, 0.0), (5.0, 4.0)),
]
CORNERS = [(0.0, 0.0), (5.0, 0.0), (0.0, 4.0), (5.0, 4.0)]


def _columns(**kwargs):
    return [Column(f"C{i}", x, y, **kwargs) for i, (x, y) in enumerate(CORNERS)]


def _two_beams(top_z: float = 3.0):
    return [
        Beam("B1", (0.0, 0.0, top_z), (5.0, 0.0, top_z)),
        Beam("B2", (0.0, 4.0, top_z), (5.0, 4.0, top_z)),
    ]


def _frame() -> AnalysisModel:
    return build_analytical_model(_columns() + _two_beams(), [GROUND], GRIDS)


def _has(messages, text: str) -> bool:
    return any(text in m for m in messages)


# 1
def test_four_columns_two_beams_counts():
    model = _frame()
    assert len(model.nodes) == 8
    assert sum(e.element_type == "column" for e in model.elements) == 4
    assert sum(e.element_type == "beam" for e in model.elements) == 2
    assert len(model.supports) == 4
    assert model.errors == []
    assert [n.id for n in model.nodes][:3] == ["N001", "N002", "N003"]


# 2
def test_nodes_within_8mm_are_merged():
    lower = Column("C-low", 0.0, 0.0, storey_name="Ground")
    upper = Column("C-up", 0.008, 0.0, storey_name="L1")  # base 8mm from lower column's head
    model = build_analytical_model([lower, upper], [GROUND, UPPER], [])
    at_level_3 = [n for n in model.nodes if math.isclose(n.z, 3.0, abs_tol=1e-9)]
    assert len(at_level_3) == 1
    assert len(model.nodes) == 3  # z=0, z=3 (merged), z=6
    assert len(model.elements) == 2


# 3
def test_ground_floor_columns_have_fixed_supports():
    model = _frame()
    column_bases = {e.node_i for e in model.elements if e.element_type == "column"}
    by_node = {s.node_id: s for s in model.supports}
    assert column_bases <= set(by_node)
    for node_id in column_bases:
        assert by_node[node_id].Fz is True and by_node[node_id].Mz is True
        assert all(
            [by_node[node_id].Fx, by_node[node_id].Fy, by_node[node_id].Mx, by_node[node_id].My]
        )
    assert _has(model.warnings, "Ground floor FIXED support assumed — verify")


# 4
def test_beam_endpoint_200mm_from_column_is_warning_not_error():
    beams = [Beam("B-off", (0.0, 0.0, 3.0), (4.8, 0.0, 3.0))]
    model = build_analytical_model(_columns() + beams, [GROUND], GRIDS)
    assert _has(model.warnings, "off-grid beam endpoint")
    assert _has(model.warnings, "200mm")
    assert not _has(model.errors, "off-grid")
    assert model.errors == []


# 5
def test_zero_length_element_is_error():
    nodes = [AnalyticalNode("N001", 1.0, 1.0, 0.0), AnalyticalNode("N002", 1.0, 1.0, 0.0)]
    element = AnalyticalElement(
        id="E001", node_i="N001", node_j="N002", element_type="beam",
        section_name="300x600RC", material="concrete", local_x_axis=(1.0, 0.0, 0.0),
        releases_i=EndReleases(), releases_j=EndReleases(), canonical_object_id=None,
    )
    model = AnalysisModel("m", nodes, [element], [], [], [], {})
    validate_model(model)
    assert _has(model.errors, "zero length")

    degenerate = build_analytical_model(
        _columns() + [Beam("B-zero", (0.0, 0.0, 3.0), (0.0, 0.0, 3.0))], [GROUND], GRIDS
    )
    assert _has(degenerate.errors, "zero length")


# 6
def test_model_without_supports_is_error():
    columns = [Column(f"U{i}", x, y, storey_name="L1") for i, (x, y) in enumerate(CORNERS)]
    model = build_analytical_model(columns, [GROUND, UPPER], GRIDS)
    assert model.supports == []
    assert "No supports — structure is unrestrained" in model.errors


# 7
def test_default_section_warning():
    columns = [Column(f"C{i}", x, y, section_name=None) for i, (x, y) in enumerate(CORNERS)]
    model = build_analytical_model(columns, [GROUND], GRIDS)
    assert _has(model.warnings, "engineer must verify")
    assert all(e.section_name == "300x300RC" for e in model.elements)


# 8
def test_office_room_gives_ll_case_of_3_kn_m2():
    model = _frame()
    cases, combos = generate_default_loads(model, [Room(RoomType.OFFICE, (2.5, 2.0))], GROUND)
    by_name = {c.name: c for c in cases}
    assert set(by_name) == {"SW", "DL", "LL"}
    assert by_name["LL"].area_load_kn_m2 == 3.0
    assert by_name["DL"].area_load_kn_m2 == 1.0
    # one 5m x 4m bay: tributary width = 4/2 = 2m on each edge beam -> 3.0 x 2.0 = 6.0 kN/m
    ll_loads = by_name["LL"].loads
    assert len(ll_loads) == 2
    assert all(math.isclose(abs(load.w_start), 6.0) and load.direction == "Fy" for load in ll_loads)
    assert [c.name for c in combos] == ["ULS_1", "ULS_2", "SLS_1"]
    assert combos[0].factors == {"SW": 1.35, "DL": 1.35, "LL": 1.5}
    assert combos[1].factors["LL"] == 1.0


# 9
def test_all_load_cases_marked_preliminary():
    model = _frame()
    for rooms in ([], [Room(RoomType.BEDROOM, (2.5, 2.0))], [Room(RoomType.OFFICE, (2.5, 2.0))]):
        cases, _ = generate_default_loads(model, rooms, GROUND)
        assert len(cases) == 3
        for case in cases:
            assert "PRELIMINARY LOAD" in case.description
            assert case.is_preliminary is True


# 10
def test_analysis_model_is_json_serialisable():
    model = _frame()
    payload = json.loads(json.dumps(model.to_dict()))
    assert len(payload["nodes"]) == 8
    assert len(payload["elements"]) == 6
    assert payload["elements"][0]["local_x_axis"] == [0.0, 0.0, 1.0]
    assert payload["errors"] == []
    assert set(payload["canonical_map"].values()) == {"C0", "C1", "C2", "C3", "B1", "B2"}


if __name__ == "__main__":
    failures = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("PASS", name)
            except Exception as exc:  # noqa: BLE001
                failures += 1
                print("FAIL", name, repr(exc))
    raise SystemExit(1 if failures else 0)
