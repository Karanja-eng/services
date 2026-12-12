import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers.check_model import router
from api.schemas.model_check import BIMModel, CheckerRules
from api.services.model_checker import run_model_check
from api.services.model_repository import JsonModelRepository, get_model_repository


def rect(x, y, w, h):
    return [(x, y), (x + w, y), (x + w, y + h), (x, y + h)]


def element(eid, category, footprint, z=0, height=3000, **extra):
    return dict(id=eid, category=category, footprint=footprint, base_z_mm=z,
                height_mm=height, **extra)


def check(rules=None, **parts):
    return run_model_check(BIMModel(project_id="p1", **parts), rules)


def found(result, rule):
    return [f for f in result.errors + result.warnings if f.rule == rule]


def column(eid, x=0, **extra):
    return element(eid, "column", rect(x, 0, 300, 300), **extra)


def beam(span, d, support):
    return element("B1", "beam", rect(0, 0, span, 250), z=2700, height=300,
                   design=dict(span_mm=span, effective_depth_mm=d, support=support,
                               cover_mm=25, exposure="internal"))


# --- the three acceptance cases -------------------------------------------

def test_two_columns_at_same_coordinate_is_hard_clash():
    result = check(elements=[column("C1"), column("C2")])
    [hard] = [f for f in result.errors if f.type == "HARD"]
    assert (hard.entity_a, hard.entity_b) == ("C1", "C2")
    assert hard.overlap_volume_m3 == pytest.approx(0.27)
    assert [f.type for f in result.warnings if f.rule == "duplicate"] == ["DUPLICATE"]


def test_bedroom_of_8m2_is_below_minimum():
    result = check(rooms=[dict(id="R1", room_type="bedroom", polygon=rect(0, 0, 4000, 2000),
                               ceiling_height_mm=2700)])
    [error] = found(result, "room_area")
    assert error.severity == "error"
    assert "below 9m² minimum" in error.message


def test_beam_ratio_30_warns_against_26():
    [warning] = found(check(elements=[beam(7500, 250, "continuous")]), "beam_span_depth")
    assert warning.severity == "warning"
    assert "exceeds BS8110 span/depth 26" in warning.message


# --- clashes ---------------------------------------------------------------

def test_beam_framing_into_column_is_not_a_clash():
    result = check(elements=[column("C1"),
                             element("B1", "beam", rect(150, 0, 4000, 300), z=2500, height=500)])
    assert result.total_clashes == 0


def test_column_inside_wall_is_hard():
    result = check(elements=[column("C1"), element("W1", "wall", rect(-1000, 50, 4000, 200))])
    assert [f.type for f in result.errors if f.rule == "solid_overlap"] == ["HARD"]


def test_hosted_door_is_ignored():
    result = check(elements=[element("W1", "wall", rect(0, 0, 4000, 200)),
                             element("D1", "door", rect(500, 0, 900, 200), height=2100, host_id="W1")])
    assert result.total_clashes == 0


@pytest.mark.parametrize("service,host", [("pipe", "beam"), ("conduit", "column"), ("duct", "beam")])
def test_service_through_frame_is_error(service, host):
    result = check(elements=[element("S", host, rect(0, 0, 300, 300)),
                             element("M", service, rect(100, -500, 50, 1500), z=1000, height=50)])
    [finding] = [f for f in result.errors if f.type == "MEP"]
    assert finding.rule == f"{service}_through_{host}"


@pytest.mark.parametrize("gap,rule", [(30, "soft_clearance"), (100, "duct_clearance"), (150, None)])
def test_duct_clearance_bands(gap, rule):
    result = check(elements=[element("B", "beam", rect(0, 0, 4000, 300), z=2700, height=300),
                             element("D", "duct", rect(0, 0, 4000, 300), z=2400 - gap, height=300)])
    assert [f.rule for f in result.warnings if f.type in ("SOFT", "MEP")] == ([rule] if rule else [])


def test_sleeved_wall_penetration_is_allowed():
    result = check(elements=[element("W1", "wall", rect(0, 0, 4000, 200)),
                             element("P1", "pipe", rect(1000, -300, 100, 800), z=1000, height=100,
                                     penetrates=["W1"])])
    assert result.total_clashes == 0


# --- structure -------------------------------------------------------------

def test_simply_supported_limit_is_20_and_overridable():
    assert found(check(elements=[beam(5750, 250, "simply_supported")]), "beam_span_depth")
    relaxed = CheckerRules(span_depth_simply_supported=26)
    assert not found(check(relaxed, elements=[beam(5750, 250, "simply_supported")]), "beam_span_depth")


