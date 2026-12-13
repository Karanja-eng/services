"""Pytest coverage for P40 soil DB read endpoints, USCS parity, and Retaining soil_override."""
import importlib.util
from pathlib import Path
import sys

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_main_spec = importlib.util.spec_from_file_location("backend_main_p40", BACKEND_DIR / "main.py")
_backend_main = importlib.util.module_from_spec(_main_spec)
assert _main_spec and _main_spec.loader
_main_spec.loader.exec_module(_backend_main)
app = _backend_main.app

client = TestClient(app)


def test_soil_db_boring_and_sample_read_endpoints():
    from calculations.SoilMechanics.soil_router import db

    proj_num = "P40-TEST-001"
    existing = [p for p in db.get_all_projects() if p.project_number == proj_num]
    if existing:
        proj = existing[0]
    else:
        proj = db.create_project(project_number=proj_num, project_name="P40 Test Project")

    borings = db.get_project_borings(proj.id)
    if not borings:
        b = db.create_boring(project_id=proj.id, boring_number="BH-P40-1", boring_type="SPT", total_depth=10.0)
        db.create_sample(project_id=proj.id, boring_id=b.id, sample_number="S-P40-1", depth_from=1.0, depth_to=2.0)
    else:
        b = borings[0]

    r_borings = client.get(f"/soil/database/project/{proj.id}/borings")
    assert r_borings.status_code == 200
    assert any(row["id"] == b.id for row in r_borings.json())

    r_single = client.get(f"/soil/database/boring/{b.id}")
    assert r_single.status_code == 200
    assert r_single.json()["boring_number"] == b.boring_number

    r_samples = client.get(f"/soil/database/project/{proj.id}/samples")
    assert r_samples.status_code == 200
    assert len(r_samples.json()) >= 1

    r_bh_samples = client.get(f"/soil/database/boring/{b.id}/samples")
    assert r_bh_samples.status_code == 200
    assert len(r_bh_samples.json()) >= 1


def test_fine_uscs_parity_with_python_atterberg():
    from calculations.SoilMechanics.atterberg import classify_soil_uscs

    # CL (LL=42, PL=18 -> PI=24 > 0.73*(42-20)=16.06)
    assert classify_soil_uscs(42, 18)["uscs_symbol"] == "CL"
    # MH (LL=65, PL=40 -> PI=25 < 0.73*(65-20)=32.85)
    assert classify_soil_uscs(65, 40)["uscs_symbol"] == "MH"
    # CH (LL=65, PL=20 -> PI=45 > 32.85)
    assert classify_soil_uscs(65, 20)["uscs_symbol"] == "CH"


def test_retaining_soil_override():
    from calculations.Retaining.New_retaining import DesignInput

    inp = DesignInput(
        wall_type="cantilever",
        height=4.0,
        safe_bearing_capacity=180.0,
        soil_override={"phi_prime": 32.0, "gamma": 19.5, "c_prime": 5.0, "gwt_depth_m": 2.5},
    )
    assert inp.soil_type == "Custom"
    assert inp.custom_phi == 32.0
    assert inp.custom_gamma == 19.5
    assert inp.custom_cohesion == 5.0
    assert inp.water_table_depth == 2.5
