"""
Bundle importer — idempotent import of a fundi-template-bundle/0.1.
Upserts by drawing_id; retires templates no longer in bundle.
Copies files to TEMPLATE_FILES_DIR.
"""
from __future__ import annotations
import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Optional

from sqlalchemy.orm import Session

from config import TEMPLATE_FILES_DIR
from models.database import engine
from models.template import (
    Archetype, Template, TemplateMember, TemplateImport, run_migrations,
)
from services.bundle_validator import validate_bundle


def import_bundle(
    bundle_path: str | Path,
    db: Optional[Session] = None,
    *,
    validate: bool = True,
    verbose: bool = True,
) -> dict:
    """
    Import a bundle folder idempotently.
    Returns summary dict with counts.
    """
    root = Path(bundle_path)

    # --- Optionally validate first ---
    if validate:
        result = validate_bundle(root)
        if not result.ok:
            raise ValueError(f"Bundle validation failed:\n{result.report()}")

    # --- Setup DB ---
    run_migrations(engine)
    close_db = False
    if db is None:
        from models.database import SessionLocal
        db = SessionLocal()
        close_db = True

    try:
        return _do_import(root, db, verbose=verbose)
    finally:
        if close_db:
            db.close()


def _do_import(root: Path, db: Session, *, verbose: bool) -> dict:
    files_dir = Path(TEMPLATE_FILES_DIR)
    files_dir.mkdir(parents=True, exist_ok=True)

    # --- Read manifest ---
    manifest = json.loads((root / "bundle_manifest.json").read_text())
    rev = manifest["built_from_rev"]
    synthetic = manifest.get("synthetic", False)

    if verbose:
        print(f"Importing bundle rev={rev} synthetic={synthetic}")

    # --- Create import record ---
    imp = TemplateImport(
        built_from_rev=rev,
        created_at=datetime.utcnow(),
        synthetic=synthetic,
        manifest_raw=json.dumps(manifest),
        bundle_path=str(root),
    )
    db.add(imp)
    db.flush()  # get imp.id

    # --- Track all canonical drawing_ids in this bundle ---
    bundle_drawing_ids: set[str] = set()
    template_id_map: dict[str, list[str]] = {}

    # --- Import templates ---
    n_templates = 0
    n_members = 0

    for line in (root / "templates.jsonl").read_text().splitlines():
        line = line.strip()
        if not line:
            continue
        rec = json.loads(line)
        tpl_id = rec["template_id"]
        canon = rec["canonical"]
        cdid = canon["drawing_id"]
        bundle_drawing_ids.add(cdid)
        template_id_map.setdefault(tpl_id, []).append(cdid)

        # --- Upsert Template ---
        tpl = db.query(Template).filter_by(canonical_drawing_id=cdid).first()
        if tpl is None:
            tpl = Template(canonical_drawing_id=cdid)
            db.add(tpl)

        tpl.bundle_template_id = tpl_id
        tpl.title = rec["title"]
        tpl.tier = rec["tier"]
        tpl.category = rec["category"]
        tpl.discipline = rec["discipline"]
        tpl.view = rec["view"]
        tpl.source_kind = rec["source_kind"]
        tpl.cross_project = rec.get("cross_project", False)
        tpl.n_members = rec.get("n_members", 1)
        tpl.n_tenders = rec.get("n_tenders", 1)
        tpl.keywords = json.dumps(rec.get("keywords", []))
        tpl.synthetic = rec.get("synthetic", synthetic)
        tpl.retired = False
        tpl.quality_confidence = rec.get("quality", {}).get("confidence", "low")
        tpl.dxf_ok_share = rec.get("quality", {}).get("dxf_ok_share", 0.0)
        tpl.has_scale_share = rec.get("quality", {}).get("has_scale_share", 0.0)
        tpl.raw = json.dumps(rec)
        tpl.import_run_id = imp.id
        n_templates += 1

        # --- Upsert TemplateMember for canonical ---
        _upsert_member(db, cdid, canon, cdid, is_canonical=True,
                       files_dir=files_dir, root=root)
        n_members += 1

        # --- Upsert TemplateMember for each variant ---
        for m in rec.get("members", []):
            mid = m["drawing_id"]
            bundle_drawing_ids.add(mid)
            if mid == cdid:
                continue  # canonical already done
            _upsert_member(db, mid, m, cdid, is_canonical=False,
                           files_dir=files_dir, root=root)
            n_members += 1

    # --- Import archetypes ---
    n_archetypes = 0
    arch_path = root / "archetypes.jsonl"
    if arch_path.exists():
        for line in arch_path.read_text().splitlines():
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            arch_id = rec.get("archetype_id", rec.get("id", ""))
            arch = db.query(Archetype).filter_by(archetype_id=arch_id).first()
            if arch is None:
                arch = Archetype(archetype_id=arch_id)
                db.add(arch)
            arch.category = rec.get("category", "other")
            arch.n_tenders = rec.get("n_tenders", 0)
            arch.n_families = rec.get("n_families", 0)
            arch.raw = json.dumps(rec)
            arch.import_run_id = imp.id
            n_archetypes += 1

    # --- Retire templates no longer in bundle ---
    n_retired = 0
    if not synthetic:  # only retire real data
        all_real = db.query(Template).filter_by(synthetic=False, retired=False).all()
        for t in all_real:
            if t.canonical_drawing_id not in bundle_drawing_ids:
                t.retired = True
                n_retired += 1

    # --- Update import record ---
    imp.n_templates = n_templates
    imp.n_members = n_members
    imp.n_archetypes = n_archetypes
    imp.n_dxf_files = sum(
        1 for t in db.query(Template).filter_by(import_run_id=imp.id).all()
        if json.loads(t.raw).get("canonical", {}).get("dxf")
    )
    imp.template_id_map = json.dumps(template_id_map)

    db.commit()

    summary = {
        "rev": rev,
        "n_templates": n_templates,
        "n_members": n_members,
        "n_archetypes": n_archetypes,
        "n_retired": n_retired,
        "synthetic": synthetic,
        "import_id": imp.id,
    }
    if verbose:
        print(
            f"Import complete: {n_templates} templates, {n_members} members, "
            f"{n_archetypes} archetypes, {n_retired} retired"
        )
    return summary


