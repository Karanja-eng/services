"""
Complete DXF Auditor and Analysis Script for CAD_Builder Forensic Recovery.
Audits outputs/, standalone DXFs, and Claude reference DXFs.
"""
import os
import sys
import math
from collections import defaultdict
import ezdxf
from ezdxf.audit import Auditor

repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if repo_root not in sys.path:
    sys.path.insert(0, repo_root)

from engineering_system.drawing.standards import STANDARD_LAYERS, STANDARD_TEXT_HEIGHTS_MM

def get_dxf_files():
    groups = {
        "canonical_outputs": [],
        "claude_references": [],
        "standalone_packages": [],
        "test_outputs": []
    }
    
    # 1. outputs/
    if os.path.exists("outputs"):
        for f in sorted(os.listdir("outputs")):
            if f.lower().endswith(".dxf"):
                groups["canonical_outputs"].append(os.path.join("outputs", f))
                
    # 2. claude_generators/
    if os.path.exists("claude_generators"):
        for f in sorted(os.listdir("claude_generators")):
            if f.lower().endswith(".dxf"):
                groups["claude_references"].append(os.path.join("claude_generators", f))
                
    # 3. standalone packages
    standalone_candidates = [
        "beam_template/beam_template_v2.dxf",
        "column_base_B1a_package/column_base_B1a.dxf",
        "stair_dxf/stair_dxf/drg1_stair.dxf",
        "stair_dxf/stair_dxf/drg2_stair.dxf",
    ]
    for sc in standalone_candidates:
        if os.path.exists(sc):
            groups["standalone_packages"].append(sc)
            
    # water_tank_template_project/out/*.dxf
    wt_out = os.path.join("water_tank_template_project", "out")
    if os.path.exists(wt_out):
        for f in sorted(os.listdir(wt_out)):
            if f.lower().endswith(".dxf"):
                groups["standalone_packages"].append(os.path.join(wt_out, f))
                
    # 4. outputs_test/*.dxf
    if os.path.exists("outputs_test"):
        for f in sorted(os.listdir("outputs_test")):
            if f.lower().endswith(".dxf"):
                groups["test_outputs"].append(os.path.join("outputs_test", f))
                
    return groups

def audit_single_dxf(file_path):
    rel_path = os.path.relpath(file_path)
    res = {
        "file": rel_path,
        "valid": False,
        "load_error": None,
        "audit_errors": [],
        "audit_fixes": [],
        "layers": set(),
        "layer_entity_counts": defaultdict(int),
        "text_heights": [],
        "text_count": 0,
        "zero_text": False,
        "dim_count": 0,
        "zero_dims": 0,
        "bbox": None,
        "total_entities": 0,
        "entity_types": defaultdict(int)
    }
    
    try:
        doc = ezdxf.readfile(file_path)
        res["valid"] = True
    except Exception as e:
        res["load_error"] = str(e)
        return res
        
    try:
        auditor = doc.audit()
        for err in auditor.errors:
            res["audit_errors"].append(str(err))
        for fix in auditor.fixes:
            res["audit_fixes"].append(str(fix))
    except Exception as e:
        res["audit_errors"].append(f"Audit exception: {e}")
        
    msp = doc.modelspace()
    
    # Text heights and entities
    min_x, min_y = float("inf"), float("inf")
    max_x, max_y = float("-inf"), float("-inf")
    
    for entity in msp:
        res["total_entities"] += 1
        etype = entity.dxftype()
        res["entity_types"][etype] += 1
        layer = entity.dxf.layer if entity.dxf.hasattr("layer") else "0"
        res["layers"].add(layer)
        res["layer_entity_counts"][layer] += 1
        
        # Check text
        if etype in ("TEXT", "MTEXT"):
            res["text_count"] += 1
            h = None
            if entity.dxf.hasattr("height"):
                h = entity.dxf.height
            elif etype == "MTEXT" and entity.dxf.hasattr("char_height"):
                h = entity.dxf.char_height
            if h is not None:
                res["text_heights"].append(round(float(h), 4))
                
        # Check dimensions
        if etype == "DIMENSION":
            res["dim_count"] += 1
            # Check measurement
            meas = None
            if entity.dxf.hasattr("actual_measurement"):
                meas = entity.dxf.actual_measurement
            if meas is not None and abs(meas) < 1e-6:
                res["zero_dims"] += 1
                
        # Approximate bounding box
        try:
            if entity.dxf.hasattr("insert"):
                pt = entity.dxf.insert
                min_x = min(min_x, pt.x)
                max_x = max(max_x, pt.x)
                min_y = min(min_y, pt.y)
                max_y = max(max_y, pt.y)
            elif entity.dxf.hasattr("start") and entity.dxf.hasattr("end"):
                for pt in (entity.dxf.start, entity.dxf.end):
                    min_x = min(min_x, pt.x)
                    max_x = max(max_x, pt.x)
                    min_y = min(min_y, pt.y)
                    max_y = max(max_y, pt.y)
            elif etype == "LWPOLYLINE":
                for pt in entity.get_points(format="xy"):
                    min_x = min(min_x, pt[0])
                    max_x = max(max_x, pt[0])
                    min_y = min(min_y, pt[1])
                    max_y = max(max_y, pt[1])
        except Exception:
            pass
            
    if min_x != float("inf"):
        res["bbox"] = (round(min_x, 2), round(min_y, 2), round(max_x, 2), round(max_y, 2))
        
    res["zero_text"] = (res["text_count"] == 0)
    return res

