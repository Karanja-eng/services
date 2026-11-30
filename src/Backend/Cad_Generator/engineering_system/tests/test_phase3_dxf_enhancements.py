"""
Tests for Phase 3 DXF Engine Enhancements:
- 3.1 XDATA Provenance (FundiXDataWriter / FundiXDataReader)
- 3.2 Engineering Hatch Library (hatches.py)
- 3.3 DXF Rasterization (rendering/rasterizer.py)
- 3.4 Title Blocks & Paper Space (drawing/sheet.py)
- 3.5 Annotations & Bent Rebar Geometry (drawing/dxf.py)
"""
import os
import sys
import unittest
from pathlib import Path

_CAD_GEN_ROOT = Path(__file__).resolve().parents[2]
if str(_CAD_GEN_ROOT) not in sys.path:
    sys.path.insert(0, str(_CAD_GEN_ROOT))

import ezdxf
from engineering_system.drawing.dxf import DXFDocument
from engineering_system.drawing.xdata import FundiXDataWriter, FundiXDataReader, EngineeringXData, FUNDI_APP_ID
from engineering_system.drawing.hatches import MATERIAL_HATCHES, validate_hatch_patterns, get_material_hatch
from engineering_system.drawing.sheet import FundiSheetBuilder, TitleBlockData, RevisionEntry, SHEET_SIZES_MM
from engineering_system.rendering.rasterizer import DXFRasterizer
from engineering_system.template_api import TemplateAPI


class TestXDataProvenance(unittest.TestCase):
    def test_xdata_round_trip(self):
        dxf = DXFDocument()
        line = dxf.add_line((0, 0), (6000, 0), layer="CONCRETE")
        meta = EngineeringXData(
            object_id="beam-uuid-001",
            member_type="beam",
            dimensions={"span_clear_mm": 6000.0, "width_mm": 300.0, "depth_mm": 600.0},
            reinforcement={"bot": "4H25", "links": "H10@200"},
            material_grades={"concrete": "C30/37", "steel": "B500B"},
            code_checks={"status": "PASS", "utilization": 0.72},
        )
        FundiXDataWriter.attach(dxf.doc, line, meta)

        out_path = str(_CAD_GEN_ROOT / "outputs_test" / "test_xdata_roundtrip.dxf")
        dxf.save(out_path)

        doc2 = ezdxf.readfile(out_path)
        self.assertIn(FUNDI_APP_ID, doc2.appids)
        records = FundiXDataReader.read_document(doc2)
        self.assertEqual(len(records), 1)
        self.assertEqual(records[0]["metadata"]["object_id"], "beam-uuid-001")
        self.assertEqual(records[0]["metadata"]["dimensions"]["span_clear_mm"], 6000.0)
        found = FundiXDataReader.find_by_object_id(doc2, "beam-uuid-001")
        self.assertEqual(len(found), 1)


class TestEngineeringHatches(unittest.TestCase):
    def test_all_material_patterns_available_in_ezdxf(self):
        status = validate_hatch_patterns()
        for mat in (
            "concrete", "soil", "compacted_fill", "hardcore", "blinding",
            "steel", "masonry", "timber", "insulation", "waterproofing",
        ):
            self.assertIn(mat, status)
            self.assertTrue(status[mat], f"Pattern for '{mat}' missing in ezdxf")

    def test_unknown_material_raises_never_substitutes(self):
        with self.assertRaises(ValueError):
            get_material_hatch("unobtanium")

    def test_apply_material_hatch_to_dxf(self):
        dxf = DXFDocument()
        pts = [(0, 0), (1000, 0), (1000, 500), (0, 500)]
        h = dxf.add_material_hatch(pts, "concrete")
        self.assertEqual(h.dxf.pattern_name, MATERIAL_HATCHES["concrete"].pattern_name)


class TestDXFRasterizer(unittest.TestCase):
    def test_dxf_to_png_bytes_and_svg(self):
        dxf_path = str(_CAD_GEN_ROOT / "outputs_test" / "raster_beam.dxf")
        png_path = str(_CAD_GEN_ROOT / "outputs_test" / "raster_beam.png")
        svg_path = str(_CAD_GEN_ROOT / "outputs_test" / "raster_beam.svg")

        res = TemplateAPI.generate("beam", {"span_clear_mm": 5000.0}, output_path=dxf_path)
        self.assertTrue(res.success)

        png_bytes = DXFRasterizer.dxf_to_png_bytes(dxf_path, dpi=100)
        self.assertTrue(png_bytes.startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertGreater(len(png_bytes), 1000)

        DXFRasterizer.dxf_to_png(dxf_path, png_path, dpi=100)
        self.assertTrue(os.path.exists(png_path))

        DXFRasterizer.dxf_to_svg(dxf_path, svg_path)
        self.assertTrue(os.path.exists(svg_path))
        with open(svg_path, encoding="utf-8") as f:
            svg_txt = f.read()
        self.assertIn("<svg", svg_txt)


class TestPaperSpaceSheetsAndAnnotations(unittest.TestCase):
    def test_all_iso_sheet_layouts_and_viewports(self):
        dxf = DXFDocument()
        dxf.add_polyline([(0, 0), (6000, 0), (6000, 600), (0, 600)], is_closed=True)
        dxf.setup_engineering_dimstyle()
        dxf.add_bent_rebar([(50, 50), (50, 550), (5950, 550), (5950, 50)], bar_dia_mm=20.0)
        dxf.add_rebar_leader([(3000, 550), (3200, 700), (3500, 700)], "4H20-01-T1")

        tb = TitleBlockData(
            drawing_number="FD-B01",
            project_name="Nairobi Tower",
            drawing_title="Beam B1 Detail",
            revision="B",
            drawing_scale="1:20",
            client="Fundi Client",
            revisions=[RevisionEntry("A", "2026-11-28", "Initial issue", "Eng"), RevisionEntry("B", "2026-11-29", "Updated", "Eng")],
        )
        for sz in SHEET_SIZES_MM:
            layout = FundiSheetBuilder.create_sheet(dxf.doc, sheet_size=sz, title_data=tb)
            self.assertEqual(layout.name, f"Fundi_{sz}")

        out_path = str(_CAD_GEN_ROOT / "outputs_test" / "test_sheets.dxf")
        dxf.save(out_path)
        doc2 = ezdxf.readfile(out_path)
        for sz in SHEET_SIZES_MM:
            self.assertIn(f"Fundi_{sz}", doc2.layouts)


if __name__ == "__main__":
    unittest.main()
