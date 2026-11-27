"""
Unit & integration tests for the deterministic Drawing Intelligence pipeline,
QS measurements, and Electrical Intelligence placement.
"""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

import ezdxf

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from drawing_intelligence.units import detect_units
from drawing_intelligence.ingestion import ingest_drawing
from drawing_intelligence.spatial import interpret_spatial
from drawing_intelligence.classifier import classify_sheet
from drawing_intelligence.structural_proposals import generate_proposals
from drawing_intelligence.qs_measurements import measure_from_spatial
from electrical_intelligence.router import _place_devices_for_rooms


def _make_sample_plan_dxf(path: Path) -> Path:
    """Create a deterministic 6m x 4m two-room double-line wall DXF in mm."""
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 4
    msp = doc.modelspace()
    doc.layers.add("A-WALL")
    doc.layers.add("S-COL")
    doc.layers.add("A-GRID")

    # Outer double-line walls (200 mm thick, 6000 x 4000 mm)
    # Bottom wall
    msp.add_line((0, 0), (6000, 0), dxfattribs={"layer": "A-WALL"})
    msp.add_line((0, 200), (6000, 200), dxfattribs={"layer": "A-WALL"})
    # Top wall
    msp.add_line((0, 3800), (6000, 3800), dxfattribs={"layer": "A-WALL"})
    msp.add_line((0, 4000), (6000, 4000), dxfattribs={"layer": "A-WALL"})
    # Left wall
    msp.add_line((0, 0), (0, 4000), dxfattribs={"layer": "A-WALL"})
    msp.add_line((200, 0), (200, 4000), dxfattribs={"layer": "A-WALL"})
    # Right wall
    msp.add_line((5800, 0), (5800, 4000), dxfattribs={"layer": "A-WALL"})
    msp.add_line((6000, 0), (6000, 4000), dxfattribs={"layer": "A-WALL"})
    # Internal partition at x = 3000 (150 mm thick)
    msp.add_line((2925, 200), (2925, 3800), dxfattribs={"layer": "A-WALL"})
    msp.add_line((3075, 200), (3075, 3800), dxfattribs={"layer": "A-WALL"})

    # Explicit columns at corners
    for cx, cy in [(100, 100), (5900, 100), (100, 3900), (5900, 3900)]:
        msp.add_circle((cx, cy), radius=150, dxfattribs={"layer": "S-COL"})

    # Labels
    msp.add_text("LIVING ROOM", dxfattribs={"insert": (1500, 2000), "height": 150})
    msp.add_text("BEDROOM 1", dxfattribs={"insert": (4500, 2000), "height": 150})
    msp.add_text("6000 mm", dxfattribs={"insert": (3000, -300), "height": 120})

    doc.saveas(str(path))
    return path


class TestDrawingIntelligence(unittest.TestCase):
    def test_detect_units_mm(self):
        rep = detect_units(declared_code=4, label_heights=[150.0, 200.0], plan_window=(0, 0, 6000, 4000))
        self.assertEqual(rep.detected, "mm")
        self.assertAlmostEqual(rep.to_m, 0.001, places=5)

    def test_detect_units_metres(self):
        rep = detect_units(declared_code=6, label_heights=[0.15, 0.2], plan_window=(0, 0, 6.0, 4.0))
        self.assertEqual(rep.detected, "m")
        self.assertAlmostEqual(rep.to_m, 1.0, places=5)

    def test_full_pipeline_dxf(self):
        with tempfile.TemporaryDirectory() as tmp:
            dxf_path = _make_sample_plan_dxf(Path(tmp) / "sample_plan.dxf")
            doc = ingest_drawing(dxf_path)
            self.assertEqual(doc.file_format, "dxf")
            self.assertEqual(len(doc.sheets), 1)
            self.assertEqual(doc.units_report.detected, "mm")

            classified = classify_sheet(doc.sheets[0])
            self.assertGreaterEqual(classified.summary.get("column", 0), 4)

            spatial = interpret_spatial(doc)
            self.assertGreaterEqual(len(spatial.walls), 4)
            self.assertGreaterEqual(len(spatial.columns), 4)
            self.assertGreaterEqual(len(spatial.rooms), 2)

            proposals = generate_proposals(spatial)
            self.assertGreaterEqual(len(proposals.columns), 4)
            self.assertGreaterEqual(len(proposals.slabs), 2)
            self.assertEqual(len(proposals.supports), len(proposals.columns))

            qs = measure_from_spatial(spatial)
            self.assertGreater(qs.total_gfa_m2, 10.0)
            self.assertGreater(qs.total_wall_length_m, 10.0)

            rooms_payload = [
                {
                    "id": r.id,
                    "label": r.label,
                    "area": r.area,
                    "centroid": list(r.centroid),
                    "boundary": [list(p) for p in r.boundary],
                }
                for r in spatial.rooms
            ]
            elec = _place_devices_for_rooms(rooms_payload, socket_spacing_m=3.5, max_circuit_load_va=3200.0)
            self.assertGreaterEqual(elec["summary"]["device_count"], 4)
            self.assertGreaterEqual(elec["summary"]["circuit_count"], 2)


if __name__ == "__main__":
    unittest.main()