def run_full_audit():
    groups = get_dxf_files()
    all_results = {}
    
    for grp_name, files in groups.items():
        all_results[grp_name] = [audit_single_dxf(f) for f in files]
        
    # Generate report
    lines = []
    lines.append("=" * 80)
    lines.append("CAD_BUILDER DXF STRUCTURAL AUDIT & FORENSIC RECOVERY REPORT")
    lines.append("=" * 80)
    lines.append("")
    
    total_audited = sum(len(files) for files in groups.values())
    lines.append(f"TOTAL DXFS AUDITED: {total_audited}")
    for grp_name, files in groups.items():
        lines.append(f"  - {grp_name}: {len(files)} files")
    lines.append("")
    
    # Canonical Outputs Analysis
    lines.append("-" * 80)
    lines.append("1. CANONICAL OUTPUTS (outputs/) AUDIT")
    lines.append("-" * 80)
    canon_res = all_results.get("canonical_outputs", [])
    
    canon_text_heights = []
    canon_errors = 0
    canon_zero_text = []
    canon_zero_dims = []
    
    for r in canon_res:
        lines.append(f"File: {r['file']}")
        if not r["valid"]:
            lines.append(f"  [CRITICAL] FAILED TO LOAD: {r['load_error']}")
            canon_errors += 1
            continue
        err_count = len(r["audit_errors"])
        canon_errors += err_count
        lines.append(f"  Total Entities: {r['total_entities']} | Text: {r['text_count']} | Dims: {r['dim_count']}")
        lines.append(f"  Audit Errors: {err_count} | Fixes: {len(r['audit_fixes'])}")
        if err_count > 0:
            for e in r["audit_errors"]:
                lines.append(f"    ERROR: {e}")
        if r["zero_text"]:
            canon_zero_text.append(r["file"])
            lines.append("    WARNING: Zero text entities!")
        if r["zero_dims"] > 0:
            canon_zero_dims.append((r["file"], r["zero_dims"]))
            lines.append(f"    WARNING: {r['zero_dims']} dimension(s) with measurement = 0")
        lines.append(f"  Bounding Box: {r['bbox']}")
        
        # Text heights
        th = r["text_heights"]
        canon_text_heights.extend(th)
        unique_th = sorted(set(th))
        lines.append(f"  Unique Text Heights: {unique_th}")
        
        # Layers
        lines.append(f"  Layers ({len(r['layers'])}): {sorted(r['layers'])}")
        # Check standard layer conformance
        std_layers_present = [l for l in r["layers"] if l in STANDARD_LAYERS]
        non_std_layers = [l for l in r["layers"] if l not in STANDARD_LAYERS and l != "0"]
        missing_std_core = [l for l in ["CONCRETE", "OUTLINE", "REBAR_MAIN", "ANNOTATIONS", "TEXT"] if l not in r["layers"]]
        lines.append(f"  Standard layers present: {std_layers_present}")
        if non_std_layers:
            lines.append(f"  Non-standard layers: {non_std_layers}")
        lines.append("")
        
    lines.append("-" * 80)
    lines.append("2. CLAUDE REFERENCE DXFS (claude_generators/) AUDIT")
    lines.append("-" * 80)
    claude_res = all_results.get("claude_references", [])
    claude_text_heights = []
    for r in claude_res:
        lines.append(f"File: {r['file']}")
        if not r["valid"]:
            lines.append(f"  [CRITICAL] FAILED TO LOAD: {r['load_error']}")
            continue
        claude_text_heights.extend(r["text_heights"])
        lines.append(f"  Total Entities: {r['total_entities']} | Text: {r['text_count']} | Dims: {r['dim_count']}")
        lines.append(f"  Audit Errors: {len(r['audit_errors'])}")
        lines.append(f"  Unique Text Heights: {sorted(set(r['text_heights']))}")
        lines.append(f"  Layers: {sorted(r['layers'])}")
        lines.append("")

    lines.append("-" * 80)
    lines.append("3. STANDALONE PACKAGES & TEST OUTPUTS AUDIT")
    lines.append("-" * 80)
    standalone_res = all_results.get("standalone_packages", []) + all_results.get("test_outputs", [])
    standalone_text_heights = []
    for r in standalone_res:
        lines.append(f"File: {r['file']}")
        if not r["valid"]:
            lines.append(f"  [CRITICAL] FAILED TO LOAD: {r['load_error']}")
            continue
        standalone_text_heights.extend(r["text_heights"])
        lines.append(f"  Total Entities: {r['total_entities']} | Text: {r['text_count']} | Dims: {r['dim_count']}")
        lines.append(f"  Audit Errors: {len(r['audit_errors'])}")
        lines.append(f"  Unique Text Heights: {sorted(set(r['text_heights']))}")
        lines.append(f"  Layers: {sorted(r['layers'])}")
        lines.append("")

    lines.append("-" * 80)
    lines.append("4. TEXT HEIGHT COMPARATIVE ANALYSIS")
    lines.append("-" * 80)
    def stats(ths):
        if not ths:
            return "No text entities"
        min_h = min(ths)
        max_h = max(ths)
        mean_h = sum(ths) / len(ths)
        below_2 = sum(1 for h in ths if h < 2.0)
        above_10 = sum(1 for h in ths if h > 10.0)
        in_range = len(ths) - below_2 - above_10
        dist = defaultdict(int)
        for h in ths:
            dist[h] += 1
        return (f"Count: {len(ths)} | Min: {min_h} | Max: {max_h} | Mean: {mean_h:.2f} | "
                f"< 2.0: {below_2} | > 10.0: {above_10} | In [2.0, 10.0]: {in_range}\n"
                f"Distribution: {dict(sorted(dist.items()))}")

    lines.append("Standard heights in standards.py:")
    for k, v in STANDARD_TEXT_HEIGHTS_MM.items():
        lines.append(f"  {k}: {v} mm")
    lines.append("")
    lines.append(f"CANONICAL OUTPUTS TEXT STATS:\n{stats(canon_text_heights)}\n")
    lines.append(f"CLAUDE REFERENCE TEXT STATS:\n{stats(claude_text_heights)}\n")
    lines.append(f"STANDALONE PACKAGES TEXT STATS:\n{stats(standalone_text_heights)}\n")

    lines.append("-" * 80)
    lines.append("5. CRITICAL ISSUES & SUMMARY")
    lines.append("-" * 80)
    lines.append(f"Zero text entities in canonical: {canon_zero_text if canon_zero_text else 'None'}")
    lines.append(f"Zero measurement dimensions in canonical: {canon_zero_dims if canon_zero_dims else 'None'}")
    lines.append(f"Total audit errors in canonical: {canon_errors}")
    lines.append("")

    report_text = "\n".join(lines)
    os.makedirs("outputs_test", exist_ok=True)
    with open("outputs_test/audit_report.txt", "w", encoding="utf-8") as f:
        f.write(report_text)
    print("Audit report written to outputs_test/audit_report.txt")
    print(report_text[:1500])

if __name__ == "__main__":
    run_full_audit()
