from fastapi.testclient import TestClient


def test_openapi_and_get_routes_smoke():
    import main
    with TestClient(main.app) as client:
        r = client.get("/openapi.json")
        assert r.status_code == 200
        paths = r.json().get("paths", {})
        assert len(paths) >= 400
        assert any(p.startswith("/electrical_plumbing_takeoff") for p in paths)

        # Underground tank example previously raised UnboundLocalError
        tank = client.get("/underground_tank_router/example")
        assert tank.status_code == 200

        # One lightweight parameterless GET per mounted top-level router. Prefer
        # health checks so the smoke pass does not invoke every expensive calculator.
        representatives = {}
        for path, methods in paths.items():
            if path in {"/openapi.json", "/docs", "/redoc"} or "get" not in methods or "{" in path:
                continue
            parts = path.strip("/").split("/")
            prefix = "/".join(parts[:2]) if parts[0] == "api" and len(parts) > 1 else parts[0]
            leaf = parts[-1] if parts else ""
            rank = 0 if leaf in {"health", "status", "ping"} else 1 if leaf in {"", "example"} else 2
            candidate = (rank, len(path), path)
            if prefix not in representatives or candidate < representatives[prefix]:
                representatives[prefix] = candidate

        for _, _, path in representatives.values():
            resp = client.get(path)
            assert resp.status_code < 500, f"GET {path} returned {resp.status_code}: {resp.text}"


def test_missing_setting_out_submodules_return_501():
    import main
    client = TestClient(main.app)
    resp = client.post(
        "/surveying_alignment/setting-out/offset",
        json={
            "baseline_start": {"x": 0.0, "y": 0.0},
            "baseline_end": {"x": 10.0, "y": 0.0},
            "chainage": 5.0,
            "offset_distance": 2.0,
        },
    )
    assert resp.status_code == 501


def test_unwired_bim_stubs_return_501():
    import main
    client = TestClient(main.app)
    resp = client.post(
        "/api/bim/cut-section",
        json={"project_id": "p1", "section_id": "s1", "plane": {"axis": "x", "offset_mm": 0, "direction": 1}},
    )
    assert resp.status_code in (422, 501)
