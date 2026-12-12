"""
pytest tests/test_bim_structural_sync.py

Part 1: core logic (no extra deps).   Part 2: HTTP contract (needs fastapi+httpx, skipped otherwise).
Part 3: real PyNite smoke test (skipped if PyNite is not installed).
"""
import math

import pytest

from api.services.structural_sync_core import (
    EntityIn, ProjectModel, StructuralStore, SyncError, apply_sync, bim_to_model, build_pynite_model,
    concrete_props, describe_entity, edge_totals, section_props,
)


# ----------------------------------------------------------------- helpers
class _FakeNode:
    def __init__(self, X, Y, Z):
        self.X, self.Y, self.Z = X, Y, Z


class FakeModelNewAPI:
    """Mimics PyNite with add_material/add_section/add_member(material_name, section_name)."""
    def __init__(self):
        self.nodes, self.members, self.loads, self.supports, self.combos = {}, {}, [], [], {}
    def add_node(self, name, X, Y, Z): self.nodes[name] = _FakeNode(X, Y, Z)
    def add_material(self, name, E, G, nu, rho): pass
    def add_section(self, name, A, Iy, Iz, J): pass
    def add_member(self, name, i_node, j_node, material_name, section_name): self.members[name] = (i_node, j_node)
    def def_support(self, name, **kw): self.supports.append(name)
    def add_member_dist_load(self, name, direction, w1, w2, case="Case 1"): self.loads.append((name, direction, w1, case))
    def add_load_combo(self, name, factors): self.combos[name] = factors


class FakeModelOldAPI(FakeModelNewAPI):
    """Mimics older PyNite: add_member(name, i, j, E, G, Iy, Iz, J, A)."""
    def add_member(self, name, i_node, j_node, E, G, Iy, Iz, J, A): self.members[name] = (i_node, j_node)


def col(pm, eid, x, y, z=0.0, H=3.0, b=300, h=300, grade="C30"):
    return apply_sync(pm, "element_added", EntityIn(
        eid, "column", {"b_mm": b, "h_mm": h, "concrete_grade": grade, "height_m": H}, (x, y, z)))


def beam(pm, eid, s, e, **extra):
    return apply_sync(pm, "element_added", EntityIn(
        eid, "beam", {"start": s, "end": e, "b_mm": 230, "h_mm": 450, "concrete_grade": "C30", **extra}, None))


def frame(pm, lx=5.0, ly=4.0, z=3.0):
    """4 columns on a lx x ly grid, 3 m high, and 4 perimeter beams at level z."""
    for k, (x, y) in enumerate([(0, 0), (lx, 0), (lx, ly), (0, ly)]):
        col(pm, f"c{k}", x, y)
    pts = [(0, 0), (lx, 0), (lx, ly), (0, ly)]
    for k in range(4):
        a, b = pts[k], pts[(k + 1) % 4]
        beam(pm, f"b{k}", {"x": a[0], "y": a[1], "z": z}, {"x": b[0], "y": b[1], "z": z})


# ----------------------------------------------------------------- Part 1: core
def test_column_creates_nodes_at_correct_model_coordinates():
    pm = ProjectModel("p1")
    r = col(pm, "c0", 2.0, 5.0, 0.0, H=3.0)
    X, Y, Z = bim_to_model(2.0, 5.0, 0.0)
    assert (X, Y, Z) == (2.0, 0.0, -5.0)
    base, top = r["nodes"]
    assert (base["X"], base["Y"], base["Z"]) == (2.0, 0.0, -5.0)
    assert (top["X"], top["Y"], top["Z"]) == (2.0, 3.0, -5.0)       # 3 m up the PyNite Y axis
    assert r["structural_member_id"].startswith("COL-")


def test_column_design_summary_is_self_weight_only():
    pm = ProjectModel("p1")
    r = col(pm, "c0", 0, 0, H=3.0, b=300, h=300)
    sw = 0.3 * 0.3 * 3.0 * 24.0                                    # 6.48 kN
    ds = r["design_summary"]
    assert ds["requires_design"] is True
    assert ds["Gk_kN"] == pytest.approx(sw, abs=1e-3)
    assert ds["Axial_kN"] == pytest.approx(1.4 * sw, abs=1e-3)


def test_beam_between_two_columns_has_correct_span_and_member():
    pm = ProjectModel("p1")
    col(pm, "c0", 0, 0)
    col(pm, "c1", 5, 0)
    r = beam(pm, "b0", {"x": 0, "y": 0, "z": 3}, {"x": 5, "y": 0, "z": 3})
    assert r["span_m"] == pytest.approx(5.0)
    assert r["requires_design"] is True
    ids = {n["id"] for n in r["nodes"]}
    tops = {n["id"] for c in ("c0", "c1") for n in describe_entity(pm, c)["geometry"]["nodes"][1:]}
    assert ids == tops                                              # beam sits on the two column-top nodes


