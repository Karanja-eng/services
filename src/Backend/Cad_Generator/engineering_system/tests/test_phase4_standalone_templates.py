"""
Tests for Phase 4 Standalone Template Adapters in TemplateAPI:
- water_tank
- sanitation
- civil_manhole
- pavings
- slab_plan (slab_plan_generator_v3)
- stair_detail_dxf (stair_dxf)
"""
import os
import sys
import unittest
from pathlib import Path

_CAD_GEN_ROOT = Path(__file__).resolve().parents[2]
if str(_CAD_GEN_ROOT) not in sys.path:
    sys.path.insert(0, str(_CAD_GEN_ROOT))

import ezdxf
from engineering_system.template_api import TemplateAPI


class TestStandaloneTemplateAdapters(unittest.TestCase):
    def _assert_valid_dxf(self, member_type: str, filename: str, params=None):
        out_path = str(_CAD_GEN_ROOT / "outputs_test" / filename)
        res = TemplateAPI.generate(member_type, params_dict=params, output_path=out_path)
        self.assertTrue(res.success, f"{member_type} failed: {res.errors}")
        self.assertIsNotNone(res.dxf_path)
        self.assertTrue(os.path.exists(res.dxf_path), f"Missing DXF at {res.dxf_path}")
        doc = ezdxf.readfile(res.dxf_path)
        self.assertGreater(len(list(doc.modelspace())), 0, f"{member_type} produced empty modelspace")

    def test_water_tank(self):
        self._assert_valid_dxf("water_tank", "standalone_water_tank.dxf")

    def test_sanitation(self):
        self._assert_valid_dxf("sanitation", "standalone_sanitation.dxf")

    def test_civil_manhole(self):
        self._assert_valid_dxf("civil_manhole", "standalone_manhole.dxf")

    def test_paving(self):
        out_dir = str(_CAD_GEN_ROOT / "outputs_test" / "standalone_paving")
        res = TemplateAPI.generate("paving", output_path=out_dir)
        self.assertTrue(res.success, f"paving failed: {res.errors}")
        self.assertTrue(os.path.exists(res.dxf_path))
        doc = ezdxf.readfile(res.dxf_path)
        self.assertGreater(len(list(doc.modelspace())), 0)

    def test_slab_plan(self):
        self._assert_valid_dxf("slab_plan", "standalone_slab_plan.dxf")

    def test_stair_detail_dxf(self):
        self._assert_valid_dxf("stair_detail_dxf", "standalone_stair_dxf.dxf")


if __name__ == "__main__":
    unittest.main()
