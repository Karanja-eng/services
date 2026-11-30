"""
verify_roof.py — Verification against source document values
Runs deterministic checks on generated geometry.
"""

import json
import math
import sys
import os
sys.path.insert(0, os.path.dirname(__file__))

from roof_components import (
    Batten, CommonRafter, deg_to_rad, pitch_rise, rafter_length
)
from roof_assembly import RoofParameters, RoofAssembly, RoofType
from roof_dxf import generate_dxf

PASS = "  [PASS]"
FAIL = "  [FAIL]"
INFO = "  [INFO]"


def approx(a, b, tol=1.0):
    return abs(a - b) <= tol


def run_all_tests():
    results = []

    # ------------------------------------------------------------------
    # TEST 1: Gauge formula — plain tiles (ROOFS.pdf p.52)
    # ------------------------------------------------------------------
    gauge = Batten.gauge_plain_tile(265, 65)
    expected = 100.0
    ok = approx(gauge, expected)
    results.append({
        "test": "Plain tile gauge formula",
        "formula": "Gauge = (265 - 65) / 2",
        "expected": expected,
        "got": gauge,
        "result": "PASS" if ok else "FAIL",
        "source": "ROOFS.pdf p.52"
    })
    print(f"{PASS if ok else FAIL} Plain tile gauge: (265-65)/2 = {gauge} mm (expected {expected})")

    # ------------------------------------------------------------------
    # TEST 2: Head-nailed slate gauge (ROOFS.pdf p.55)
    # 500 × 250 slates; gauge = (500 - (lap + 25)) / 2; shown as 200 mm
    # ------------------------------------------------------------------
    # Document shows gauge 200 for 500 long slates — need to back-calculate lap
    # From Fig.44: 300 mm under-eaves slate = G + L + 25; G appears 200 mm → L = 75 mm
    gauge_slate = Batten.gauge_head_nailed_slate(500, 75)
    expected_slate = 200.0
    ok = approx(gauge_slate, expected_slate)
    results.append({
        "test": "Head-nailed slate gauge (500×250, lap=75)",
        "formula": "Gauge = (500 - (75+25)) / 2",
        "expected": expected_slate,
        "got": gauge_slate,
        "result": "PASS" if ok else "FAIL",
        "source": "ROOFS.pdf p.55 Fig.44"
    })
    print(f"{PASS if ok else FAIL} Head-nailed slate gauge: {gauge_slate} mm (expected {expected_slate})")

    # ------------------------------------------------------------------
    # TEST 3: Centre-nailed slate gauge (ROOFS.pdf p.55)
    # 600 × 300 slates; gauge = (600 - 80) / 2; Fig.45 shows 260 mm
    # ------------------------------------------------------------------
    gauge_centre = Batten.gauge_centre_nailed_slate(600, 80)
    expected_centre = 260.0
    ok = approx(gauge_centre, expected_centre)
    results.append({
        "test": "Centre-nailed slate gauge (600×300, lap=80)",
        "formula": "Gauge = (600 - 80) / 2",
        "expected": expected_centre,
        "got": gauge_centre,
        "result": "PASS" if ok else "FAIL",
        "source": "ROOFS.pdf p.55 Fig.45"
    })
    print(f"{PASS if ok else FAIL} Centre-nailed slate gauge: {gauge_centre} mm (expected {expected_centre})")

    # ------------------------------------------------------------------
    # TEST 4: Single-lap tile gauges (ROOFS.pdf p.53)
    # Roll: 418 - 75 = 343; Trough: 413 - 75 = 338
    # ------------------------------------------------------------------
    gauge_roll = Batten.gauge_single_lap_tile(418, 75)
    gauge_trough = Batten.gauge_single_lap_tile(413, 75)
    for name, got, exp in [("Roll tile", gauge_roll, 343), ("Trough tile", gauge_trough, 338)]:
        ok = approx(got, exp)
        results.append({
            "test": f"Single-lap {name} gauge",
            "expected": exp,
            "got": got,
            "result": "PASS" if ok else "FAIL",
            "source": "ROOFS.pdf p.53"
        })
        print(f"{PASS if ok else FAIL} {name} gauge: {got} mm (expected {exp})")

    # ------------------------------------------------------------------
    # TEST 5: Span limits enforced for closed couple
    # ------------------------------------------------------------------
    params_over = RoofParameters(
        roof_type=RoofType.CLOSED_COUPLE,
        span_mm=6000,  # exceeds 4800 mm limit
        pitch_deg=35
    )
    asm_over = RoofAssembly(params_over)
    model_over = asm_over.to_model_json()
    has_error = any(c.get("result") == "fail" for c in model_over["validation"]["checks"])
    ok = has_error
    results.append({
        "test": "Span limit rejection (closed couple > 4800 mm)",
        "expected": "validation error",
        "got": "error" if has_error else "no error",
        "result": "PASS" if ok else "FAIL",
        "source": "ROOFS.pdf p.3, KR-003"
    })
    print(f"{PASS if ok else FAIL} Closed couple span >4800 mm rejected: {has_error}")

    # ------------------------------------------------------------------
    # TEST 6: Closed couple within span limit passes
    # ------------------------------------------------------------------
    params_ok = RoofParameters(
        roof_type=RoofType.CLOSED_COUPLE,
        span_mm=4800,
        pitch_deg=35,
        covering_type="plain_tiles"
    )
    asm_ok = RoofAssembly(params_ok)
    model_ok = asm_ok.to_model_json()
    has_error = any(c.get("result") == "fail" for c in model_ok["validation"]["checks"])
    ok = not has_error
    results.append({
        "test": "Closed couple 4800 mm passes validation",
        "expected": "pass",
        "got": "pass" if not has_error else "fail",
        "result": "PASS" if ok else "FAIL",
        "source": "ROOFS.pdf p.3, KR-003"
    })
    print(f"{PASS if ok else FAIL} Closed couple 4800mm validates: {not has_error}")

    # ------------------------------------------------------------------
    # TEST 7: Rise calculation — 4800 mm span at 35°
    # rise = (4800/2) * tan(35°) = 2400 * 0.70021 = 1680.5 mm
    # ------------------------------------------------------------------
    expected_rise = 2400 * math.tan(deg_to_rad(35))
    got_rise = model_ok["geometry"]["rise_mm"]
    ok = approx(got_rise, expected_rise)
    results.append({
        "test": "Rise calculation (4800mm span, 35°)",
        "formula": "(4800/2) × tan(35°)",
        "expected": round(expected_rise, 1),
        "got": got_rise,
        "result": "PASS" if ok else "FAIL",
        "source": "Derived geometry"
    })
    print(f"{PASS if ok else FAIL} Rise (4800@35°): {got_rise} mm (expected {round(expected_rise,1)})")

    # ------------------------------------------------------------------
    # TEST 8: Rafter length — 4800 mm span at 35°
    # half-span / cos(35°) = 2400 / 0.81915 = 2929.9 mm
    # ------------------------------------------------------------------
    expected_rafter = 2400 / math.cos(deg_to_rad(35))
    got_rafter = model_ok["geometry"]["rafter_length_mm"]
    ok = approx(got_rafter, expected_rafter)
    results.append({
        "test": "Rafter length (4800mm span, 35°, no eaves)",
        "formula": "(4800/2) / cos(35°)",
        "expected": round(expected_rafter, 1),
        "got": got_rafter,
        "result": "PASS" if ok else "FAIL",
        "source": "Derived geometry"
    })
    print(f"{PASS if ok else FAIL} Rafter (4800@35°): {got_rafter} mm (expected {round(expected_rafter,1)})")

    # ------------------------------------------------------------------
    # TEST 9: Covering minimum pitch check
    # Handmade tiles need ≥45°; model at 35° should fail
    # ------------------------------------------------------------------
    params_handmade = RoofParameters(
        roof_type=RoofType.CLOSED_COUPLE,
        span_mm=4000,
        pitch_deg=35,
        covering_type="handmade_clay_tiles"
    )
    asm_hm = RoofAssembly(params_handmade)
    model_hm = asm_hm.to_model_json()
    pitch_fail = any(
        c.get("check_id") == "COVERING_PITCH" and c.get("result") == "fail"
        for c in model_hm["validation"]["checks"]
    )
    ok = pitch_fail
    results.append({
        "test": "Handmade clay tiles at 35° rejected (min 45°)",
        "expected": "covering pitch fail",
        "got": "fail" if pitch_fail else "no fail",
        "result": "PASS" if ok else "FAIL",
        "source": "ROOFS.pdf p.47, KR-020"
    })
    print(f"{PASS if ok else FAIL} Handmade tiles 35° rejected: {pitch_fail}")

    # ------------------------------------------------------------------
    # TEST 10: DXF file generated and readable
    # ------------------------------------------------------------------
    params_purlin = RoofParameters(
        name="Purlin Double Roof — 7200mm Span",
        roof_type=RoofType.PURLIN_DOUBLE,
        span_mm=7200,
        building_length_mm=12000,
        pitch_deg=35,
        covering_type="plain_tiles"
    )
    asm_purlin = RoofAssembly(params_purlin)
    dxf_path = "/home/claude/roof_engine/outputs/purlin_double_roof.dxf"
    generated = generate_dxf(asm_purlin, dxf_path)
    dxf_ok = os.path.exists(dxf_path) and os.path.getsize(dxf_path) > 1000

    # Verify DXF is readable
    try:
        import ezdxf
        doc = ezdxf.readfile(dxf_path)
        entity_count = len(list(doc.modelspace()))
        dxf_readable = entity_count > 10
    except Exception as e:
        dxf_readable = False
        entity_count = 0

    ok = dxf_ok and dxf_readable
    results.append({
        "test": "Purlin double roof DXF generated and readable",
        "expected": "valid DXF file with entities",
        "got": f"file size {os.path.getsize(dxf_path) if dxf_ok else 0} bytes, "
               f"{entity_count} entities",
        "result": "PASS" if ok else "FAIL",
        "source": "Generated output"
    })
    print(f"{PASS if ok else FAIL} Purlin DXF: {entity_count} entities, file exists: {dxf_ok}")

    # Save model JSON for purlin roof
    model_purlin = asm_purlin.to_model_json()
    with open("/home/claude/roof_engine/outputs/purlin_double_roof_model.json", "w") as f:
        json.dump(model_purlin, f, indent=2)

    # ------------------------------------------------------------------
    # Summary
    # ------------------------------------------------------------------
    print("\n" + "=" * 60)
    passed = sum(1 for r in results if r["result"] == "PASS")
    failed = sum(1 for r in results if r["result"] == "FAIL")
    print(f"RESULTS: {passed} passed / {failed} failed / {len(results)} total")
    print("=" * 60)

    with open("/home/claude/roof_engine/outputs/validation_results.json", "w") as f:
        json.dump({
            "summary": {"passed": passed, "failed": failed, "total": len(results)},
            "tests": results
        }, f, indent=2)

    return passed, failed, results


if __name__ == "__main__":
    run_all_tests()
