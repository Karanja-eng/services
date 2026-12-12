import io

import ezdxf
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers.place_block import get_registry, get_repository, router
from api.services.bim_block_registry import BIMBlockRegistry, GeneratedBlock, GeneratorNotBound
from Cad_Generator.engineering_system.core.text_scaling import model_text_height
from label_guard import LabelMismatchError

EXPECTED = {"wall", "beam", "column", "slab", "stair", "roof", "water_tank", "septic_tank",
            "inspection_chamber", "soak_pit", "manhole", "v_drain", "pavement_section",
            "door", "window"}


def stub_beam(params):
    """Test double, NOT the Cad_Generator beam."""
    doc = ezdxf.new("R2010")
    doc.modelspace().add_line((0, 0), (3000, 0))
    return GeneratedBlock(doc, params["label"])


class Repo:
    def __init__(self):
        self.entities, self.files = [], {}

    def storey_exists(self, project_id, storey_id):
        return (project_id, storey_id) == ("p1", "s1")

    def add_block(self, entity, dxf):
        self.entities.append(entity)
        self.files[entity.entity_id] = dxf

    def get_dxf(self, entity_id):
        return self.files.get(entity_id)


@pytest.fixture
def blocks():
    registry = BIMBlockRegistry()
    registry.bind("beam", stub_beam)
    return registry


@pytest.fixture
def api(blocks):
    app, repo = FastAPI(), Repo()
    app.include_router(router)
    app.dependency_overrides[get_repository] = lambda: repo
    app.dependency_overrides[get_registry] = lambda: blocks
    return TestClient(app), repo


def body(**changes):
    return {"project_id": "p1", "storey_id": "s1", "block_type": "beam",
            "params": {"label": "B1"}, "position": {"x": 0, "y": 0, "z": 3000}} | changes


def test_registry_has_all_15_types():
    assert set(BIMBlockRegistry().block_types) == EXPECTED


def test_beam_bytes_are_readable_dxf(blocks):
    data = blocks.get("beam").generate_dxf({"label": "B1"})
    doc = ezdxf.read(io.StringIO(data.decode("utf-8")))
    assert len(doc.modelspace()) == 1


def test_label_mismatch_fires(blocks):
    blocks.bind("beam", lambda p: GeneratedBlock(ezdxf.new(), "B2"))
    with pytest.raises(LabelMismatchError, match="Label mismatch"):
        blocks.get("beam").generate_dxf({"label": "B1"})


def test_unbound_generator_is_explicit():
    with pytest.raises(GeneratorNotBound):
        BIMBlockRegistry().get("door").generate_dxf({"label": "D1"})


@pytest.mark.parametrize("paper,scale,expected", [(2.5, 50, 125), (3.5, 25, 87.5), (2.5, 1, 2.5)])
def test_text_height(paper, scale, expected):
    assert model_text_height(paper, scale) == pytest.approx(expected)


@pytest.mark.parametrize("scale", [0, -50, float("nan"), float("inf")])
def test_text_height_rejects_bad_scale(scale):
    with pytest.raises(ValueError):
        model_text_height(2.5, scale)


def test_place_block_and_preview(api):
    client, repo = api
    response = client.post("/api/bim/place-block", json=body())
    assert response.status_code == 201
    assert response.json()["ifc_entity_type"] == "IfcBeam"
    assert len(repo.entities) == 1
    assert client.get(response.json()["dxf_preview_url"]).status_code == 200


@pytest.mark.parametrize("changes,status", [
    ({"block_type": "nope"}, 404),
    ({"storey_id": "other"}, 404),
    ({"params": {}}, 422),
    ({"params": {"label": "B1", "drawing_scale": 0}}, 422),
    ({"block_type": "door"}, 501),
])
def test_failures_insert_nothing(api, changes, status):
    client, repo = api
    assert client.post("/api/bim/place-block", json=body(**changes)).status_code == status
    assert repo.entities == []


def test_mismatch_inserts_nothing(api, blocks):
    client, repo = api
    blocks.bind("beam", lambda p: GeneratedBlock(ezdxf.new(), "B2"))
    assert client.post("/api/bim/place-block", json=body()).status_code == 500
    assert repo.entities == []
