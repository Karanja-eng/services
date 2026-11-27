"""
Backend tests for Template Library.
Covers: validator, importer idempotency, API list/filter/facets/detail/file/instantiate.
"""
from __future__ import annotations
import json
import shutil
import sys
import os
from pathlib import Path
import pytest

# -- path setup --
BACKEND = Path(__file__).parent.parent.parent / "src" / "Backend"
FIXTURES = Path(__file__).parent.parent / "fixtures" / "template_bundle"
sys.path.insert(0, str(BACKEND))

# Point to in-memory SQLite for tests
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["TEMPLATE_FILES_DIR"] = str(Path(__file__).parent.parent / "tmp_files")
os.environ["TEMPLATE_BUNDLE_DIR"] = str(FIXTURES)


# ── validator ────────────────────────────────────────────────────────────────

from services.bundle_validator import validate_bundle, BundleValidationResult


def test_validator_passes_on_fixture():
    result = validate_bundle(FIXTURES)
    assert result.ok, result.report()


def test_validator_fails_missing_manifest(tmp_path):
    # Copy bundle without manifest
    shutil.copytree(FIXTURES, tmp_path / "bad", dirs_exist_ok=True)
    (tmp_path / "bad" / "bundle_manifest.json").unlink()
    result = validate_bundle(tmp_path / "bad")
    assert not result.ok
    assert any("bundle_manifest" in e for e in result.errors)


def test_validator_fails_bad_enum(tmp_path):
    # Copy bundle, corrupt one template's tier
    shutil.copytree(FIXTURES, tmp_path / "bad2", dirs_exist_ok=True)
    tpl_path = tmp_path / "bad2" / "templates.jsonl"
    lines = tpl_path.read_text().splitlines()
    rec = json.loads(lines[0])
    rec["tier"] = "INVALID_TIER"
    lines[0] = json.dumps(rec)
    tpl_path.write_text("\n".join(lines))
    result = validate_bundle(tmp_path / "bad2")
    assert not result.ok
    assert any("tier" in e for e in result.errors)


def test_validator_fails_missing_dxf_file(tmp_path):
    shutil.copytree(FIXTURES, tmp_path / "bad3", dirs_exist_ok=True)
    tpl_path = tmp_path / "bad3" / "templates.jsonl"
    lines = tpl_path.read_text().splitlines()
    rec = json.loads(lines[0])
    # Point to a non-existent DXF
    rec["canonical"]["dxf"] = "files/dxf/nonexistent.dxf"
    lines[0] = json.dumps(rec)
    tpl_path.write_text("\n".join(lines))
    result = validate_bundle(tmp_path / "bad3")
    assert not result.ok
    assert any("dxf" in e.lower() for e in result.errors)


# ── importer ─────────────────────────────────────────────────────────────────

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from models.template import Base, Template, TemplateMember, Archetype, TemplateImport


@pytest.fixture
def db_session(tmp_path):
    """In-memory SQLite session, fresh per test."""
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine)
    db = Session()
    yield db
    db.close()


@pytest.fixture
def tmp_files(tmp_path):
    old = os.environ.get("TEMPLATE_FILES_DIR")
    os.environ["TEMPLATE_FILES_DIR"] = str(tmp_path / "files")
    yield tmp_path / "files"
    if old:
        os.environ["TEMPLATE_FILES_DIR"] = old


def test_import_idempotent(db_session, tmp_files):
    from services.bundle_importer import import_bundle
    s1 = import_bundle(FIXTURES, db=db_session, validate=False, verbose=False)
    s2 = import_bundle(FIXTURES, db=db_session, validate=False, verbose=False)
    assert db_session.query(Template).count() == 12
    assert db_session.query(TemplateMember).count() == 20
    assert db_session.query(Archetype).count() == 3


