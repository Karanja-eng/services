"""Tests for qs.boq_generator (NRM2 BOQ). cad_intelligence models are stubbed."""

from __future__ import annotations

import sys
from enum import Enum
from pathlib import Path
from types import SimpleNamespace

import pytest
from pydantic import BaseModel, ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from qs.boq_generator import (  # noqa: E402
    BOQ,
    CODE_DOOR,
    CODE_DOOR_FRAME,
    CODE_FLOOR_FINISH,
    CODE_MEP_ELECTRICAL,
    CODE_MEP_MECHANICAL,
    CODE_MEP_PLUMBING,
    CODE_MEP_UNCLASSIFIED,
    CODE_SCREED,
    CODE_SLAB,
    CODE_WALL_CONCRETE,
    CODE_WALL_MASONRY,
    CODE_WINDOW,
    ELECTRICAL_RATES_KES,
    MECHANICAL_ALLOWANCES_KES,
    PLUMBING_RATES_KES,
    RATES_KES,
    BOQGenerator,
    BOQItem,
)

# --------------------------------------------------------------------------
# Stub cad_intelligence models
# --------------------------------------------------------------------------


class Room(BaseModel):
    id: str
    name: str = ""
    storey_id: str = "L0"
    polygon: list[tuple[float, float]]
    area: float | None = None


class ApertureType(str, Enum):
    DOOR = "DOOR"
    WINDOW = "WINDOW"


class Aperture(BaseModel):
    id: str
    type: ApertureType
    width: float
    height: float
    storey_id: str = "L0"
    is_external: bool = True


class MEPEntity(BaseModel):
    id: str
    type: str
    discipline: str | None = None
    count: float = 1


class MEPModel(BaseModel):
    entities: list[MEPEntity] = []


class Storey(BaseModel):
    id: str
    elevation: float | None = None
    height: float | None = None


class StoreyStack(BaseModel):
    storeys: list[Storey]


def rect(x: float, y: float, w: float, h: float) -> list[tuple[float, float]]:
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]


def room(rid="R1", w=5.0, h=4.0, x=0.0, y=0.0, storey="L0", **kw) -> Room:
    return Room(id=rid, polygon=rect(x, y, w, h), storey_id=storey, **kw)


def door(aid="D1", w=0.9, h=2.1, **kw) -> Aperture:
    return Aperture(id=aid, type=ApertureType.DOOR, width=w, height=h, **kw)


def window(aid="W1", w=1.2, h=1.2, **kw) -> Aperture:
    return Aperture(id=aid, type=ApertureType.WINDOW, width=w, height=h, **kw)


def gen(**kw) -> BOQGenerator:
    return BOQGenerator(**kw)


def run(rooms=(), apertures=(), mep=None, stack=None, **kw) -> BOQ:
    return gen(**kw).generate("P1", list(rooms), list(apertures), mep, stack)


# --------------------------------------------------------------------------
# Basics & models
# --------------------------------------------------------------------------


def test_empty_inputs_give_empty_boq():
    boq = run()
    assert boq.project_id == "P1"
    assert boq.items == []
    assert boq.total_cost_estimate is None


def test_none_inputs_accepted():
    boq = BOQGenerator().generate("P2", None, None, None, None)
    assert boq.items == []


def test_boqitem_rejects_negative_quantity():
    with pytest.raises(ValidationError):
        BOQItem(nrm2_code="x", description="d", unit="m", quantity=-1, source="s", confidence=0.5)


def test_boqitem_rejects_confidence_out_of_range():
    with pytest.raises(ValidationError):
        BOQItem(nrm2_code="x", description="d", unit="m", quantity=1, source="s", confidence=1.5)


def test_boqitem_rejects_unknown_unit():
    with pytest.raises(ValidationError):
        BOQItem(nrm2_code="x", description="d", unit="kg", quantity=1, source="s", confidence=0.5)


def test_invalid_wall_material_raises():
    with pytest.raises(ValueError):
        BOQGenerator(wall_material="timber")  # type: ignore[arg-type]


def test_invalid_perimeter_mode_raises():
    with pytest.raises(ValueError):
        BOQGenerator(wall_perimeter_mode="some")  # type: ignore[arg-type]


def test_all_items_have_valid_confidence_and_amounts():
    mep = MEPModel(entities=[MEPEntity(id="e1", type="SOCKET")])
    boq = run([room()], [door(), window()], mep)
    assert boq.items
    for it in boq.items:
        assert 0 <= it.confidence <= 1
        assert it.amount_kes == pytest.approx(it.quantity * it.rate_kes, abs=0.01)


# --------------------------------------------------------------------------
# Walls
# --------------------------------------------------------------------------


