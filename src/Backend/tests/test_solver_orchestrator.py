"""
Phase 7 Structural Analysis Validation Benchmarks.

Compares anaStruct, PyNiteFEA, and OpenSees (where compatible) against
independently known analytical solutions with explicit numerical tolerances:
1. Simply supported beam with UDL
2. Cantilever beam with tip point load
3. 2D portal frame with lateral + gravity loads
4. 3D frame (PyNiteFEA)
5. Multiple load cases
6. Load combinations
7. Unsupported analysis cases (must reject with actionable explanation)
8. Unit normalization (mm, kN, MPa -> SI)
"""
import sys
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cad_ifc.solver_orchestrator import (
    CanonicalStructuralModel,
    CanonicalNode,
    CanonicalMember,
    CanonicalSupport,
    CanonicalPlate,
    NodalLoad,
    MemberDistributedLoad,
    LoadCombination,
    SolverOrchestratorError,
    run_orchestrated_analysis,
)


class TestStructuralBenchmarks(unittest.TestCase):
    def _ss_beam_model(self, preferred_solver=None):
        # L = 6 m, E = 30 GPa, I = 1e-3 m^4, w = -10 kN/m
        return CanonicalStructuralModel(
            model_id="ss-beam",
            nodes=[CanonicalNode("N1", 0.0, 0.0), CanonicalNode("N2", 6.0, 0.0)],
            members=[CanonicalMember("B1", "N1", "N2", E=30e9, A=0.1, Iy=1e-3, Iz=1e-3)],
            supports=[
                CanonicalSupport("N1", dx=True, dy=True),
                CanonicalSupport("N2", dy=True),
            ],
            distributed_loads=[MemberDistributedLoad("B1", direction="Fy", w1=-10_000.0)],
            preferred_solver=preferred_solver,
        )

    def test_1_simply_supported_beam_cross_solver(self):
        # Exact: R1 = R2 = 30,000 N; M_max = wL^2/8 = 45,000 N*m; V_max = 30,000 N
        res_ana = run_orchestrated_analysis(self._ss_beam_model("anastruct"))
        res_pyn = run_orchestrated_analysis(self._ss_beam_model("pynite"))

        for res in (res_ana, res_pyn):
            c = res["cases"][0]
            self.assertAlmostEqual(c["reactions"]["N1"]["fy"], 30_000.0, delta=50.0)
            self.assertAlmostEqual(c["reactions"]["N2"]["fy"], 30_000.0, delta=50.0)
            self.assertAlmostEqual(c["member_forces"]["B1"]["max_moment_z"], 45_000.0, delta=100.0)
            self.assertAlmostEqual(c["member_forces"]["B1"]["max_shear_y"], 30_000.0, delta=50.0)

    def test_2_cantilever_beam_cross_solver(self):
        # L = 4 m, P = -20 kN at tip, E = 200 GPa, I = 5e-4 m^4
        # Exact: R_y = 20,000 N, M_z = 80,000 N*m, tip dy = -P L^3 / (3 E I) = -0.0042667 m
        def make_cant(solver):
            return CanonicalStructuralModel(
                model_id="cantilever",
                nodes=[CanonicalNode("N1", 0.0, 0.0), CanonicalNode("N2", 4.0, 0.0)],
                members=[CanonicalMember("B1", "N1", "N2", E=200e9, A=0.01, Iy=5e-4, Iz=5e-4)],
                supports=[CanonicalSupport("N1", dx=True, dy=True, rz=True)],
                nodal_loads=[NodalLoad("N2", fy=-20_000.0)],
                preferred_solver=solver,
            )

        res_ana = run_orchestrated_analysis(make_cant("anastruct"))
        res_pyn = run_orchestrated_analysis(make_cant("pynite"))

        for res in (res_ana, res_pyn):
            c = res["cases"][0]
            self.assertAlmostEqual(c["reactions"]["N1"]["fy"], 20_000.0, delta=10.0)
            self.assertAlmostEqual(abs(c["reactions"]["N1"]["mz"]), 80_000.0, delta=50.0)
            self.assertAlmostEqual(c["member_forces"]["B1"]["max_moment_z"], 80_000.0, delta=50.0)
            self.assertAlmostEqual(c["node_displacements"]["N2"]["dy"], -0.0042667, delta=1e-5)

    def test_3_portal_frame_2d_cross_solver(self):
        # 2D portal frame: 4m high, 6m wide, fixed bases, 15 kN lateral at N2, -10 kN/m on beam
        def make_portal(solver):
            return CanonicalStructuralModel(
                model_id="portal-2d",
                nodes=[
                    CanonicalNode("N1", 0.0, 0.0),
                    CanonicalNode("N2", 0.0, 4.0),
                    CanonicalNode("N3", 6.0, 4.0),
                    CanonicalNode("N4", 6.0, 0.0),
                ],
                members=[
                    CanonicalMember("C1", "N1", "N2", E=30e9, A=0.09, Iy=6.75e-4, Iz=6.75e-4),
                    CanonicalMember("B1", "N2", "N3", E=30e9, A=0.12, Iy=1.6e-3, Iz=1.6e-3),
                    CanonicalMember("C2", "N4", "N3", E=30e9, A=0.09, Iy=6.75e-4, Iz=6.75e-4),
                ],
                supports=[
                    CanonicalSupport("N1", dx=True, dy=True, rz=True),
                    CanonicalSupport("N4", dx=True, dy=True, rz=True),
                ],
                nodal_loads=[NodalLoad("N2", fx=15_000.0)],
                distributed_loads=[MemberDistributedLoad("B1", direction="Fy", w1=-10_000.0)],
                preferred_solver=solver,
            )

        c_ana = run_orchestrated_analysis(make_portal("anastruct"))["cases"][0]
        c_pyn = run_orchestrated_analysis(make_portal("pynite"))["cases"][0]

        # Global equilibrium: sum Rx = -15,000 N, sum Ry = +60,000 N
        sum_rx_ana = c_ana["reactions"]["N1"]["fx"] + c_ana["reactions"]["N4"]["fx"]
        sum_rx_pyn = c_pyn["reactions"]["N1"]["fx"] + c_pyn["reactions"]["N4"]["fx"]
        sum_ry_ana = c_ana["reactions"]["N1"]["fy"] + c_ana["reactions"]["N4"]["fy"]
        sum_ry_pyn = c_pyn["reactions"]["N1"]["fy"] + c_pyn["reactions"]["N4"]["fy"]

        self.assertAlmostEqual(sum_rx_ana, -15_000.0, delta=50.0)
        self.assertAlmostEqual(sum_rx_pyn, -15_000.0, delta=50.0)
        self.assertAlmostEqual(sum_ry_ana, 60_000.0, delta=50.0)
        self.assertAlmostEqual(sum_ry_pyn, 60_000.0, delta=50.0)
        self.assertAlmostEqual(
            c_ana["node_displacements"]["N2"]["dx"],
            c_pyn["node_displacements"]["N2"]["dx"],
            delta=5e-4,
        )

    def test_4_3d_frame_routes_to_pynite(self):
        model = CanonicalStructuralModel(
            model_id="frame-3d",
            nodes=[
                CanonicalNode("N1", 0.0, 0.0, 0.0),
                CanonicalNode("N2", 0.0, 3.0, 0.0),
                CanonicalNode("N3", 4.0, 3.0, 0.0),
                CanonicalNode("N4", 4.0, 0.0, 0.0),
                CanonicalNode("N5", 0.0, 3.0, 4.0),
                CanonicalNode("N6", 0.0, 0.0, 4.0),
            ],
            members=[
                CanonicalMember("C1", "N1", "N2", E=30e9, A=0.09, Iy=6.75e-4, Iz=6.75e-4),
                CanonicalMember("C2", "N4", "N3", E=30e9, A=0.09, Iy=6.75e-4, Iz=6.75e-4),
                CanonicalMember("C3", "N6", "N5", E=30e9, A=0.09, Iy=6.75e-4, Iz=6.75e-4),
                CanonicalMember("BX", "N2", "N3", E=30e9, A=0.12, Iy=1.6e-3, Iz=1.6e-3),
                CanonicalMember("BZ", "N2", "N5", E=30e9, A=0.12, Iy=1.6e-3, Iz=1.6e-3),
            ],
            supports=[
                CanonicalSupport("N1", dx=True, dy=True, dz=True, rx=True, ry=True, rz=True),
                CanonicalSupport("N4", dx=True, dy=True, dz=True, rx=True, ry=True, rz=True),
                CanonicalSupport("N6", dx=True, dy=True, dz=True, rx=True, ry=True, rz=True),
            ],
            nodal_loads=[NodalLoad("N2", fy=-50_000.0, fz=10_000.0)],
        )
        res = run_orchestrated_analysis(model)
        self.assertEqual(res["solver_key"], "pynite")
        self.assertEqual(res["dimension"], "3d")
        c = res["cases"][0]
        total_ry = sum(c["reactions"][nid]["fy"] for nid in ("N1", "N4", "N6"))
        total_rz = sum(c["reactions"][nid]["fz"] for nid in ("N1", "N4", "N6"))
        self.assertAlmostEqual(total_ry, 50_000.0, delta=50.0)
        self.assertAlmostEqual(total_rz, -10_000.0, delta=50.0)

    def test_5_and_6_multiple_load_cases_and_combinations(self):
        model = CanonicalStructuralModel(
            model_id="multi-case",
            nodes=[CanonicalNode("N1", 0.0, 0.0), CanonicalNode("N2", 4.0, 0.0)],
            members=[CanonicalMember("B1", "N1", "N2", E=30e9, A=0.1, Iy=1e-3, Iz=1e-3)],
            supports=[CanonicalSupport("N1", dx=True, dy=True, rz=True)],
            nodal_loads=[
                NodalLoad("N2", fy=-10_000.0, case_id="DL"),
                NodalLoad("N2", fy=-5_000.0, case_id="LL"),
            ],
            load_combinations=[
                LoadCombination("SLS", {"DL": 1.0, "LL": 1.0}),
                LoadCombination("ULS", {"DL": 1.35, "LL": 1.5}),
            ],
        )
        res = run_orchestrated_analysis(model)
        by_id = {c["case_id"]: c for c in res["cases"]}
        self.assertIn("SLS", by_id)
        self.assertIn("ULS", by_id)
        self.assertAlmostEqual(by_id["SLS"]["reactions"]["N1"]["fy"], 15_000.0, delta=10.0)
        self.assertAlmostEqual(by_id["ULS"]["reactions"]["N1"]["fy"], 1.35 * 10_000.0 + 1.5 * 5_000.0, delta=10.0)

    def test_7_unsupported_analysis_case_rejected(self):
        # Asking anaStruct to analyze a plate model must raise actionable error
        plate_model = CanonicalStructuralModel(
            model_id="plate-err",
            nodes=[
                CanonicalNode("N1", 0, 0, 0), CanonicalNode("N2", 2, 0, 0),
                CanonicalNode("N3", 2, 2, 0), CanonicalNode("N4", 0, 2, 0),
            ],
            members=[],
            plates=[CanonicalPlate("P1", ("N1", "N2", "N3", "N4"), thickness=0.2, E=30e9)],
            supports=[
                CanonicalSupport("N1", dx=True, dy=True, dz=True),
                CanonicalSupport("N2", dy=True, dz=True),
                CanonicalSupport("N3", dz=True),
            ],
            preferred_solver="anastruct",
        )
        with self.assertRaises(SolverOrchestratorError) as ctx:
            run_orchestrated_analysis(plate_model)
        self.assertIn("plate", str(ctx.exception).lower())

    def test_8_unit_normalization_mm_kN_MPa(self):
        # 4000 mm cantilever, -20 kN tip load, E = 200,000 MPa, I = 5e8 mm^4
        model = CanonicalStructuralModel(
            model_id="units-mm",
            nodes=[CanonicalNode("N1", 0.0, 0.0), CanonicalNode("N2", 4000.0, 0.0)],
            members=[CanonicalMember("B1", "N1", "N2", E=200_000.0, A=10_000.0, Iy=5e8, Iz=5e8)],
            supports=[CanonicalSupport("N1", dx=True, dy=True, rz=True)],
            nodal_loads=[NodalLoad("N2", fy=-20.0)],
            length_unit="mm",
            force_unit="kN",
            stress_unit="MPa",
        )
        res = run_orchestrated_analysis(model)
        c = res["cases"][0]
        self.assertAlmostEqual(c["reactions"]["N1"]["fy"], 20_000.0, delta=10.0)
        self.assertAlmostEqual(c["node_displacements"]["N2"]["dy"], -0.0042667, delta=1e-5)


if __name__ == "__main__":
    unittest.main()
