"""
Bundle validator — validates a fundi-template-bundle/0.1 folder.
Can be run standalone: python -m services.bundle_validator <path>
"""
from __future__ import annotations
import json
import sys
from pathlib import Path
from typing import Optional

BUNDLE_SCHEMA = "fundi-template-bundle/0.1"
TEMPLATE_SCHEMA = "fundi-template/0.1"

VALID_TIERS = {"family", "group", "single"}
VALID_CATEGORIES = {
    "school", "hospital", "dispensary", "office", "residential",
    "market", "water", "road", "bridge", "other", "general",
}
VALID_DISCIPLINES = {"architectural", "structural", "civil", "mep", "unknown"}
VALID_VIEWS = {"plan", "section", "elevation", "detail", "site", "schedule", "unknown"}
VALID_SOURCE_KINDS = {"vector_dxf", "raster_needs_prep"}
VALID_DXF_STATUSES = {"OK", "PARTIAL", None}
VALID_CONFIDENCES = {"high", "medium", "low"}

REQUIRED_MANIFEST_KEYS = {
    "schema", "built_from_rev", "created", "n_templates",
    "n_members", "n_archetypes", "n_dxf_files", "synthetic",
}

REQUIRED_TEMPLATE_KEYS = {
    "schema", "template_id", "title", "tier", "category", "discipline",
    "view", "keywords", "source_kind", "cross_project", "n_members",
    "n_tenders", "canonical", "members", "parameters_observed",
    "boq_link", "quality", "provenance", "synthetic",
}

REQUIRED_CANONICAL_KEYS = {
    "drawing_id", "sha", "page", "tender_id", "doc_id",
    "dxf", "preview", "thumb", "dxf_status", "entity_count",
    "bbox", "units_note", "scale_text",
}


class ValidationError(Exception):
    pass


class BundleValidationResult:
    def __init__(self):
        self.errors: list[str] = []
        self.warnings: list[str] = []

    @property
    def ok(self) -> bool:
        return len(self.errors) == 0

    def err(self, msg: str):
        self.errors.append(msg)

    def warn(self, msg: str):
        self.warnings.append(msg)

    def report(self) -> str:
        lines = []
        if self.ok:
            lines.append("VALIDATION PASSED")
        else:
            lines.append(f"VALIDATION FAILED — {len(self.errors)} error(s)")
        for e in self.errors:
            lines.append(f"  ERROR: {e}")
        for w in self.warnings:
            lines.append(f"  WARN:  {w}")
        return "\n".join(lines)


def validate_bundle(bundle_path: str | Path) -> BundleValidationResult:
    """
    Validate a bundle folder or .zip.
    Returns BundleValidationResult; result.ok is True iff no errors.
    """
    result = BundleValidationResult()
    root = Path(bundle_path)

    # --- Unzip if needed ---
    if root.suffix == ".zip":
        import zipfile, tempfile
        tmpdir = tempfile.mkdtemp()
        with zipfile.ZipFile(root) as zf:
            zf.extractall(tmpdir)
        # Find the extracted root (first directory)
        dirs = [p for p in Path(tmpdir).iterdir() if p.is_dir()]
        root = dirs[0] if dirs else Path(tmpdir)

    if not root.exists():
        result.err(f"Bundle path does not exist: {root}")
        return result

    # --- Manifest ---
    manifest_path = root / "bundle_manifest.json"
    if not manifest_path.exists():
        result.err("Missing bundle_manifest.json")
        return result

    try:
        manifest = json.loads(manifest_path.read_text())
    except Exception as e:
        result.err(f"bundle_manifest.json is not valid JSON: {e}")
        return result

    missing = REQUIRED_MANIFEST_KEYS - manifest.keys()
    if missing:
        result.err(f"bundle_manifest.json missing keys: {missing}")
        return result

    if manifest.get("schema") != BUNDLE_SCHEMA:
        result.err(f"Unsupported schema: {manifest.get('schema')!r} (expected {BUNDLE_SCHEMA!r})")

    # --- templates.jsonl ---
    tpl_path = root / "templates.jsonl"
    if not tpl_path.exists():
        result.err("Missing templates.jsonl")
        return result

    templates = []
    for i, line in enumerate(tpl_path.read_text().splitlines()):
        line = line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except Exception as e:
            result.err(f"templates.jsonl line {i+1}: invalid JSON: {e}")
            continue
        err = _validate_template_record(rec, root)
        for e in err:
            result.err(f"templates.jsonl line {i+1} ({rec.get('template_id','?')}): {e}")
        templates.append(rec)

    # --- archetypes.jsonl ---
    arch_path = root / "archetypes.jsonl"
    if not arch_path.exists():
        result.warn("archetypes.jsonl not present (optional)")

    # --- Count check ---
    if len(templates) != manifest.get("n_templates", -1):
        result.warn(
            f"n_templates in manifest ({manifest['n_templates']}) != "
            f"actual count ({len(templates)})"
        )

    return result


def _validate_template_record(rec: dict, root: Path) -> list[str]:
    errors: list[str] = []

    missing = REQUIRED_TEMPLATE_KEYS - rec.keys()
    if missing:
        errors.append(f"missing required keys: {missing}")
        return errors  # can't validate further without structure

    if rec.get("schema") != TEMPLATE_SCHEMA:
        errors.append(f"wrong schema: {rec.get('schema')!r}")

    if rec.get("tier") not in VALID_TIERS:
        errors.append(f"invalid tier: {rec.get('tier')!r}")

    if rec.get("category") not in VALID_CATEGORIES:
        errors.append(f"invalid category: {rec.get('category')!r}")

    if rec.get("discipline") not in VALID_DISCIPLINES:
        errors.append(f"invalid discipline: {rec.get('discipline')!r}")

    if rec.get("view") not in VALID_VIEWS:
        errors.append(f"invalid view: {rec.get('view')!r}")

    if rec.get("source_kind") not in VALID_SOURCE_KINDS:
        errors.append(f"invalid source_kind: {rec.get('source_kind')!r}")

    # Canonical
    canon = rec.get("canonical", {})
    missing_canon = REQUIRED_CANONICAL_KEYS - canon.keys()
    if missing_canon:
        errors.append(f"canonical missing keys: {missing_canon}")
    else:
        if canon.get("dxf_status") not in VALID_DXF_STATUSES:
            errors.append(f"canonical.dxf_status invalid: {canon.get('dxf_status')!r}")

        # Check files referenced actually exist
        for ftype in ("preview", "thumb"):
            rel = canon.get(ftype)
            if rel and not (root / rel).exists():
                errors.append(f"canonical.{ftype} file missing: {rel}")

        # DXF only required for vector_dxf
        if rec.get("source_kind") == "vector_dxf":
            dxf_rel = canon.get("dxf")
            if dxf_rel and not (root / dxf_rel).exists():
                errors.append(f"canonical.dxf file missing: {dxf_rel}")

    # Quality
    q = rec.get("quality", {})
    if q.get("confidence") not in VALID_CONFIDENCES:
        errors.append(f"quality.confidence invalid: {q.get('confidence')!r}")

    # Members
    if not isinstance(rec.get("members"), list):
        errors.append("members must be a list")

    return errors


if __name__ == "__main__":
    path = sys.argv[1] if len(sys.argv) > 1 else "."
    result = validate_bundle(path)
    print(result.report())
    sys.exit(0 if result.ok else 1)