def test_masonry_wall_volume_single_room():
    boq = run([room()])
    (wall,) = boq.by_code(CODE_WALL_MASONRY)
    assert wall.unit == "m3"
    assert wall.quantity == pytest.approx(18 * 3.0 * 0.2)  # 10.8
    assert wall.source == "storey:L0"


def test_concrete_wall_code():
    boq = run([room()], wall_material="concrete")
    assert boq.by_code(CODE_WALL_CONCRETE)
    assert not boq.by_code(CODE_WALL_MASONRY)
    assert boq.quantity_for(CODE_WALL_CONCRETE) == pytest.approx(10.8)


def test_shared_edge_between_rooms_is_not_external():
    boq = run([room("A", 4, 4, 0), room("B", 4, 4, 4)])
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(24 * 3 * 0.2)  # 14.4


def test_all_edges_mode_counts_every_perimeter():
    boq = run([room("A", 4, 4, 0), room("B", 4, 4, 4)], wall_perimeter_mode="all")
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(32 * 3 * 0.2)  # 19.2


def test_closed_polygon_not_double_counted():
    r = Room(id="R", polygon=rect(0, 0, 5, 4) + [(0, 0)])
    assert run([r]).quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8)


def test_window_over_threshold_deducted():
    boq = run([room()], [window(w=1.2, h=1.2)])
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8 - 1.44 * 0.2)


def test_door_over_threshold_deducted():
    boq = run([room()], [door()])
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8 - 1.89 * 0.2)


def test_door_and_window_deductions_combine():
    boq = run([room()], [door(), window()])
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8 - (1.89 + 1.44) * 0.2)


def test_opening_at_or_below_threshold_not_deducted():
    boq = run([room()], [window("W1", 0.5, 1.0), window("W2", 0.4, 1.0)])
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8)


def test_internal_aperture_not_deducted_but_counted():
    boq = run([room()], [door(is_external=False)])
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8)
    assert len(boq.by_code(CODE_DOOR)) == 1


def test_deduction_clamped_to_zero_wall():
    boq = run([room("R", 1, 1)], [window(w=5, h=5)])
    assert boq.quantity_for(CODE_WALL_MASONRY) == 0


def test_deduction_only_applies_to_same_storey():
    boq = run([room(storey="L0")], [window(storey_id="L1")])
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8)


def test_default_storey_height_is_3m():
    assert run([room()], stack=None).quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8)


def test_storey_height_from_elevations():
    stack = StoreyStack(storeys=[Storey(id="L0", elevation=0.0), Storey(id="L1", elevation=3.5)])
    boq = run([room(storey="L0")], stack=stack)
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(18 * 3.5 * 0.2)


def test_storey_stack_order_irrelevant():
    stack = StoreyStack(storeys=[Storey(id="L1", elevation=3.5), Storey(id="L0", elevation=0.0)])
    boq = run([room(storey="L0")], stack=stack)
    assert boq.quantity_for(CODE_WALL_MASONRY) == pytest.approx(12.6)


def test_top_storey_uses_default_or_explicit_height():
    stack = StoreyStack(storeys=[Storey(id="L0", elevation=0.0), Storey(id="L1", elevation=3.5)])
    assert run([room(storey="L1")], stack=stack).quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.8)
    stack2 = StoreyStack(
        storeys=[Storey(id="L0", elevation=0.0), Storey(id="L1", elevation=3.5, height=2.8)]
    )
    assert run([room(storey="L1")], stack=stack2).quantity_for(CODE_WALL_MASONRY) == pytest.approx(10.08)


def test_multi_storey_gives_one_wall_item_per_storey():
    boq = run([room("A", storey="L0"), room("B", storey="L1")])
    walls = boq.by_code(CODE_WALL_MASONRY)
    assert [w.source for w in walls] == ["storey:L0", "storey:L1"]


def test_wall_confidence_higher_with_stack_elevations():
    stack = StoreyStack(storeys=[Storey(id="L0", elevation=0.0), Storey(id="L1", elevation=3.0)])
    with_stack = run([room()], stack=stack).by_code(CODE_WALL_MASONRY)[0].confidence
    without = run([room()]).by_code(CODE_WALL_MASONRY)[0].confidence
    assert with_stack > without


def test_room_without_polygon_gives_no_walls():
    r = Room(id="X", polygon=[])
    assert run([r]).items == []


# --------------------------------------------------------------------------
# Floors
# --------------------------------------------------------------------------


def test_floor_layer_quantities():
    boq = run([room("R1", 4, 5)])  # 20 m2
    assert boq.quantity_for(CODE_SCREED) == pytest.approx(1.0)
    assert boq.quantity_for(CODE_FLOOR_FINISH) == pytest.approx(20.0)
    assert boq.quantity_for(CODE_SLAB) == pytest.approx(3.0)


