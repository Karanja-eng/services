import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bim.interior_elevation_route import get_project_repository, router
from test_interior_elevation import project


class Repo:
    def load_project(self, project_id):
        return project() if project_id == "p1" else None


def test_route():
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_project_repository] = lambda: Repo()
    client = TestClient(app)
    body = {"project_id": "p1", "room_id": "r1", "face_direction": "N"}
    res = client.post("/api/bim/interior-elevation", json=body)
    assert res.status_code == 200 and res.json()["width_mm"] == 4000
    assert client.post("/api/bim/interior-elevation", json={**body, "project_id": "x"}).status_code == 404
    assert client.post("/api/bim/interior-elevation", json={**body, "face_direction": "Q"}).status_code == 422