@pytest.mark.parametrize("braced,height,fails", [(True, 4500, False), (True, 4800, True),
                                                 (False, 2500, False), (False, 3000, True)])
def test_column_slenderness(braced, height, fails):
    result = check(elements=[column("C1", height=height, design=dict(braced=braced))])
    assert bool(found(result, "column_slenderness")) is fails


@pytest.mark.parametrize("category,design,fails", [
    ("slab", dict(cover_mm=20, exposure="internal"), True),
    ("slab", dict(cover_mm=25, exposure="internal"), False),
    ("slab", dict(cover_mm=35, exposure="external"), True),
    ("foundation", dict(cover_mm=50), False),
    ("foundation", dict(cover_mm=50, cast_against="earth"), True),
])
def test_cover(category, design, fails):
    result = check(elements=[element("E", category, rect(0, 0, 1000, 1000), design=design)])
    assert bool(found(result, "rebar_cover")) is fails


def test_undesigned_member_is_flagged():
    [flag] = found(check(elements=[column("C1")]), "not_designed")
    assert flag.message.startswith("REQUIRES STRUCTURAL DESIGN")


# --- building code ---------------------------------------------------------

def test_stair_and_ceiling_limits():
    result = check(stairs=[dict(id="S1", riser_mm=230, going_mm=200, width_mm=800)],
                   rooms=[dict(id="R1", room_type="living_room", polygon=rect(0, 0, 4000, 4000),
                               ceiling_height_mm=2300)])
    assert {f.rule for f in result.errors} == {"stair_riser", "stair_going", "stair_width",
                                               "ceiling_height"}


def test_accessible_entrance():
    assert found(check(entrances=[dict(id="E1", threshold_height_mm=150)]), "accessible_entrance")
    assert not found(check(entrances=[dict(id="E1", ramp_gradient=1 / 12)]), "accessible_entrance")


def site(width=20000, depth=30000):
    p = rect(0, 0, width, depth)
    kinds = ["front", "side", "rear", "side"]
    return dict(edges=[dict(kind=k, start=p[i], end=p[(i + 1) % 4]) for i, k in enumerate(kinds)])


def test_front_setback():
    result = check(site=site(), elements=[element("W1", "wall", rect(3000, 3000, 8000, 200))])
    [error] = result.errors
    assert error.message == "Front setback 3.00 m is below 4.5 m minimum"


def test_building_outside_plot():
    result = check(site=site(), elements=[element("W1", "wall", rect(40000, 5000, 8000, 200))])
    assert found(result, "outside_plot")


# --- scoring ---------------------------------------------------------------

def test_empty_model_scores_zero():
    result = check()
    assert result.compliance_score == 0 and result.not_checked


def test_one_error_never_scores_green():
    walls = [element(f"W{i}", "wall", rect(i * 1000, 0, 500, 200)) for i in range(100)]
    result = check(elements=walls + [column("C1", x=200_000), column("C2", x=200_000)])
    assert result.compliance_score == 84


def test_fully_checked_clean_model_scores_100():
    result = check(
        site=site(),
        elements=[element("W1", "wall", rect(5000, 8000, 8000, 200))],
        rooms=[dict(id="R1", room_type="bedroom", polygon=rect(0, 0, 3000, 3000),
                    ceiling_height_mm=2400)],
        stairs=[dict(id="S1", riser_mm=220, going_mm=220, width_mm=900)],
        entrances=[dict(id="E1", threshold_height_mm=0)],
    )
    assert (result.compliance_score, result.not_checked) == (100, [])


# --- HTTP ------------------------------------------------------------------

@pytest.fixture
def client(tmp_path):
    model = BIMModel(project_id="demo", elements=[column("C1"), column("C2")])
    (tmp_path / "demo.json").write_text(model.model_dump_json())
    (tmp_path / "broken.json").write_text('{"project_id": "broken", "elements": [{}]}')
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_model_repository] = lambda: JsonModelRepository(tmp_path)
    return TestClient(app)


def test_route_returns_report(client):
    response = client.post("/api/bim/check-model", json={"project_id": "demo"})
    assert response.status_code == 200
    body = response.json()
    assert body["total_clashes"] == 2
    assert body["summary"].startswith("1 hard clash, ")


@pytest.mark.parametrize("project_id,status", [("nope", 404), ("../etc", 422), ("broken", 422)])
def test_route_errors(client, project_id, status):
    assert client.post("/api/bim/check-model", json={"project_id": project_id}).status_code == status