def test_floor_layer_units():
    boq = run([room()])
    assert boq.by_code(CODE_SCREED)[0].unit == "m3"
    assert boq.by_code(CODE_FLOOR_FINISH)[0].unit == "m2"
    assert boq.by_code(CODE_SLAB)[0].unit == "m3"


def test_floor_layering_order_and_source():
    boq = run([room("R7")])
    floor = [i for i in boq.items if i.source == "room:R7"]
    assert [i.nrm2_code for i in floor] == [CODE_SLAB, CODE_SCREED, CODE_FLOOR_FINISH]


def test_stated_room_area_overrides_polygon():
    boq = run([room("R1", 4, 5, area=25.0)])
    assert boq.quantity_for(CODE_FLOOR_FINISH) == pytest.approx(25.0)


def test_floors_sum_across_rooms():
    boq = run([room("A", 4, 5), room("B", 3, 3, x=10)])
    assert boq.quantity_for(CODE_FLOOR_FINISH) == pytest.approx(29.0)
    assert len(boq.by_code(CODE_SLAB)) == 2


def test_zero_area_room_has_no_floor_items():
    boq = run([Room(id="Z", polygon=[])])
    assert not boq.by_code(CODE_SLAB)


def test_polygon_points_as_objects_and_dicts():
    pts = [SimpleNamespace(x=0, y=0), SimpleNamespace(x=4, y=0), SimpleNamespace(x=4, y=5), SimpleNamespace(x=0, y=5)]
    r = SimpleNamespace(id="O", polygon=pts)
    assert run([r]).quantity_for(CODE_FLOOR_FINISH) == pytest.approx(20.0)
    r2 = SimpleNamespace(id="D", polygon=[{"x": 0, "y": 0}, {"x": 2, "y": 0}, {"x": 2, "y": 2}, {"x": 0, "y": 2}])
    assert run([r2]).quantity_for(CODE_FLOOR_FINISH) == pytest.approx(4.0)


# --------------------------------------------------------------------------
# Doors & windows
# --------------------------------------------------------------------------


def test_door_count_one_item_per_door():
    boq = run(apertures=[door("D1"), door("D2"), door("D3")])
    doors = boq.by_code(CODE_DOOR)
    assert len(doors) == 3
    assert all(d.unit == "nr" and d.quantity == 1 for d in doors)


def test_door_frame_is_opening_perimeter():
    boq = run(apertures=[door(w=0.9, h=2.1)])
    (frame,) = boq.by_code(CODE_DOOR_FRAME)
    assert frame.unit == "m"
    assert frame.quantity == pytest.approx(6.0)
    assert frame.source == "aperture:D1"


def test_window_count_and_code():
    boq = run(apertures=[window("W1"), window("W2")])
    wins = boq.by_code(CODE_WINDOW)
    assert len(wins) == 2
    assert all(w.unit == "nr" and w.quantity == 1 for w in wins)
    assert not boq.by_code(CODE_DOOR_FRAME)


def test_mixed_aperture_counts():
    boq = run(apertures=[door("D1"), door("D2"), window("W1")])
    assert len(boq.by_code(CODE_DOOR)) == 2
    assert len(boq.by_code(CODE_WINDOW)) == 1


def test_aperture_type_string_case_insensitive():
    aps = [SimpleNamespace(id="a", type="door", width=1.0, height=2.0),
           SimpleNamespace(id="b", type="Window", width=1.0, height=1.0)]
    boq = run(apertures=aps)
    assert len(boq.by_code(CODE_DOOR)) == 1
    assert len(boq.by_code(CODE_WINDOW)) == 1


def test_unknown_aperture_type_ignored():
    boq = run(apertures=[SimpleNamespace(id="x", type="OPENING", width=1.0, height=1.0)])
    assert boq.items == []


def test_door_pricing():
    boq = run(apertures=[door()])
    assert boq.by_code(CODE_DOOR)[0].amount_kes == pytest.approx(RATES_KES[CODE_DOOR])
    assert boq.by_code(CODE_DOOR_FRAME)[0].amount_kes == pytest.approx(6.0 * RATES_KES[CODE_DOOR_FRAME])


# --------------------------------------------------------------------------
# MEP
# --------------------------------------------------------------------------


def mep(*specs) -> MEPModel:
    return MEPModel(entities=[MEPEntity(id=f"e{i}", type=t, **kw) for i, (t, kw) in enumerate(specs)])


