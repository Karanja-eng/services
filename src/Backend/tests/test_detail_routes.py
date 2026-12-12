"""HTTP layer. Skipped when FastAPI/httpx are not installed."""
import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi import FastAPI
from fastapi.testclient import TestClient

from bim.details import routes
from bim.details.models import Entity
from bim.details.repository import InMemoryDetailRepository


def test_create_then_annotate_over_http():
    bar = Entity(id="b", kind="circle", points=[(50, 50)], radius=8, category="rebar")
    repo = InMemoryDetailRepository({("p1", "v1"): [bar]})
    app = FastAPI()
    app.include_router(routes.router)
    app.dependency_overrides[routes.get_repository] = lambda: repo
    client = TestClient(app)

    body = {"project_id": "p1", "source_view_id": "v1", "scale": 10,
            "region": {"min_x": 0, "min_y": 0, "max_x": 100, "max_y": 100}}
    created = client.post("/api/bim/create-detail", json=body)
    assert created.status_code == 200
    data = created.json()
    result = client.post("/api/bim/annotate-detail",
                         json={"detail_id": data["detail_id"], "entities": data["entities"]})
    assert "Y" in result.json()["annotations"][0]["text"]
    assert client.post("/api/bim/create-detail",
                       json={**body, "source_view_id": "no"}).status_code == 404
