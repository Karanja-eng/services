"""Tests for POST /api/bim/import-dxf (LibreDWG is mocked)."""

from __future__ import annotations

import importlib.util
import uuid
from pathlib import Path
from unittest.mock import MagicMock

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from api.routers import bim_import
from api.routers.bim_import import (
    PIPELINE_STEPS,
    CadIntelligenceStages,
    DXFParseError,
    PipelineContext,
    bim_views,
)

PROJECT_ID = str(uuid.uuid4())
RAW_ENTITIES = [{"entity": "LINE", "layer": "A-WALL"}, {"entity": "TEXT", "layer": "A-ANNO"}]

TWO_STOREYS = [
    {"id": "gf", "label": "Ground Floor", "elevation_mm": 0, "layers": ["GF-WALL"]},
    {"id": "ff", "label": "First Floor", "elevation_mm": 3200, "height_mm": 2800, "layers": ["FF-WALL"]},
]


class FakeStages(CadIntelligenceStages):
    """Real ingest wiring (LibreDWG patched in tests); every other stage is a recorder."""

    def __init__(self, storeys=None, fail: set[str] | None = None):
        self.calls: list[str] = []
        self.storeys = TWO_STOREYS if storeys is None else storeys
        self.fail = fail or set()

    def _rec(self, name: str, result=None):
        self.calls.append(name)
        if name in self.fail:
            raise RuntimeError(f"{name} boom")
        return result

    def classify_sheets(self, entities):
        return self._rec("classify_sheets", {"sheets": 1})

    def detect_storeys(self, entities, sheets):
        return self._rec("detect_storeys", list(self.storeys))

    def classify_rooms(self, entities, storeys):
        return self._rec("classify_rooms", ["room"])

    def detect_apertures(self, entities, rooms):
        return self._rec("detect_apertures", ["door"])

    def classify_mep(self, entities, storeys):
        return self._rec("classify_mep", ["pipe"])

    def build_structural(self, entities, storeys):
        return self._rec("build_structural", object())

    def link_elements(self, **parts):
        return self._rec("link_elements", {"canonical": True})

    def export_ifc(self, canonical, path):
        self._rec("export_ifc")
        Path(path).write_text("ISO-10303-21;\nEND-ISO-10303-21;\n")


@pytest.fixture
def engine():
    eng = sa.create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    bim_views.metadata.create_all(eng)
    return eng


@pytest.fixture
def libredwg(monkeypatch):
    mock = MagicMock(return_value=RAW_ENTITIES)
    monkeypatch.setattr(bim_import, "libredwg_read_entities", mock)
    return mock


@pytest.fixture
def make_client(engine, monkeypatch, tmp_path):
    monkeypatch.setenv("BIM_IFC_DIR", str(tmp_path / "ifc"))
    factory = sessionmaker(bind=engine, expire_on_commit=False)

    def _make(stages: FakeStages) -> TestClient:
        app = FastAPI()
        app.include_router(bim_import.router)

        def _db():
            with factory() as s:
                yield s

        app.dependency_overrides[bim_import.get_db] = _db
        app.dependency_overrides[bim_import.get_stages] = lambda: stages
        return TestClient(app)

    return _make


def _post(client: TestClient, project_id: str = PROJECT_ID, name: str = "plan.dxf"):
    return client.post(
        "/api/bim/import-dxf",
        data={"project_id": project_id},
        files={"file": (name, b"0\nSECTION\n0\nEOF\n", "application/dxf")},
    )


def _rows(engine, view_type: str | None = None):
    with Session(engine) as s:
        q = sa.select(bim_views)
        if view_type:
            q = q.where(bim_views.c.view_type == view_type)
        return s.execute(q).mappings().all()


# --------------------------------------------------------------------------- #


