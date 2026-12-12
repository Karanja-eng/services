import copy

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers.sync_canvas import SyncServices, get_services, router


class FakeBackend:
    def __init__(self, fail_ifc: bool = False):
        self.models = {"p1": {"storeys": {"L1": {"elements": {}}}}}
        self.linked: list[str] = []
        self.regenerated: list[str] = []
        self.saved = 0
        self.fail_ifc = fail_ifc

    def services(self) -> SyncServices:
        def load(pid):
            return copy.deepcopy(self.models[pid])  # KeyError -> 404

        def save(pid, model):
            self.models[pid] = model
            self.saved += 1

        def link(model, storey_id):
            self.linked.append(storey_id)

        def regen(pid, model, storey_id):
            if self.fail_ifc:
                raise RuntimeError("ifc boom")
            self.regenerated.append(storey_id)
            return [f"plan:{storey_id}", "3d:main"]

        return SyncServices(load, save, link, regen)


def make_client(backend: FakeBackend) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_services] = backend.services
    return TestClient(app)


def wall(eid="w1", end=(5.0, 0.0)):
    return {"id": eid, "type": "wall", "geometry": {"start": [0, 0], "end": list(end)}}


def post(client, deltas, project="p1", storey="L1"):
    return client.post(
        "/api/bim/sync-canvas",
        json={"project_id": project, "storey_id": storey, "entities_delta": deltas},
    )


def test_add_wall_updates_canonical_storey():
    be = FakeBackend()
    r = post(make_client(be), [{"op": "add", "entity": wall()}])

    assert r.status_code == 200
    stored = be.models["p1"]["storeys"]["L1"]["elements"]["w1"]
    assert stored["type"] == "wall" and stored["source"] == "canvas"
    assert be.linked == ["L1"] and be.regenerated == ["L1"] and be.saved == 1
    body = r.json()
    assert body["updated_views"] == ["plan:L1", "3d:main"]
    assert body["bom_delta"]["wall"] == {"count": 1.0, "length_m": 5.0}


def test_modify_reports_only_the_change_and_delete_reverses_it():
    be = FakeBackend()
    c = make_client(be)
    post(c, [{"op": "add", "entity": wall()}])

    r = post(c, [{"op": "modify", "entity": wall(end=(8.0, 0.0))}])
    assert r.json()["bom_delta"] == {"wall": {"length_m": 3.0}}

    r = post(c, [{"op": "delete", "entity": wall()}])
    assert r.json()["bom_delta"]["wall"] == {"count": -1.0, "length_m": -8.0}
    assert be.models["p1"]["storeys"]["L1"]["elements"] == {}


def test_slab_area_and_door_type_mapping():
    be = FakeBackend()
    slab = {"id": "s1", "type": "slab", "geometry": {"vertices": [[0, 0], [4, 0], [4, 3], [0, 3]]}}
    door = {"id": "d1", "type": "opening_door", "geometry": {}}
    r = post(make_client(be), [{"op": "add", "entity": slab}, {"op": "add", "entity": door}])

    assert r.json()["bom_delta"]["slab"] == {"count": 1.0, "area_m2": 12.0}
    assert be.models["p1"]["storeys"]["L1"]["elements"]["d1"]["type"] == "door"


def test_unknown_types_are_ignored_not_fatal():
    be = FakeBackend()
    r = post(make_client(be), [{"op": "add", "entity": {"id": "x1", "type": "hatch"}}, {"op": "add", "entity": wall()}])
    assert r.status_code == 200
    assert r.json()["ignored_entity_ids"] == ["x1"]
    assert "x1" not in be.models["p1"]["storeys"]["L1"]["elements"]


def test_regeneration_failure_rolls_back_and_returns_502():
    be = FakeBackend(fail_ifc=True)
    r = post(make_client(be), [{"op": "add", "entity": wall()}])
    assert r.status_code == 502
    assert be.saved == 0
    assert be.models["p1"]["storeys"]["L1"]["elements"] == {}


def test_unknown_project_is_404():
    assert post(make_client(FakeBackend()), [{"op": "add", "entity": wall()}], project="nope").status_code == 404


def test_empty_delta_is_422():
    assert post(make_client(FakeBackend()), []).status_code == 422