def test_beam_snaps_to_nearest_column_within_radius_and_reports_centre_to_centre_span():
    pm = ProjectModel("p1")
    col(pm, "c0", 0, 0)
    col(pm, "c1", 5, 0)
    r = beam(pm, "b0", {"x": 0.1, "y": 0.1, "z": 3.0}, {"x": 4.9, "y": -0.1, "z": 3.0})
    assert r["span_m"] == pytest.approx(5.0)


def test_beam_without_columns_is_rejected_with_clear_error():
    pm = ProjectModel("p1")
    with pytest.raises(SyncError) as ei:
        beam(pm, "b0", {"x": 0, "y": 0, "z": 3}, {"x": 5, "y": 0, "z": 3})
    assert ei.value.code == "no_support_column" and ei.value.status == 422


def test_beam_from_position_length_angle():
    pm = ProjectModel("p1")
    col(pm, "c0", 0, 0)
    col(pm, "c1", 0, 4)
    r = apply_sync(pm, "element_added", EntityIn("b0", "beam", {"length_m": 4.0, "angle_deg": 90.0}, (0, 0, 3.0)))
    assert r["span_m"] == pytest.approx(4.0)


def test_slab_area_and_dl_bs8110():
    pm = ProjectModel("p1")
    r = apply_sync(pm, "element_added", EntityIn("s0", "slab", {
        "polygon": [{"x": 0, "y": 0}, {"x": 5, "y": 0}, {"x": 5, "y": 4}, {"x": 0, "y": 4}],
        "thickness_mm": 150, "finishes_kPa": 1.5}, (0, 0, 3.0)))
    assert r["area_m2"] == pytest.approx(20.0)
    assert r["estimated_DL_kPa"] == pytest.approx(24 * 0.150 + 1.5)  # 5.1 kPa
    assert r["unsupported_kN"] == pytest.approx(5.1 * 20.0)          # no beams yet: nothing silently lost


def test_slab_load_is_distributed_to_beams_and_conserved():
    pm = ProjectModel("p1")
    frame(pm, lx=5.0, ly=4.0)
    r = apply_sync(pm, "element_added", EntityIn("s0", "slab", {
        "polygon": [[0, 0], [5, 0], [5, 4], [0, 4]], "thickness_mm": 150, "finishes_kPa": 1.5}, (0, 0, 3.0)))
    total = 5.1 * 20.0
    got = sum(b["total_kN"] for b in r["supporting_beams"])
    assert len(r["supporting_beams"]) == 4 and r["unsupported_kN"] == pytest.approx(0.0)
    assert got == pytest.approx(total)
    w = 5.1                                                          # two-way: ly/lx = 1.25
    by_beam = {b["id"]: b["total_kN"] for b in r["supporting_beams"]}
    long_beam = describe_entity(pm, "b0")["structural_member_id"]   # y=0 edge, 5 m long
    short_beam = describe_entity(pm, "b1")["structural_member_id"]  # x=5 edge, 4 m long
    assert by_beam[long_beam] == pytest.approx(w * 2.0 * (5.0 - 2.0))   # w*(lx/2)*(ly-lx/2)
    assert by_beam[short_beam] == pytest.approx(w * 4.0 * 4.0 / 4.0)    # w*lx^2/4


def test_one_way_slab_loads_long_edge_beams_only():
    tot = edge_totals([(0, 0), (6, 0), (6, 2), (0, 2)], 5.0)         # ly/lx = 3 > 2
    assert tot[1] == 0.0 and tot[3] == 0.0
    assert sum(tot) == pytest.approx(5.0 * 12.0)


def test_non_rectangular_slab_conserves_load():
    poly = [(0, 0), (4, 0), (4, 2), (2, 4), (0, 4)]
    assert sum(edge_totals(poly, 3.0)) == pytest.approx(3.0 * 14.0)


def test_beam_dl_includes_slab_and_self_weight():
    pm = ProjectModel("p1")
    frame(pm)
    apply_sync(pm, "element_added", EntityIn("s0", "slab", {"polygon": [[0, 0], [5, 0], [5, 4], [0, 4]]}, (0, 0, 3.0)))
    d = describe_entity(pm, "b0")["loads"]
    assert d["self_weight_kN_per_m"] == pytest.approx(0.23 * 0.45 * 24)
    assert d["DL_kN_per_m"] == pytest.approx(d["self_weight_kN_per_m"] + d["slab_DL_kN_per_m"])
    assert d["supported_slabs"] == ["SL-0001"]