def test_full_pipeline_runs_all_ten_steps(make_client, libredwg, engine):
    stages = FakeStages()
    res = _post(make_client(stages))

    assert res.status_code == 200, res.text
    body = res.json()

    libredwg.assert_called_once()
    assert libredwg.call_args.args[0].name == "input.dxf"
    assert stages.calls == [
        "classify_sheets",
        "detect_storeys",
        "classify_rooms",
        "detect_apertures",
        "classify_mep",
        "build_structural",
        "link_elements",
        "export_ifc",
    ]
    assert body["warnings"] == []
    assert body["ifc_path"].endswith(f"{PROJECT_ID}.ifc")
    assert Path(body["ifc_path"]).exists()
    assert body["manifest"]["ifc_path"] == body["ifc_path"]
    assert body["manifest"]["details"] == []
    assert [s["id"] for s in body["manifest"]["storeys"]] == ["gf", "ff"]
    assert body["manifest"]["storeys"][0]["dxf_layer_filter"] == ["GF-WALL"]

    assert len(_rows(engine, "storey")) == 2
    assert len(_rows(engine, "section")) == 2
    assert len(_rows(engine, "elevation")) == 4
    assert _rows(engine, "model")[0]["metadata_json"]["ifc_path"] == body["ifc_path"]


def test_pipeline_trace_has_ten_steps(libredwg, engine, tmp_path, monkeypatch):
    monkeypatch.setenv("BIM_IFC_DIR", str(tmp_path))
    ctx = PipelineContext(project_id=PROJECT_ID, dxf_path=tmp_path / "input.dxf")
    with Session(engine) as db:
        manifest = bim_import.run_pipeline(ctx, FakeStages(), db)

    assert ctx.trace == list(PIPELINE_STEPS)
    assert len(ctx.trace) == 10
    assert ctx.manifest is manifest


def test_generates_four_elevations(make_client, libredwg):
    body = _post(make_client(FakeStages())).json()
    elevations = body["manifest"]["elevations"]

    assert len(elevations) == 4
    assert {e["id"]: e["direction_deg"] for e in elevations} == {
        "elev-n": 0.0,
        "elev-s": 180.0,
        "elev-e": 90.0,
        "elev-w": 270.0,
    }
    assert [e["label"] for e in elevations] == [
        "North Elevation",
        "South Elevation",
        "East Elevation",
        "West Elevation",
    ]


def test_sections_at_mid_storey_heights(make_client, libredwg):
    storeys = [
        {"id": "l2", "label": "L2", "elevation_mm": 6000},  # top, no height -> default 3000
        {"id": "l0", "label": "L0", "elevation_mm": 0},
        {"id": "l1", "label": "L1", "elevation_mm": 3000, "height_mm": 9999},  # next storey wins
    ]
    body = _post(make_client(FakeStages(storeys=storeys))).json()
    sections = {s["id"]: s["cut_plane_mm"] for s in body["manifest"]["sections"]}

    assert sections == {"sec-l0": 1500.0, "sec-l1": 4500.0, "sec-l2": 7500.0}


def test_top_storey_uses_its_own_height(make_client, libredwg):
    body = _post(make_client(FakeStages())).json()
    sections = {s["id"]: s["cut_plane_mm"] for s in body["manifest"]["sections"]}

    assert sections["sec-gf"] == 1600.0  # (0 + 3200) / 2
    assert sections["sec-ff"] == 3200.0 + 2800.0 / 2


def test_total_parse_failure_returns_422(make_client, libredwg, engine):
    libredwg.side_effect = DXFParseError("corrupt header")
    res = _post(make_client(FakeStages()))

    assert res.status_code == 422
    detail = res.json()["detail"]
    assert "corrupt header" in detail["message"]
    assert detail["partial"] is None
    assert _rows(engine) == []


def test_parse_failure_with_partial_storeys_returns_them(make_client, libredwg, engine):
    libredwg.side_effect = DXFParseError("truncated file", partial=RAW_ENTITIES)
    res = _post(make_client(FakeStages()))

    assert res.status_code == 422
    partial = res.json()["detail"]["partial"]
    assert [s["id"] for s in partial["storeys"]] == ["gf", "ff"]
    assert len(partial["elevations"]) == 4
    assert partial["ifc_path"] is None
    assert _rows(engine) == []  # partial results are never persisted


def test_no_storeys_detected_returns_422(make_client, libredwg):
    res = _post(make_client(FakeStages(storeys=[])))
    assert res.status_code == 422
    assert "no storeys" in res.json()["detail"]["message"]


