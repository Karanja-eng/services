"""Tests for repaired surveying routers (/surveying_terrain, /surveying_alignment) and pyproj CRS."""
import importlib.util
from pathlib import Path
import sys
import math

import pyproj
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

_main_spec = importlib.util.spec_from_file_location("backend_main", BACKEND_DIR / "main.py")
_backend_main = importlib.util.module_from_spec(_main_spec)
assert _main_spec and _main_spec.loader
_main_spec.loader.exec_module(_backend_main)
app = _backend_main.app

client = TestClient(app)


def test_surveying_terrain_router_mounted():
    res = client.get("/surveying_terrain/health")
    assert res.status_code == 200
    assert res.json()["status"] == "healthy"

    slope = client.post(
        "/surveying_terrain/calculate-slope",
        json={
            "point1": {"x": 0.0, "y": 0.0, "rl": 100.0},
            "point2": {"x": 30.0, "y": 40.0, "rl": 105.0},
        },
    )
    assert slope.status_code == 200
    assert slope.json()["horizontal_distance"] == 50.0
    assert slope.json()["slope_percent"] == 10.0


def test_surveying_alignment_router_mounted():
    res = client.get(
        "/surveying_alignment/alignment/minimum-radius",
        params={"design_speed": 60.0, "max_superelevation": 0.06},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["minimum_radius"] > 0

    grid = client.post(
        "/surveying_alignment/setting-out/grid",
        json={
            "origin": {"x": 100.0, "y": 200.0},
            "grid_spacing_x": 5.0,
            "grid_spacing_y": 5.0,
            "extent_x": 10.0,
            "extent_y": 10.0,
            "rotation": 0.0,
        },
    )
    assert grid.status_code == 200
    assert len(grid.json()["grid_points"]) == 9


def test_pyproj_crs_roundtrip_matches_site_crs():
    t_to_21037 = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:21037", always_xy=True)
    t_to_32737 = pyproj.Transformer.from_crs("EPSG:21037", "EPSG:32737", always_xy=True)
    t_back = pyproj.Transformer.from_crs("EPSG:32737", "EPSG:4326", always_xy=True)

    e_21037, n_21037 = t_to_21037.transform(36.8219, -1.2921)
    e_32737, n_32737 = t_to_32737.transform(e_21037, n_21037)
    lon, lat = t_back.transform(e_32737, n_32737)
    e_back, n_back = t_to_21037.transform(lon, lat)

    assert math.hypot(e_back - e_21037, n_back - n_21037) < 0.001
    assert math.isclose(lon, 36.8219, abs_tol=1e-8)
    assert math.isclose(lat, -1.2921, abs_tol=1e-8)


def test_helmert_reference_matches_control_survey():
    from calculations.surveying.control_survey import Coordinate, transform_local_to_national

    local_pts = [
        Coordinate(easting=0.0, northing=0.0),
        Coordinate(easting=100.0, northing=0.0),
        Coordinate(easting=100.0, northing=50.0),
        Coordinate(easting=0.0, northing=50.0),
    ]
    # Known 4-parameter Helmert: tE=257500, tN=9857350, rotation=15 deg, scale=1.0002
    national = transform_local_to_national(
        local_pts, translation_e=257500.0, translation_n=9857350.0, rotation_deg=15.0, scale=1.0002
    )
    assert len(national) == 4
    assert math.isclose(national[0].easting, 257500.0, abs_tol=1e-3)
    assert math.isclose(national[0].northing, 9857350.0, abs_tol=1e-3)
    # Exact analytical check at (100, 0) -> (257500 + 100*1.0002*cos15, 9857350 + 100*1.0002*sin15)
    exp_e1 = 257500.0 + 100.0 * 1.0002 * math.cos(math.radians(15.0))
    exp_n1 = 9857350.0 + 100.0 * 1.0002 * math.sin(math.radians(15.0))
    assert math.isclose(national[1].easting, exp_e1, abs_tol=1e-3)
    assert math.isclose(national[1].northing, exp_n1, abs_tol=1e-3)
