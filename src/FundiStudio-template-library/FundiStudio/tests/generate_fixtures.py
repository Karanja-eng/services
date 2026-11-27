"""
Generate a small synthetic fixture bundle under tests/fixtures/template_bundle/.
All records have synthetic=True and 'SYNTHETIC' in their titles.
Generates real ezdxf DXF files so the validator and streaming endpoints work.
"""
from __future__ import annotations
import hashlib
import json
import sys
from pathlib import Path

import ezdxf
from PIL import Image, ImageDraw

ROOT = Path(__file__).parent
BUNDLE = ROOT / "fixtures" / "template_bundle"
DXF_DIR = BUNDLE / "files" / "dxf"
PREV_DIR = BUNDLE / "files" / "preview"
THUMB_DIR = BUNDLE / "files" / "thumb"

for d in (DXF_DIR, PREV_DIR, THUMB_DIR):
    d.mkdir(parents=True, exist_ok=True)


TEMPLATES = [
    # (key, title, category, discipline, view, tier, source_kind, confidence)
    ("school_fp",    "SYNTHETIC Primary School Floor Plan",      "school",      "architectural", "plan",      "family", "vector_dxf",        "high"),
    ("school_sect",  "SYNTHETIC School Block Section",           "school",      "structural",    "section",   "group",  "vector_dxf",        "medium"),
    ("hosp_fp",      "SYNTHETIC District Hospital Layout",       "hospital",    "architectural", "plan",      "family", "vector_dxf",        "high"),
    ("disp_fp",      "SYNTHETIC Dispensary Floor Plan",          "dispensary",  "architectural", "plan",      "single", "vector_dxf",        "high"),
    ("rc_beam",      "SYNTHETIC RC Beam Detail",                 "general",     "structural",    "detail",    "family", "vector_dxf",        "high"),
    ("rc_slab",      "SYNTHETIC RC Slab Section",                "general",     "structural",    "section",   "group",  "vector_dxf",        "medium"),
    ("manhole_det",  "SYNTHETIC Manhole Detail",                 "water",       "civil",         "detail",    "family", "vector_dxf",        "high"),
    ("road_xsec",    "SYNTHETIC Road Cross Section",             "road",        "civil",         "section",   "family", "vector_dxf",        "medium"),
    ("bridge_elev",  "SYNTHETIC Bridge Elevation",               "bridge",      "structural",    "elevation", "single", "vector_dxf",        "low"),
    ("market_plan",  "SYNTHETIC Market Stalls Plan",             "market",      "architectural", "plan",      "group",  "vector_dxf",        "medium"),
    ("water_tank",   "SYNTHETIC Water Tank Detail",              "water",       "civil",         "detail",    "group",  "raster_needs_prep", "low"),
    ("office_fp",    "SYNTHETIC Office Floor Plan",              "office",      "architectural", "plan",      "single", "vector_dxf",        "high"),
]


def sha_for(key: str) -> str:
    return hashlib.sha1(key.encode()).hexdigest()[:16]


def drawing_id(key: str, page: int = 1) -> str:
    return f"{sha_for(key)}_{page:04d}"


def make_dxf(key: str, title: str) -> Path:
    """Create a minimal ezdxf DXF floor plan stub."""
    doc = ezdxf.new("R2010")
    msp = doc.modelspace()
    # Simple room outline
    msp.add_lwpolyline([(0, 0), (10000, 0), (10000, 7000), (0, 7000)], close=True)
    msp.add_text(f"[SYNTHETIC] {title}", dxfattribs={"height": 300, "insert": (200, 200)})
    msp.add_text("© PPIP Kenya (synthetic)", dxfattribs={"height": 150, "insert": (200, 500)})
    path = DXF_DIR / f"{drawing_id(key)}.dxf"
    doc.saveas(str(path))
    return path


def make_image(key: str, title: str, size: tuple[int, int]) -> Path:
    img = Image.new("RGB", size, color="#f0f4f8")
    draw = ImageDraw.Draw(img)
    draw.rectangle([10, 10, size[0]-10, size[1]-10], outline="#2563EB", width=3)
    draw.text((20, 20), f"[SYNTHETIC]\n{title}", fill="#0f172a")
    draw.text((20, size[1]-30), "Fundi Studio fixture", fill="#94a3b8")
    suffix = "preview" if size[0] > 400 else "thumb"
    path = (PREV_DIR if suffix == "preview" else THUMB_DIR) / f"{drawing_id(key)}.jpg"
    img.save(path, "JPEG", quality=85)
    return path


def rel(p: Path) -> str:
    return str(p.relative_to(BUNDLE))