def test_import_retires_removed_templates(db_session, tmp_files, tmp_path):
    from services.bundle_importer import import_bundle
    # Import full bundle
    import_bundle(FIXTURES, db=db_session, validate=False, verbose=False)

    # Create a reduced bundle (remove one template)
    reduced = tmp_path / "reduced_bundle"
    shutil.copytree(FIXTURES, reduced, dirs_exist_ok=True)
    tpl_path = reduced / "templates.jsonl"
    lines = [l for l in tpl_path.read_text().splitlines() if l.strip()]
    # Remove last template
    removed_rec = json.loads(lines[-1])
    removed_cdid = removed_rec["canonical"]["drawing_id"]
    tpl_path.write_text("\n".join(lines[:-1]))
    # Update manifest
    manifest = json.loads((reduced / "bundle_manifest.json").read_text())
    manifest["n_templates"] -= 1
    manifest["synthetic"] = False  # mark as real so retirement runs
    (reduced / "bundle_manifest.json").write_text(json.dumps(manifest))
    # Mark existing DB rows as real (not synthetic) so retirement applies
    db_session.query(Template).update({"synthetic": False})
    db_session.commit()

    import_bundle(reduced, db=db_session, validate=False, verbose=False)

    retired = db_session.query(Template).filter_by(canonical_drawing_id=removed_cdid).first()
    assert retired is not None
    assert retired.retired is True


# ── API ───────────────────────────────────────────────────────────────────────

from fastapi.testclient import TestClient


@pytest.fixture(scope="module")
def api_client(tmp_path_factory):
    """Single test client with pre-populated DB."""
    tmp = tmp_path_factory.mktemp("api")
    db_url = f"sqlite:///{tmp}/test.db"
    files_dir = str(tmp / "files")

    # Build everything fresh against a temp DB file
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from models.template import Base, run_migrations

    eng = create_engine(db_url, connect_args={"check_same_thread": False})
    run_migrations(eng)

    # Import bundle using this engine directly
    from models.database import SessionLocal as _SL
    Session = sessionmaker(bind=eng)
    db = Session()

    old_files = os.environ.get("TEMPLATE_FILES_DIR")
    os.environ["TEMPLATE_FILES_DIR"] = files_dir

    from services.bundle_importer import _do_import
    _do_import(FIXTURES, db, verbose=False)

    # Override get_db dependency in the app to use our engine
    from fastapi.testclient import TestClient
    from main import app
    from models.database import get_db

    def override_get_db():
        s = Session()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    client = TestClient(app)
    yield client
    app.dependency_overrides.clear()
    db.close()
    if old_files:
        os.environ["TEMPLATE_FILES_DIR"] = old_files


def test_api_list_returns_templates(api_client):
    r = api_client.get("/api/templates")
    assert r.status_code == 200
    data = r.json()
    assert data["total"] == 12
    assert len(data["items"]) == 12


def test_api_list_filter_category(api_client):
    r = api_client.get("/api/templates?category=school")
    assert r.status_code == 200
    data = r.json()
    assert data["total"] == 2
    for item in data["items"]:
        assert item["category"] == "school"


def test_api_list_filter_discipline(api_client):
    r = api_client.get("/api/templates?discipline=structural")
    assert r.status_code == 200
    data = r.json()
    for item in data["items"]:
        assert item["discipline"] == "structural"


def test_api_list_search(api_client):
    r = api_client.get("/api/templates?q=Hospital")
    assert r.status_code == 200
    data = r.json()
    assert any("Hospital" in i["title"] for i in data["items"])


def test_api_list_filter_source_kind(api_client):
    r = api_client.get("/api/templates?source_kind=raster_needs_prep")
    assert r.status_code == 200
    data = r.json()
    assert data["total"] == 1
    assert data["items"][0]["source_kind"] == "raster_needs_prep"


def test_api_facets(api_client):
    r = api_client.get("/api/templates/facets")
    assert r.status_code == 200
    data = r.json()
    assert "category" in data
    assert "discipline" in data
    assert "tier" in data
    assert data["category"].get("school", 0) == 2


