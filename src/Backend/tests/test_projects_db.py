"""Tests for project, canonical model revision, and QS takeoff persistence."""
import os
import sys
import tempfile

# Point DATABASE_URL to an isolated temporary SQLite file before importing Databases
_TMP_DB = os.path.join(tempfile.gettempdir(), "fundi_test_projects.db")
if os.path.exists(_TMP_DB):
    os.remove(_TMP_DB)
os.environ["DATABASE_URL"] = f"sqlite:///{_TMP_DB}"

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

from fastapi import FastAPI
from fastapi.testclient import TestClient
from Databases.config import init_db
from Databases.project_router import router as project_router


def run_tests():
    init_db()
    app = FastAPI()
    app.include_router(project_router, prefix="/api/projects")
    client = TestClient(app)

    # 1. Create project
    r = client.post("/api/projects", json={"name": "Nairobi Office Block", "length_unit": "m"})
    assert r.status_code == 201, r.text
    proj = r.json()
    pid = proj["id"]
    assert proj["name"] == "Nairobi Office Block"

    # 2. List projects
    r = client.get("/api/projects")
    assert r.status_code == 200
    assert any(p["id"] == pid for p in r.json()["projects"])

    # 3. Save canonical model revisions (versioning, no overwrite)
    doc = {"schema": "fundi.canonical/1", "elements": [{"id": "beam.b1", "element_type": "beam"}]}
    r1 = client.post(
        f"/api/projects/{pid}/revisions",
        json={"model_id": "beam", "fingerprint": "abc123", "document_json": doc, "dxf_url": "/cad/beam-r1.dxf"},
    )
    assert r1.status_code == 201, r1.text
    assert r1.json()["revision_index"] == 1

    r2 = client.post(
        f"/api/projects/{pid}/revisions",
        json={"model_id": "beam", "fingerprint": "def456", "document_json": doc, "dxf_url": "/cad/beam-r2.dxf"},
    )
    assert r2.status_code == 201, r2.text
    assert r2.json()["revision_index"] == 2

    # 4. Save QS takeoff linked to revision
    rt = client.post(
        f"/api/projects/{pid}/takeoffs",
        json={
            "category": "superstructure",
            "model_revision_id": r2.json()["id"],
            "items_json": [{"description": "RC Beam C30", "unit": "m3", "qty": 4.5}],
            "summary_json": {"total_concrete": 4.5},
            "total_cost": 0.0,
        },
    )
    assert rt.status_code == 201, rt.text

    # 5. Fetch project details
    rg = client.get(f"/api/projects/{pid}")
    assert rg.status_code == 200
    detail = rg.json()
    assert len(detail["revisions"]) == 2
    assert detail["takeoff_count"] == 1

    # 6. 404 on unknown project
    r404 = client.get("/api/projects/nonexistent-id")
    assert r404.status_code == 404

    print("PASS test_projects_db: 6/6 assertions passed")


if __name__ == "__main__":
    run_tests()