def make_template(key: str, title: str, category: str, discipline: str,
                  view: str, tier: str, source_kind: str, confidence: str,
                  idx: int) -> dict:
    cdid = drawing_id(key)
    sha = sha_for(key)
    tender_id = f"TENDER-SYNTH-{idx:03d}"

    # Generate files
    prev_path = make_image(key, title, (800, 600))
    thumb_path = make_image(key, title, (200, 150))
    dxf_path = None
    dxf_status = None

    if source_kind == "vector_dxf":
        dxf_file = make_dxf(key, title)
        dxf_path = rel(dxf_file)
        dxf_status = "OK"

    # Build 2 member variants (except raster/single)
    members = []
    n_members = 1
    n_tenders = 1

    if tier in ("family", "group") and source_kind == "vector_dxf":
        n_members = 2
        n_tenders = 2
        # Variant: slightly different sha/page
        v_key = key + "_v2"
        v_dxf = make_dxf(v_key, title + " Variant 2")
        v_thumb = make_image(v_key, title + " V2", (200, 150))
        members.append({
            "drawing_id": drawing_id(v_key),
            "tender_id": f"TENDER-SYNTH-{idx+100:03d}",
            "page": 1,
            "sha": sha_for(v_key),
            "dxf": rel(v_dxf),
            "thumb": rel(v_thumb),
            "bbox": [9500.0, 6800.0],
            "scale_text": "1:100",
            "dimension_texts": ["9500", "6800", "3200"],
            "similarity_to_canonical": 0.87,
            "is_addendum": False,
            "dxf_status": "OK",
            "entity_count": 25,
            "units_note": "PDF points",
        })

    # Canonical member (also listed in members for completeness)
    canon_member = {
        "drawing_id": cdid,
        "tender_id": tender_id,
        "page": 1,
        "sha": sha,
        "dxf": dxf_path,
        "thumb": rel(thumb_path),
        "bbox": [10000.0, 7000.0],
        "scale_text": "1:100" if source_kind == "vector_dxf" else None,
        "dimension_texts": ["10000", "7000", "5000", "3000"],
        "similarity_to_canonical": 1.0,
        "is_addendum": False,
        "dxf_status": dxf_status,
        "entity_count": 32 if source_kind == "vector_dxf" else None,
        "units_note": "PDF points",
    }
    all_members = [canon_member] + members

    return {
        "schema": "fundi-template/0.1",
        "template_id": f"TPL-SYNTH-{idx:03d}",
        "title": title,
        "tier": tier,
        "category": category,
        "discipline": discipline,
        "view": view,
        "keywords": ["synthetic", category, discipline, "Kenya"],
        "source_kind": source_kind,
        "cross_project": tier == "family",
        "n_members": n_members,
        "n_tenders": n_tenders,
        "canonical": {
            "drawing_id": cdid,
            "sha": sha,
            "page": 1,
            "tender_id": tender_id,
            "doc_id": f"DOC-SYNTH-{idx:03d}",
            "dxf": dxf_path,
            "preview": rel(prev_path),
            "thumb": rel(thumb_path),
            "dxf_status": dxf_status,
            "entity_count": 32 if source_kind == "vector_dxf" else None,
            "bbox": [10000.0, 7000.0],
            "units_note": "PDF points",
            "scale_text": "1:100" if source_kind == "vector_dxf" else None,
        },
        "members": all_members,
        "parameters_observed": {
            "bbox_w": {"min": 9500.0, "median": 10000.0, "max": 10500.0},
            "bbox_h": {"min": 6800.0, "median": 7000.0, "max": 7200.0},
            "dimension_texts_sample": ["10000", "7000", "5000", "3000"],
        },
        "boq_link": {
            "tenders_with_boq": n_tenders,
            "item_count": 24,
            "bills_sample": [
                {"bill": "Substructure", "item": "Excavation", "unit": "m³"},
                {"bill": "Walling", "item": "230mm Brickwork", "unit": "m²"},
            ],
        },
        "quality": {
            "dxf_ok_share": 1.0 if source_kind == "vector_dxf" else 0.0,
            "has_scale_share": 1.0 if source_kind == "vector_dxf" else 0.0,
            "confidence": confidence,
        },
        "provenance": {
            "built_from_rev": "synth001",
            "source_urls": [f"https://tenders.go.ke/tender/{tender_id}"],
            "rules": ["exact_match_v1"],
        },
        "synthetic": True,
    }


def make_archetype(category: str, idx: int) -> dict:
    return {
        "archetype_id": f"ARCH-SYNTH-{idx:03d}",
        "category": category,
        "n_tenders": 5,
        "n_families": 2,
        "description": f"SYNTHETIC archetype for {category} projects in Kenya",
    }


def generate():
    templates = []
    for i, args in enumerate(TEMPLATES):
        tpl = make_template(*args, idx=i + 1)
        templates.append(tpl)
        print(f"  Generated: {args[0]}")

    archetypes = [
        make_archetype("school", 1),
        make_archetype("hospital", 2),
        make_archetype("water", 3),
    ]

    # Write templates.jsonl
    (BUNDLE / "templates.jsonl").write_text(
        "\n".join(json.dumps(t) for t in templates)
    )

    # Write archetypes.jsonl
    (BUNDLE / "archetypes.jsonl").write_text(
        "\n".join(json.dumps(a) for a in archetypes)
    )

    # Write bundle_manifest.json
    n_dxf = sum(1 for t in templates if t["source_kind"] == "vector_dxf")
    manifest = {
        "schema": "fundi-template-bundle/0.1",
        "built_from_rev": "synth001",
        "created": "2026-11-22T00:00:00Z",
        "n_templates": len(templates),
        "n_members": sum(t["n_members"] for t in templates),
        "n_archetypes": len(archetypes),
        "n_dxf_files": n_dxf,
        "synthetic": True,
    }
    (BUNDLE / "bundle_manifest.json").write_text(json.dumps(manifest, indent=2))

    # Write validation_report.json
    (BUNDLE / "validation_report.json").write_text(
        json.dumps({"status": "ok", "synthetic": True})
    )

    print(f"\nBundle generated at {BUNDLE}")
    print(f"  {len(templates)} templates, {len(archetypes)} archetypes, {n_dxf} DXF files")


if __name__ == "__main__":
    print("Generating synthetic fixture bundle...")
    generate()
    print("Done.")