def test_api_detail(api_client):
    r = api_client.get("/api/templates")
    items = r.json()["items"]
    first_id = items[0]["id"]

    r2 = api_client.get(f"/api/templates/{first_id}")
    assert r2.status_code == 200
    detail = r2.json()
    assert detail["id"] == first_id
    assert "members" in detail
    assert "canonical" in detail
    assert "boq_link" in detail
    assert "provenance" in detail


def test_api_detail_not_found(api_client):
    r = api_client.get("/api/templates/doesnotexist_9999")
    assert r.status_code == 404


def test_api_file_stream_thumb(api_client):
    r = api_client.get("/api/templates")
    items = r.json()["items"]
    # Find a vector_dxf template
    vec = next(i for i in items if i["source_kind"] == "vector_dxf")
    drawing_id = vec["id"]

    r2 = api_client.get(f"/api/templates/{drawing_id}/file/thumb")
    assert r2.status_code == 200
    assert r2.headers["content-type"] == "image/jpeg"
    assert len(r2.content) > 0


def test_api_file_stream_dxf(api_client):
    r = api_client.get("/api/templates")
    items = r.json()["items"]
    vec = next(i for i in items if i["source_kind"] == "vector_dxf")
    drawing_id = vec["id"]

    r2 = api_client.get(f"/api/templates/{drawing_id}/file/dxf")
    assert r2.status_code == 200
    assert "dxf" in r2.headers["content-type"]


def test_api_boq_link(api_client):
    r = api_client.get("/api/templates")
    first_id = r.json()["items"][0]["id"]
    r2 = api_client.get(f"/api/templates/{first_id}/boq-link")
    assert r2.status_code == 200
    data = r2.json()
    assert "tenders_with_boq" in data


def test_api_archetypes(api_client):
    r = api_client.get("/api/templates/archetypes")
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 3
    assert all("archetype_id" in a for a in data)


def test_api_instantiate(api_client):
    r = api_client.get("/api/templates")
    items = r.json()["items"]
    vec = next(i for i in items if i["source_kind"] == "vector_dxf")
    drawing_id = vec["id"]

    r2 = api_client.post(f"/api/templates/{drawing_id}/instantiate")
    assert r2.status_code == 200
    result = r2.json()
    assert result["xdata_stamped"] is True
    assert result["source_drawing_id"] == drawing_id

    # Verify XDATA in the produced DXF
    import ezdxf
    dxf_path = result["dxf_path"]
    doc = ezdxf.readfile(dxf_path)
    msp = doc.modelspace()
    found_xdata = False
    for entity in msp:
        try:
            xdata = entity.get_xdata("FUNDI")
            if xdata:
                found_xdata = True
                tags_str = " ".join(str(v) for _, v in xdata)
                assert "template_id" in tags_str
                assert "drawing_id" in tags_str
                break
        except Exception:
            pass
    assert found_xdata, "FUNDI XDATA not found in instantiated DXF"


def test_api_instantiate_raster_rejected(api_client):
    r = api_client.get("/api/templates?source_kind=raster_needs_prep")
    raster = r.json()["items"][0]
    r2 = api_client.post(f"/api/templates/{raster['id']}/instantiate")
    assert r2.status_code == 422


def test_synthetic_flag_always_present(api_client):
    r = api_client.get("/api/templates")
    for item in r.json()["items"]:
        assert "synthetic" in item
        assert item["synthetic"] is True  # all fixture data is synthetic


def test_api_pagination(api_client):
    r = api_client.get("/api/templates?page=1&page_size=5")
    data = r.json()
    assert len(data["items"]) == 5
    assert data["total"] == 12

    r2 = api_client.get("/api/templates?page=3&page_size=5")
    data2 = r2.json()
    assert len(data2["items"]) == 2  # 12 total, 5+5+2
