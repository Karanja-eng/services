"""
Unit and Integration Tests for Scenario-Based Synthetic Data Generator (Phase 1).
Verifies:
  1. Grid and storey coordinates correctness.
  2. Vertical column alignment and continuity across storeys.
  3. Beam endpoints and clear spans match column supports.
  4. Slabs occupy designated bays and match bounding beam clearances.
  5. Foundations align concentrically with supported columns.
  6. Generated DXF geometry matches structured geometry and label JSON.
  7. Invalid scenarios are rejected with ScenarioConfigError.
  8. Output determinism and reproducibility.
"""

import os
import json
import shutil
import unittest
import ezdxf

from engineering_system.scenario import (
    BuildingScenarioConfig,
    ScenarioGenerator,
    ScenarioConfigError,
    generate_building_scenario,
)


class TestScenarioGenerator(unittest.TestCase):
    """Test suite for multi-storey RC frame building scenario generator."""

    @classmethod
    def setUpClass(cls):
        cls.test_out_dir = "outputs_test/scenario_test_01"
        if os.path.exists(cls.test_out_dir):
            try:
                shutil.rmtree(cls.test_out_dir)
            except Exception:
                pass

        cls.config = BuildingScenarioConfig(
            scenario_id="TEST_BLDG_01",
            building_name="Test 2-Storey 2x1 Bay Building",
            n_storeys=2,
            bays_x=[6000.0, 5000.0],
            bays_y=[5000.0],
            grid_labels_x=["A", "B", "C"],
            grid_labels_y=["1", "2"],
            storey_heights=[3500.0, 3200.0],
            column_width_mm=400.0,
            column_depth_mm=400.0,
            beam_width_mm=300.0,
            beam_depth_mm=600.0,
            slab_thickness_mm=200.0,
            pad_lx_mm=2000.0,
            pad_ly_mm=2000.0,
            pad_depth_mm=500.0,
        )
        cls.result = generate_building_scenario(
            config=cls.config,
            seed=42,
            out_dir=cls.test_out_dir,
        )

    def test_scenario_generation_success(self):
        self.assertTrue(self.result.success, f"Scenario generation failed: {self.result.errors}")
        self.assertTrue(os.path.exists(self.test_out_dir))

        # Check required files
        self.assertTrue(os.path.exists(os.path.join(self.test_out_dir, "scenario.json")))
        self.assertTrue(os.path.exists(os.path.join(self.test_out_dir, "geometry.json")))
        self.assertTrue(os.path.exists(os.path.join(self.test_out_dir, "validation.json")))
        self.assertTrue(os.path.exists(os.path.join(self.test_out_dir, "manifest.json")))
        self.assertTrue(os.path.isdir(os.path.join(self.test_out_dir, "members")))
        self.assertTrue(os.path.isdir(os.path.join(self.test_out_dir, "labels")))

    def test_grid_and_storey_coordinates(self):
        with open(os.path.join(self.test_out_dir, "geometry.json")) as f:
            geom = json.load(f)

        grid = geom["grid"]
        self.assertEqual(grid["axes_x"]["A"], 0.0)
        self.assertEqual(grid["axes_x"]["B"], 6000.0)
        self.assertEqual(grid["axes_x"]["C"], 11000.0)
        self.assertEqual(grid["axes_y"]["1"], 0.0)
        self.assertEqual(grid["axes_y"]["2"], 5000.0)

        storeys = geom["storeys"]
        self.assertEqual(len(storeys), 3)  # Level 0, Level 1, Level 2
        self.assertEqual(storeys[0]["elevation_mm"], 0.0)
        self.assertEqual(storeys[1]["elevation_mm"], 3500.0)
        self.assertEqual(storeys[2]["elevation_mm"], 6700.0)

    def test_column_vertical_alignment_and_continuity(self):
        with open(os.path.join(self.test_out_dir, "geometry.json")) as f:
            geom = json.load(f)

        members = geom["members"]
        # 3x2 = 6 column stacks across 2 storeys = 12 columns
        col_l1 = members["COL_A1_L1"]
        col_l2 = members["COL_A1_L2"]

        # Plan coordinates must align exactly
        self.assertEqual(col_l1["origin_3d"][0], col_l2["origin_3d"][0])
        self.assertEqual(col_l1["origin_3d"][1], col_l2["origin_3d"][1])

        # Vertical elevation continuity
        self.assertEqual(col_l1["bounding_box_3d"]["max_z"], col_l2["bounding_box_3d"]["min_z"])
        self.assertEqual(col_l1["bounding_box_3d"]["min_z"], 0.0)
        self.assertEqual(col_l1["bounding_box_3d"]["max_z"], 3500.0)
        self.assertEqual(col_l2["bounding_box_3d"]["min_z"], 3500.0)
        self.assertEqual(col_l2["bounding_box_3d"]["max_z"], 6700.0)

        # Connection exists in connections list
        col_conns = [
            c for c in geom["connections"]
            if c["connection_type"] == "COLUMN_COLUMN"
            and c["primary_member_id"] == "COL_A1_L1"
            and c["secondary_member_id"] == "COL_A1_L2"
        ]
        self.assertEqual(len(col_conns), 1)

    def test_beam_endpoints_and_spans(self):
        with open(os.path.join(self.test_out_dir, "geometry.json")) as f:
            geom = json.load(f)

        members = geom["members"]
        # Beam between A and B on line 1 at Level 1: bay is 6000, cols are 400 wide
        # Clear span = 6000 - 400 = 5600
        beam_ab = members["BEAM_X_A_B_1_L1"]
        self.assertEqual(beam_ab["params"]["span_clear_mm"], 5600.0)
        self.assertEqual(beam_ab["params"]["support_left_width_mm"], 400.0)
        self.assertEqual(beam_ab["params"]["support_right_width_mm"], 400.0)

        # Connected to columns
        self.assertIn("COL_A1_L1", beam_ab["connected_members"])
        self.assertIn("COL_B1_L1", beam_ab["connected_members"])

        # Beam between B and C on line 1 at Level 1: bay is 5000, cols are 400 wide
        # Clear span = 5000 - 400 = 4600
        beam_bc = members["BEAM_X_B_C_1_L1"]
        self.assertEqual(beam_bc["params"]["span_clear_mm"], 4600.0)

    def test_slabs_occupy_correct_bays(self):
        with open(os.path.join(self.test_out_dir, "geometry.json")) as f:
            geom = json.load(f)

        members = geom["members"]
        # Bay AB / 1-2 at Level 1
        slab_ab = members["SLAB_BAY_AB_12_L1"]
        # Bay span X = 6000 - 300 (beam) = 5700; Bay span Y = 5000 - 300 = 4700
        # Primary span = min(5700, 4700) = 4700
        self.assertEqual(slab_ab["params"]["span_clear_mm"], 4700.0)
        self.assertEqual(slab_ab["params"]["thickness_mm"], 200.0)

        # Bounding beams
        self.assertIn("BEAM_X_A_B_1_L1", slab_ab["connected_members"])
        self.assertIn("BEAM_X_A_B_2_L1", slab_ab["connected_members"])
        self.assertIn("BEAM_Y_A_1_2_L1", slab_ab["connected_members"])
        self.assertIn("BEAM_Y_B_1_2_L1", slab_ab["connected_members"])

    def test_foundations_align_with_columns(self):
        with open(os.path.join(self.test_out_dir, "geometry.json")) as f:
            geom = json.load(f)

        members = geom["members"]
        pad_a1 = members["PAD_A1"]
        col_a1 = members["COL_A1_L1"]

        # Concentric
        self.assertEqual(pad_a1["origin_3d"][0], col_a1["origin_3d"][0])
        self.assertEqual(pad_a1["origin_3d"][1], col_a1["origin_3d"][1])
        self.assertEqual(pad_a1["bounding_box_3d"]["max_z"], col_a1["bounding_box_3d"]["min_z"])

        # Stubs match column dimensions
        self.assertEqual(pad_a1["params"]["cx_mm"], col_a1["params"]["width_mm"])
        self.assertEqual(pad_a1["params"]["cy_mm"], col_a1["params"]["depth_mm"])

    def test_dxf_geometry_matches_labels_and_model(self):
        # Open generated DXF for BEAM_X_A_B_1_L1
        dxf_path = os.path.join(self.test_out_dir, "members", "BEAM_X_A_B_1_L1.dxf")
        label_path = os.path.join(self.test_out_dir, "labels", "BEAM_X_A_B_1_L1_label.json")

        self.assertTrue(os.path.exists(dxf_path))
        self.assertTrue(os.path.exists(label_path))

        with open(label_path) as f:
            label = json.load(f)

        self.assertEqual(label["parameters"]["span_clear_mm"], 5600.0)
        self.assertEqual(label["geometry_metadata"]["span_clear_mm"], 5600.0)
        self.assertEqual(label["geometry_metadata"]["width_mm"], 300.0)
        self.assertEqual(label["geometry_metadata"]["depth_mm"], 600.0)

        # Inspect DXF entities with ezdxf
        doc = ezdxf.readfile(dxf_path)
        texts = [e.dxf.text for e in doc.modelspace() if e.dxftype() == "TEXT"]

        # Dimension texts in DXF must include section width and depth
        self.assertIn("300", texts)
        self.assertIn("600", texts)

        # Open Pad DXF
        pad_dxf_path = os.path.join(self.test_out_dir, "members", "PAD_A1.dxf")
        pad_doc = ezdxf.readfile(pad_dxf_path)
        pad_texts = [e.dxf.text for e in pad_doc.modelspace() if e.dxftype() == "TEXT"]
        self.assertIn("2000", pad_texts)
        self.assertIn("500", pad_texts)

    def test_validation_report_integrity(self):
        val_path = os.path.join(self.test_out_dir, "validation.json")
        with open(val_path) as f:
            val = json.load(f)

        self.assertTrue(val["valid"])
        self.assertTrue(val["rule_checks"]["columns_vertically_aligned"])
        self.assertTrue(val["rule_checks"]["columns_elevation_continuous"])
        self.assertTrue(val["rule_checks"]["foundations_concentric_with_columns"])
        self.assertTrue(val["rule_checks"]["beams_supported_by_columns"])
        self.assertTrue(val["rule_checks"]["connection_topology_valid"])
        self.assertEqual(len(val["errors"]), 0)

    def test_provenance_tracking(self):
        manifest_path = os.path.join(self.test_out_dir, "manifest.json")
        with open(manifest_path) as f:
            manifest = json.load(f)

        prov = manifest["provenance_summary"]
        self.assertGreater(prov["user_specified"], 0)
        self.assertGreater(prov["grid_derived"], 0)
        self.assertGreater(prov["engineering_default"], 0)

        # Check a specific member label provenance
        with open(os.path.join(self.test_out_dir, "labels", "COL_A1_L1_label.json")) as f:
            col_label = json.load(f)
        self.assertEqual(col_label["parameter_provenance"]["height_mm"], "grid_derived")
        self.assertEqual(col_label["parameter_provenance"]["width_mm"], "user_specified")
        self.assertEqual(col_label["parameter_provenance"]["cover_nominal_mm"], "engineering_default")

    def test_invalid_scenarios_rejected(self):
        # 1. Zero storeys
        with self.assertRaises(ScenarioConfigError):
            BuildingScenarioConfig(n_storeys=0).validate()

        # 2. Negative bay length
        with self.assertRaises(ScenarioConfigError):
            BuildingScenarioConfig(bays_x=[-5000.0]).validate()

        # 3. Column wider than bay
        with self.assertRaises(ScenarioConfigError):
            BuildingScenarioConfig(bays_x=[400.0], column_width_mm=500.0).validate()

        # 4. Pad footing smaller than column
        with self.assertRaises(ScenarioConfigError):
            BuildingScenarioConfig(column_width_mm=600.0, pad_lx_mm=500.0).validate()

        # 5. Beam depth shallower than slab
        with self.assertRaises(ScenarioConfigError):
            BuildingScenarioConfig(beam_depth_mm=150.0, slab_thickness_mm=200.0).validate()

    def test_determinism_and_reproducibility(self):
        dir_a = "outputs_test/scenario_det_a"
        dir_b = "outputs_test/scenario_det_b"
        if os.path.exists(dir_a):
            shutil.rmtree(dir_a)
        if os.path.exists(dir_b):
            shutil.rmtree(dir_b)

        cfg = BuildingScenarioConfig(scenario_id="DET_TEST", bays_x=[5000.0], bays_y=[4000.0], grid_labels_x=["A", "B"], grid_labels_y=["1", "2"], storey_heights=[3200.0], n_storeys=1)
        res_a = generate_building_scenario(config=cfg, seed=777, out_dir=dir_a)
        res_b = generate_building_scenario(config=cfg, seed=777, out_dir=dir_b)

        self.assertTrue(res_a.success)
        self.assertTrue(res_b.success)

        # geometry.json must be identical
        with open(os.path.join(dir_a, "geometry.json")) as fa, open(os.path.join(dir_b, "geometry.json")) as fb:
            self.assertEqual(fa.read(), fb.read())

        # scenario.json must be identical
        with open(os.path.join(dir_a, "scenario.json")) as fa, open(os.path.join(dir_b, "scenario.json")) as fb:
            self.assertEqual(fa.read(), fb.read())


if __name__ == "__main__":
    unittest.main()
