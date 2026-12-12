import pytest

from bim.elevation import generate_elevation
from bim.elevation_service import build_view, generate_default_elevations


def wall(i, start, end, **kw):
    return {"type": "wall", "id": i, "level_id": "L0", "start": start, "end": end,
            "thickness_mm": 200, "height_mm": 3000, **kw}


def window(i, host, **kw):
    return {"type": "window", "id": i, "host_wall_id": host, "offset_mm": 2000,
            "width_mm": 1200, "height_mm": 1200, "sill_mm": 900, **kw}


def model():
    return [
        {"type": "level", "id": "L0", "name": "Ground Floor", "elevation_mm": 0},
        {"type": "level", "id": "L1", "name": "First Floor", "elevation_mm": 3000},
        wall("S", [0, 0], [10000, 0]), wall("N", [0, 8000], [10000, 8000]),
        wall("W", [100, 100], [100, 7900]), wall("E", [9900, 100], [9900, 7900]),
        window("win-south", "S"), window("win-north", "N", offset_mm=5000),
    ]


class Repo:
    def __init__(self, entities):
        self.entities, self.views = entities, {}

    def load_entities(self, project_id):
        return self.entities

    def upsert_view(self, project_id, view_id, view_type, name, data):
        self.views[(project_id, view_id)] = (view_type, name, data)


def lines(result, role):
    return [e for e in result["elevation_entities"] if e["type"] == "LINE" and e["role"] == role]


@pytest.mark.parametrize("deg,visible", [(0, "win-south"), (180, "win-north")])
def test_projects_only_the_facing_wall(deg, visible):
    # 0 deg looks north, so it sees the south-facing face of wall S.
    assert [o["id"] for o in generate_elevation(model(), deg)["openings"]] == [visible]


def test_hidden_geometry_adds_no_lines():
    r = generate_elevation(model(), 0)
    assert len(lines(r, "silhouette")) == 4          # one clean 10 x 3 m rectangle
    assert len(lines(r, "inner")) == 4               # the one visible window
    assert {e["lineweight"] for e in lines(r, "silhouette")} == {35}
    assert {e["lineweight"] for e in lines(r, "inner")} == {18}


def test_nearer_wall_occludes_opening():
    m = model() + [wall("screen", [0, -2000], [10000, -2000])]
    assert generate_elevation(m, 0)["openings"] == []


def test_opening_position_and_heights():
    o = generate_elevation(model(), 0)["openings"][0]
    assert (o["x0_mm"], o["x1_mm"], o["sill_mm"], o["head_mm"]) == (2000, 3200, 900, 2100)


def test_storey_lines():
    roof = {"type": "roof", "id": "R", "faces": [
        [[0, -100, 3000], [10000, -100, 3000], [10000, 4000, 4500], [0, 4000, 4500]]]}
    r = generate_elevation(model() + [roof], 0)
    assert [s["y_mm"] for s in r["storey_lines"]] == [0, 3000, 4500]
    assert r["storey_lines"][1]["label"] == "FIRST FLOOR FFL +3.000"
    assert {e["start"][1] for e in lines(r, "storey")} == {0, 3000, 4500}
    assert {e["linetype"] for e in lines(r, "storey")} == {"DASHED"}
    assert max(e["end"][1] for e in lines(r, "silhouette")) == 4500


def test_hatch_stays_out_of_openings():
    m = model()
    m[2]["finish"] = "brick"
    hatch = lines(generate_elevation(m, 0), "hatch")
    assert hatch
    for e in hatch:
        mid_x = (e["start"][0] + e["end"][0]) / 2
        assert not (2000 < mid_x < 3200 and 900 < e["start"][1] < 2100)


def test_custom_angle_and_layer():
    r = generate_elevation(model(), 45)
    assert {e["layer"] for e in r["elevation_entities"]} == {"ELEVATION_45"}
    assert lines(r, "silhouette")


def test_bad_opening_rejected():
    with pytest.raises(ValueError):
        generate_elevation(model() + [window("bad", "S", offset_mm=9500)], 0)


def test_import_stores_four_views():
    repo = Repo(model())
    assert generate_default_elevations(repo, "p1") == {}
    assert sorted(name for _, name, _ in repo.views.values()) == [
        "EAST ELEVATION", "NORTH ELEVATION", "SOUTH ELEVATION", "WEST ELEVATION"]
    assert {t for t, _, _ in repo.views.values()} == {"elevation"}


def test_empty_model_is_not_stored():
    repo = Repo([])
    with pytest.raises(LookupError):
        build_view(repo, "p1", "x", 0)
    assert repo.views == {}