def test_column_axial_collects_beam_reactions():
    pm = ProjectModel("p1")
    frame(pm)
    apply_sync(pm, "element_added", EntityIn("s0", "slab", {"polygon": [[0, 0], [5, 0], [5, 4], [0, 4]]}, (0, 0, 3.0)))
    total = sum(describe_entity(pm, f"c{k}")["loads"]["Gk_kN"] for k in range(4))
    beams_sw = sum(describe_entity(pm, f"b{k}")["loads"]["self_weight_kN_per_m"] * describe_entity(pm, f"b{k}")["geometry"]["length_m"] for k in range(4))
    cols_sw = 4 * 0.3 * 0.3 * 3.0 * 24
    assert total == pytest.approx(5.1 * 20 + beams_sw + cols_sw)     # global equilibrium of dead load


def test_modified_column_moves_and_beams_follow():
    pm = ProjectModel("p1")
    frame(pm)
    apply_sync(pm, "element_modified", EntityIn("c1", "column", {"b_mm": 300, "h_mm": 300, "height_m": 3.0}, (5.5, 0, 0)))
    assert describe_entity(pm, "b0")["geometry"]["length_m"] == pytest.approx(5.5)
    assert len(pm.members) == 8                                      # updated in place, not duplicated


def test_replaying_added_is_idempotent_and_modify_updates_section():
    pm = ProjectModel("p1")
    col(pm, "c0", 0, 0)
    col(pm, "c0", 0, 0)
    assert len(pm.members) == 1 and len(pm.nodes) == 2
    apply_sync(pm, "element_modified", EntityIn("c0", "column", {"b_mm": 400, "h_mm": 400, "height_m": 3.0}, (0, 0, 0)))
    assert describe_entity(pm, "c0")["section"] == {"b_mm": 400.0, "h_mm": 400.0}


def test_delete_column_warns_about_unsupported_beam_and_prunes_nodes():
    pm = ProjectModel("p1")
    frame(pm)
    r = apply_sync(pm, "element_deleted", EntityIn("c0", "column", {}, None))
    assert r["deleted"] is True
    assert any("no longer supported" in w for w in r["warnings"])
    with pytest.raises(SyncError) as ei:
        describe_entity(pm, "c0")
    assert ei.value.status == 404


def test_errors_and_edge_cases():
    pm = ProjectModel("p1")
    with pytest.raises(SyncError):                                   # modified without id
        apply_sync(pm, "element_modified", EntityIn(None, "column", {}, (0, 0, 0)))
    with pytest.raises(SyncError):                                   # bad grade
        apply_sync(pm, "element_added", EntityIn("c", "column", {"concrete_grade": "C31"}, (0, 0, 0)))
    with pytest.raises(SyncError):                                   # degenerate slab
        apply_sync(pm, "element_added", EntityIn("s", "slab", {"polygon": [[0, 0], [1, 0], [2, 0]]}, (0, 0, 0)))
    with pytest.raises(SyncError):                                   # NaN
        apply_sync(pm, "element_added", EntityIn("c", "column", {"b_mm": float("nan")}, (0, 0, 0)))
    col(pm, "c0", 0, 0)
    with pytest.raises(SyncError) as ei:                             # type change
        apply_sync(pm, "element_added", EntityIn("c0", "beam", {"length_m": 1}, (0, 0, 0)))
    assert ei.value.status == 409
    assert apply_sync(pm, "element_added", EntityIn("w", "wall", {}, None))["ignored"] is True


def test_metre_section_values_are_converted_with_warning():
    pm = ProjectModel("p1")
    r = apply_sync(pm, "element_added", EntityIn("c0", "column", {"b": 0.3, "h": 0.3, "height_m": 3}, (0, 0, 0)))
    assert describe_entity(pm, "c0")["section"] == {"b_mm": 300.0, "h_mm": 300.0}
    assert any("metres" in w for w in r["warnings"])


def test_section_and_material_properties_bs8110():
    s = section_props(300, 500)
    assert s["A"] == pytest.approx(0.15) and s["Iz"] == pytest.approx(0.3 * 0.5 ** 3 / 12)
    assert 0 < s["J"] < s["Iy"] + s["Iz"]
    assert concrete_props(30)["E"] == pytest.approx(26e6)            # 26 kN/mm2 for C30


def test_store_rolls_back_on_failure_and_persists_to_disk(tmp_path):
    store = StructuralStore(str(tmp_path))
    with store.locked("proj-1") as pm:
        col(pm, "c0", 0, 0)
    with pytest.raises(SyncError):
        with store.locked("proj-1") as pm:
            col(pm, "c1", 5, 0)
            beam(pm, "bad", {"x": 50, "y": 0, "z": 3}, {"x": 60, "y": 0, "z": 3})   # raises
    reloaded = StructuralStore(str(tmp_path)).read("proj-1")
    assert set(reloaded.entity_index) == {"c0"}                      # c1 was rolled back
    with pytest.raises(SyncError):
        store.read("../etc/passwd")