def test_ifc_export_failure_returns_manifest_without_path(make_client, libredwg, engine):
    res = _post(make_client(FakeStages(fail={"export_ifc"})))

    assert res.status_code == 200
    body = res.json()
    assert body["ifc_path"] is None
    assert body["manifest"]["ifc_path"] is None
    assert any("ifc_export failed" in w for w in body["warnings"])
    assert len(body["manifest"]["storeys"]) == 2
    assert _rows(engine, "model") == []
    assert len(_rows(engine, "storey")) == 2


def test_optional_stage_failure_degrades_to_warning(make_client, libredwg):
    res = _post(make_client(FakeStages(fail={"classify_mep", "link_elements"})))

    assert res.status_code == 200
    body = res.json()
    assert any("mep failed" in w for w in body["warnings"])
    assert any("link_elements failed" in w for w in body["warnings"])
    assert body["ifc_path"] is None  # no canonical model -> no IFC
    assert len(body["manifest"]["elevations"]) == 4


def test_missing_elevation_falls_back_with_warning(make_client, libredwg):
    storeys = [{"id": "a", "label": "A"}, {"id": "b", "label": "B", "elevation_mm": 3500}]
    body = _post(make_client(FakeStages(storeys=storeys))).json()

    assert any("no valid elevation" in w for w in body["warnings"])
    assert [s["elevation_mm"] for s in body["manifest"]["storeys"]] == [0.0, 3500.0]


def test_reimport_replaces_generated_views_and_keeps_details(make_client, libredwg, engine):
    client = make_client(FakeStages())
    _post(client)
    with Session(engine) as s:
        s.execute(
            sa.insert(bim_views).values(
                id=str(uuid.uuid4()),
                project_id=PROJECT_ID,
                view_type="detail",
                label="Stair detail",
                storey_id="gf",
                metadata_json={"view_id": "det-1"},
            )
        )
        s.commit()

    body = _post(client).json()

    assert len(_rows(engine, "storey")) == 2  # not duplicated
    assert len(_rows(engine, "elevation")) == 4
    assert len(_rows(engine, "detail")) == 1
    assert body["manifest"]["details"][0]["id"] == "det-1"


def test_rejects_invalid_project_id(make_client, libredwg):
    res = _post(make_client(FakeStages()), project_id="../../etc/passwd")
    assert res.status_code == 422
    libredwg.assert_not_called()


def test_rejects_unsupported_extension(make_client, libredwg):
    res = _post(make_client(FakeStages()), name="plan.pdf")
    assert res.status_code == 422
    libredwg.assert_not_called()


def test_rejects_oversized_upload(make_client, libredwg, monkeypatch):
    monkeypatch.setattr(bim_import, "MAX_UPLOAD_BYTES", 8)
    res = _post(make_client(FakeStages()))
    assert res.status_code == 413
    libredwg.assert_not_called()


def test_missing_stage_implementation_returns_503(make_client, libredwg):
    class Missing(FakeStages):
        def classify_sheets(self, entities):
            raise bim_import.StageUnavailableError("sheet_classifier not deployed")

    res = _post(make_client(Missing()))
    assert res.status_code == 503


# --------------------------------------------------------------------------- #
# Migration
# --------------------------------------------------------------------------- #


def _load_migration():
    path = Path(__file__).resolve().parents[1] / "alembic" / "versions" / "0002_bim_views.py"
    spec = importlib.util.spec_from_file_location("migration_0002", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_migration_upgrade_and_downgrade():
    mig = _load_migration()
    assert (mig.revision, mig.down_revision) == ("0002", "0001_initial_project_tables")

    eng = sa.create_engine("sqlite://")
    with eng.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mig.upgrade()
        insp = sa.inspect(conn)
        cols = {c["name"] for c in insp.get_columns("bim_views")}
        assert cols == {
            "id", "project_id", "view_type", "label", "storey_id", "metadata_json", "created_at",
        }
        conn.execute(
            sa.text(
                "INSERT INTO bim_views (id, project_id, view_type, label) "
                "VALUES ('1', 'p', 'storey', 'x')"
            )
        )
        with pytest.raises(sa.exc.IntegrityError):
            conn.execute(
                sa.text(
                    "INSERT INTO bim_views (id, project_id, view_type, label) "
                    "VALUES ('2', 'p', 'bogus', 'x')"
                )
            )
    with eng.begin() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            mig.downgrade()
        assert "bim_views" not in sa.inspect(conn).get_table_names()