def test_electrical_entities_aggregated_by_type():
    boq = run(mep=mep(*[("SOCKET", {})] * 5, ("SWITCH", {})))
    items = {i.source: i for i in boq.by_code(CODE_MEP_ELECTRICAL)}
    sock = items["mep:electrical:SOCKET"]
    assert sock.quantity == 5 and sock.unit == "nr"
    assert sock.rate_kes == ELECTRICAL_RATES_KES["SOCKET"]
    assert sock.amount_kes == pytest.approx(5 * ELECTRICAL_RATES_KES["SOCKET"])
    assert items["mep:electrical:SWITCH"].quantity == 1


def test_plumbing_fixtures_priced():
    boq = run(mep=mep(("WC", {}), ("WC", {}), ("basin", {})))
    items = {i.source: i for i in boq.by_code(CODE_MEP_PLUMBING)}
    assert items["mep:plumbing:WC"].amount_kes == pytest.approx(2 * PLUMBING_RATES_KES["WC"])
    assert items["mep:plumbing:BASIN"].quantity == 1


def test_mep_aliases_resolved():
    boq = run(mep=mep(("Socket Outlet", {}), ("water-closet", {})))
    assert boq.by_code(CODE_MEP_ELECTRICAL)[0].source == "mep:electrical:SOCKET"
    assert boq.by_code(CODE_MEP_PLUMBING)[0].source == "mep:plumbing:WC"


def test_mechanical_lump_sum_per_unit():
    boq = run(mep=mep(("AHU", {}), ("FCU", {}), ("FCU", {})))
    mech = boq.by_code(CODE_MEP_MECHANICAL)
    assert len(mech) == 3
    assert all(m.unit == "sum" and m.quantity == 1 for m in mech)
    assert sorted(m.amount_kes for m in mech) == sorted(
        [MECHANICAL_ALLOWANCES_KES["AHU"]] + [MECHANICAL_ALLOWANCES_KES["FCU"]] * 2
    )


def test_mep_entity_count_attribute():
    boq = run(mep=mep(("SOCKET", {"count": 4})))
    assert boq.by_code(CODE_MEP_ELECTRICAL)[0].quantity == 4


def test_unknown_mep_type_unpriced_and_excluded_from_total():
    boq = run(mep=mep(("ROBOT", {}), ("SOCKET", {})))
    unk = boq.by_code(CODE_MEP_UNCLASSIFIED)[0]
    assert unk.rate_kes is None and unk.amount_kes is None
    assert boq.total_cost_estimate == pytest.approx(ELECTRICAL_RATES_KES["SOCKET"])


def test_unknown_type_uses_discipline_code():
    boq = run(mep=mep(("GIZMO", {"discipline": "Electrical"})))
    item = boq.by_code(CODE_MEP_ELECTRICAL)[0]
    assert item.rate_kes is None


def test_mep_none_is_fine():
    assert run([room()], mep=None).by_code(CODE_MEP_ELECTRICAL) == []


# --------------------------------------------------------------------------
# Rates & totals
# --------------------------------------------------------------------------


def test_total_equals_sum_of_amounts():
    boq = run([room()], [door(), window()], mep(("SOCKET", {}), ("AHU", {})))
    assert boq.total_cost_estimate == pytest.approx(sum(i.amount_kes for i in boq.items), abs=0.01)
    assert boq.total_cost_estimate > 0


def test_rate_override():
    boq = run([room("R1", 4, 5)], rates={CODE_SCREED: 100.0})
    scr = boq.by_code(CODE_SCREED)[0]
    assert scr.rate_kes == 100.0
    assert scr.amount_kes == pytest.approx(100.0)  # 1.0 m3


def test_none_rate_gives_no_amount():
    boq = run(apertures=[door()], rates={CODE_DOOR: None})
    d = boq.by_code(CODE_DOOR)[0]
    assert d.rate_kes is None and d.amount_kes is None


def test_mep_rate_override():
    boq = run(mep=mep(("SOCKET", {})), mep_rates={"ELECTRICAL": {"socket": 1000.0}})
    assert boq.by_code(CODE_MEP_ELECTRICAL)[0].amount_kes == 1000.0


def test_default_rates_table_not_mutated_by_overrides():
    before = dict(RATES_KES)
    run([room()], rates={CODE_SCREED: 1.0})
    assert RATES_KES == before


def test_source_traces_driving_entity():
    boq = run([room("R9")], [window("W9")])
    assert {i.source for i in boq.items if i.nrm2_code == CODE_WINDOW} == {"aperture:W9"}
    assert all(i.source == "room:R9" for i in boq.items if i.nrm2_code in (CODE_SLAB, CODE_SCREED, CODE_FLOOR_FINISH))