# ----------------------------------------------------------------- PyNite model building (fake, both API styles)
@pytest.mark.parametrize("factory", [FakeModelNewAPI, FakeModelOldAPI])
def test_pynite_model_nodes_members_supports_and_loads(factory):
    pm = ProjectModel("p1")
    frame(pm)
    apply_sync(pm, "element_added", EntityIn("s0", "slab", {"polygon": [[0, 0], [5, 0], [5, 4], [0, 4]]}, (0, 0, 3.0)))
    m = build_pynite_model(pm, model_factory=factory)
    assert len(m.nodes) == 8 and len(m.members) == 8
    n = m.nodes["N0001"]
    assert (n.X, n.Y, n.Z) == (0.0, 0.0, -0.0)                       # first column base at BIM (0,0,0)
    assert len(m.supports) == 4                                      # only the four column bases
    assert len(m.loads) == 4 and all(l[2] < 0 and l[1] == "FY" for l in m.loads)
    assert m.combos == {"1.4DL": {"D": 1.4}}


# ----------------------------------------------------------------- Part 2: HTTP contract
def _client():
    pytest.importorskip("fastapi")
    pytest.importorskip("httpx")
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from api.routers import bim_structural_sync as mod

    class FakeGateway:
        calls = []
        async def design(self, payload, authorization=None):
            FakeGateway.calls.append(payload)
            return {"status": "ok", "result": {"As_req_mm2": 900}}

    store = StructuralStore()
    app = FastAPI()
    app.include_router(mod.router)
    app.dependency_overrides[mod.get_store] = lambda: store
    app.dependency_overrides[mod.get_column_design_gateway] = lambda: FakeGateway()
    return TestClient(app), FakeGateway


def test_http_column_then_beam_then_slab_and_get():
    c, gw = _client()
    r = c.post("/api/bim/structural-sync", json={"project_id": "p1", "trigger": "element_added", "entity": {
        "id": "c0", "type": "column", "params": {"b_mm": 300, "h_mm": 300, "concrete_grade": "C30", "height_m": 3},
        "position": {"x": 0, "y": 0, "z": 0}}})
    assert r.status_code == 200
    body = r.json()
    assert body["design_summary"]["requires_design"] is True and body["design_summary"]["design_status"] == "ok"
    assert gw.calls[-1]["N_kN"] == pytest.approx(body["design_summary"]["Axial_kN"])
    c.post("/api/bim/structural-sync", json={"project_id": "p1", "trigger": "element_added", "entity": {
        "id": "c1", "type": "column", "params": {"b_mm": 300, "h_mm": 300, "height_m": 3}, "position": {"x": 5, "y": 0, "z": 0}}})
    r = c.post("/api/bim/structural-sync", json={"project_id": "p1", "trigger": "element_added", "entity": {
        "id": "b0", "type": "beam", "params": {"start": {"x": 0, "y": 0, "z": 3}, "end": {"x": 5, "y": 0, "z": 3}}}})
    assert r.status_code == 200 and r.json()["span_m"] == pytest.approx(5.0)
    g = c.get("/api/bim/structural-sync/entity/b0", params={"project_id": "p1"})
    assert g.status_code == 200 and g.json()["kind"] == "beam" and g.json()["code"] == "BS8110"
    assert c.get("/api/bim/structural-sync/entity/nope", params={"project_id": "p1"}).status_code == 404


def test_http_errors_are_structured():
    c, _ = _client()
    r = c.post("/api/bim/structural-sync", json={"project_id": "p1", "trigger": "element_added", "entity": {
        "id": "b0", "type": "beam", "params": {"start": {"x": 0, "y": 0, "z": 3}, "end": {"x": 5, "y": 0, "z": 3}}}})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "no_support_column"
    r = c.post("/api/bim/structural-sync", json={"project_id": "p1", "trigger": "element_added", "entity": {
        "id": "w", "type": "wall", "params": {}}})
    assert r.status_code == 200 and r.json()["ignored"] is True


# ----------------------------------------------------------------- Part 3: real PyNite
def test_real_pynite_nodes_and_member_span():
    pytest.importorskip("PyNite")
    pm = ProjectModel("p1")
    col(pm, "c0", 0, 0)
    col(pm, "c1", 5, 0)
    beam(pm, "b0", {"x": 0, "y": 0, "z": 3}, {"x": 5, "y": 0, "z": 3})
    m = build_pynite_model(pm)
    top = describe_entity(pm, "c0")["geometry"]["nodes"][1]
    assert (m.nodes[top["id"]].X, m.nodes[top["id"]].Y, m.nodes[top["id"]].Z) == (0.0, 3.0, 0.0)
    bid = describe_entity(pm, "b0")["structural_member_id"]
    assert m.members[bid].L() == pytest.approx(5.0)
