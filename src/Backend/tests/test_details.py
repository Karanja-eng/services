import pytest
from pydantic import ValidationError

from bim.details import service
from bim.details.models import (AnnotateDetailRequest, BoundingBox, CreateDetailRequest,
                                    Entity)
from bim.details.repository import InMemoryDetailRepository

REGION = BoundingBox(min_x=1000, min_y=1000, max_x=2000, max_y=1800)


def line(ident, a, b, **kw):
    return Entity(id=ident, kind="line", points=[a, b], **kw)


def bar(ident="bar", **props):
    return Entity(id=ident, kind="circle", points=[(1500, 1400)], radius=8,
                  category="rebar", properties=props)


def repo_with(*entities):
    return InMemoryDetailRepository({("p1", "plan"): list(entities)})


def create(repo, scale=10, region=REGION, view="plan"):
    return service.create_detail(CreateDetailRequest(
        project_id="p1", source_view_id=view, region=region, scale=scale), repo)


def annotate(*entities):
    repo = repo_with(bar())
    detail_id = create(repo).detail_id
    return service.annotate_detail(
        AnnotateDetailRequest(detail_id=detail_id, entities=list(entities)), repo)


def test_only_entities_in_region_and_coordinates_scaled():
    out = create(repo_with(line("in", (1100, 1200), (1600, 1200)),
                           line("out", (0, 0), (500, 0))))
    assert [e.id for e in out.entities] == ["in"]
    assert out.entities[0].points == [(10, 20), (60, 20)]
    assert out.number == 1


def test_crossing_line_is_cropped_and_dimension_flagged():
    out = create(repo_with(line("x", (0, 1400), (5000, 1400))), scale=20)
    assert out.entities[0].points == [(0, 20), (50, 20)]
    assert out.dimensions[0].value_mm == 1000
    assert out.dimensions[0].cut_by_region


def test_uncut_overall_dimensions():
    wall = Entity(id="w", kind="polyline", closed=True, category="wall",
                  material_type="concrete_block",
                  points=[(1100, 1100), (1700, 1100), (1700, 1300), (1100, 1300)])
    out = create(repo_with(wall))
    assert [(d.value_mm, d.cut_by_region) for d in out.dimensions] == [(600, False), (200, False)]
    assert [n.text for n in out.leader_notes] == ["CONCRETE BLOCK"]
    assert "CONCRETE BLOCK" in out.label_suggestions


def test_path_that_re_enters_is_split():
    path = Entity(id="p", kind="polyline",
                  points=[(1100, 1200), (2500, 1200), (2500, 1500), (1100, 1500)])
    assert [e.id for e in create(repo_with(path)).entities] == ["p#1", "p#2"]


def test_circle_radius_scaled():
    assert create(repo_with(bar()), scale=5).entities[0].radius == pytest.approx(1.6)


def test_errors():
    with pytest.raises(service.NotFound):
        create(repo_with(bar()), view="missing")
    repo = repo_with(line("out", (0, 0), (1, 1)))
    with pytest.raises(service.EmptyRegion):
        create(repo)
    assert repo.details == {}
    with pytest.raises(ValidationError):
        BoundingBox(min_x=1, min_y=1, max_x=1, max_y=5)
    with pytest.raises(ValidationError):
        create(repo, scale=7)
    with pytest.raises(service.NotFound):
        service.annotate_detail(AnnotateDetailRequest(detail_id="nope", entities=[]), repo)


def test_rebar_without_data_uses_y_default_and_warns():
    out = annotate(bar())
    assert out.annotations[0].text == "Y16-200 B.W."
    assert any("default" in w for w in out.warnings)


@pytest.mark.parametrize("props,text", [
    ({"grade": "Y", "diameter_mm": 12, "spacing_mm": 150}, "Y12-150"),
    ({"grade": "R", "diameter_mm": 8, "spacing_mm": 200}, "R8-200"),
    ({"grade": "Y", "diameter_mm": 16, "count": 4}, "4Y16"),
])
def test_rebar_uses_model_data(props, text):
    assert [n.text for n in annotate(bar(**props)).annotations] == [text]


def test_partial_bar_data_is_not_guessed():
    out = annotate(bar(grade="Y", diameter_mm=12))
    assert out.annotations == [] and out.warnings


def test_wall_and_dpc_rules():
    wall = line("w", (0, 0), (10, 0), category="wall",
                properties={"insulation": True, "thickness_mm": 200})
    dpc = line("d", (0, 1), (10, 1), layer="A-DPC")
    out = annotate(wall, dpc)
    assert [n.text for n in out.annotations] == [
        "150mm dense concrete block", "DPC SHEET (BITUMINOUS)"]
    assert any("conflicts" in w for w in out.warnings)