def _upsert_member(
    db: Session,
    drawing_id: str,
    rec: dict,
    canonical_drawing_id: str,
    *,
    is_canonical: bool,
    files_dir: Path,
    root: Path,
) -> None:
    m = db.query(TemplateMember).filter_by(drawing_id=drawing_id).first()
    if m is None:
        m = TemplateMember(drawing_id=drawing_id)
        db.add(m)

    m.canonical_drawing_id = canonical_drawing_id
    m.is_canonical = is_canonical
    m.tender_id = rec.get("tender_id", "")
    m.page = rec.get("page")
    m.sha = rec.get("sha", drawing_id.split("_")[0] if "_" in drawing_id else "")
    m.dxf_status = rec.get("dxf_status")
    m.entity_count = rec.get("entity_count")
    bbox = rec.get("bbox")
    if isinstance(bbox, (list, tuple)) and len(bbox) >= 2:
        m.bbox_w, m.bbox_h = bbox[0], bbox[1]
    elif isinstance(bbox, dict):
        m.bbox_w = bbox.get("w")
        m.bbox_h = bbox.get("h")
    m.units_note = rec.get("units_note", "")
    m.scale_text = rec.get("scale_text")
    m.similarity_to_canonical = rec.get("similarity_to_canonical", 1.0 if is_canonical else None)
    m.is_addendum = rec.get("is_addendum", False)
    m.dimension_texts = json.dumps(rec.get("dimension_texts", []))
    m.raw = json.dumps(rec)

    # Copy files
    for ftype, col in [("dxf", "dxf_path"), ("preview", "preview_path"), ("thumb", "thumb_path")]:
        rel = rec.get(ftype)
        if rel:
            src = root / rel
            if src.exists():
                dest_dir = files_dir / ftype
                dest_dir.mkdir(parents=True, exist_ok=True)
                dest = dest_dir / src.name
                if not dest.exists():
                    shutil.copy2(src, dest)
                setattr(m, col, str(dest))
