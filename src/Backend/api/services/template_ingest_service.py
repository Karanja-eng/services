"""Authenticated Hugging Face tender-template ingestion & provenance store.

Strictly separated from RAG knowledge (data/rag/) and AI model weights.
Preserves dataset semantics:
    - DXF R2018, PDF-point units, scale_verified=False, scale_claimed as hint only
    - Null BOQ values preserved (never zeroed), nearest_heading preserved (no forced CSMM A-P)
    - visible_to_users=False, pii_review_required=True, owner_approved=False
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

_REPO_ROOT = Path(__file__).resolve().parents[4]
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._\-]{0,127}$")
_LOCK = threading.RLock()


def resolve_templates_root() -> Path:
    raw = os.getenv("FUNDI_TEMPLATES_DIR", "").strip()
    p = Path(raw) if raw else (_REPO_ROOT / "data" / "templates")
    if not p.is_absolute():
        p = (_REPO_ROOT / p).resolve()
    p.mkdir(parents=True, exist_ok=True)
    return p


def _db_path() -> Path:
    return resolve_templates_root() / "templates_ingest.db"


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(_db_path()), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS tender_templates (
            tender_id TEXT PRIMARY KEY,
            dataset_name TEXT NOT NULL,
            project_cluster TEXT,
            split TEXT,
            status TEXT NOT NULL,
            dxf_format TEXT NOT NULL,
            units TEXT NOT NULL,
            scale_claimed TEXT,
            scale_verified INTEGER NOT NULL DEFAULT 0,
            nearest_heading TEXT,
            visible_to_users INTEGER NOT NULL DEFAULT 0,
            pii_review_required INTEGER NOT NULL DEFAULT 1,
            owner_approved INTEGER NOT NULL DEFAULT 0,
            needs_review INTEGER NOT NULL DEFAULT 1,
            file_hashes_json TEXT NOT NULL,
            file_paths_json TEXT NOT NULL,
            missing_assets_json TEXT NOT NULL,
            provenance_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS template_ingest_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tender_id TEXT NOT NULL,
            action TEXT NOT NULL,
            outcome TEXT NOT NULL,
            detail TEXT,
            file_hashes_json TEXT,
            created_at TEXT NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _record_audit(
    conn: sqlite3.Connection,
    tender_id: str,
    action: str,
    outcome: str,
    detail: str = "",
    file_hashes: Optional[Dict[str, str]] = None,
) -> None:
    conn.execute(
        """
        INSERT INTO template_ingest_audit (tender_id, action, outcome, detail, file_hashes_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (tender_id, action, outcome, detail, json.dumps(file_hashes or {}), _now_iso()),
    )
    conn.commit()


class TemplateValidationError(ValueError):
    """Raised when uploaded template payload or hashes fail validation."""


class TemplateConflictError(RuntimeError):
    """Raised on conflicting re-upload of an already completed tender_id."""


def ingest_tender_assets(
    *,
    tender_id: str,
    dataset_name: str = "karanjaWakaba/fundi_templates_batch1",
    project_cluster: Optional[str] = None,
    split: Optional[str] = None,
    scale_claimed: Optional[str] = None,
    nearest_heading: Optional[str] = None,
    expected_hashes: Optional[Dict[str, str]] = None,
    provenance: Optional[Dict[str, Any]] = None,
    files: Dict[str, Optional[bytes]],
) -> Dict[str, Any]:
    if not _SAFE_ID_RE.match(tender_id or ""):
        raise TemplateValidationError("Invalid tender_id format")

    provided = {k: v for k, v in files.items() if v is not None and len(v) > 0}
    if not provided:
        raise TemplateValidationError("At least one tender asset file must be provided")

    # Validate JSON assets without altering null BOQ values or nearest_heading
    parsed_template: Optional[Dict[str, Any]] = None
    if "template_json" in provided:
        try:
            parsed_template = json.loads(provided["template_json"].decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise TemplateValidationError(f"Invalid template.json: {exc}") from exc
        if not isinstance(parsed_template, dict):
            raise TemplateValidationError("template.json must be a JSON object")

    if "boq_json" in provided:
        try:
            boq_obj = json.loads(provided["boq_json"].decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise TemplateValidationError(f"Invalid boq.json: {exc}") from exc
        if not isinstance(boq_obj, (dict, list)):
            raise TemplateValidationError("boq.json must be a JSON object or array")

    # Compute & verify SHA-256 hashes
    computed_hashes = {name: _sha256(content) for name, content in provided.items()}
    if expected_hashes:
        for asset_name, exp_hash in expected_hashes.items():
            if asset_name in computed_hashes and exp_hash:
                if computed_hashes[asset_name].lower() != exp_hash.strip().lower():
                    raise TemplateValidationError(f"SHA-256 mismatch for {asset_name}")

    # Extract metadata hints while preserving dataset semantics
    tpl_meta = parsed_template or {}
    eff_cluster = project_cluster or tpl_meta.get("project_cluster")
    eff_split = split or tpl_meta.get("split")
    eff_scale = scale_claimed or tpl_meta.get("scale_claimed")
    eff_heading = nearest_heading or tpl_meta.get("nearest_heading")

    expected_assets = ("template_json", "boq_json", "dxf_file", "png_file")
    asset_filenames = {
        "template_json": "template.json",
        "boq_json": "boq.json",
        "dxf_file": "drawing.dxf",
        "png_file": "thumbnail.png",
    }

    with _LOCK:
        conn = _connect()
        try:
            existing = conn.execute(
                "SELECT * FROM tender_templates WHERE tender_id = ?", (tender_id,)
            ).fetchone()

            if existing is not None:
                prev_hashes = json.loads(existing["file_hashes_json"])
                prev_paths = json.loads(existing["file_paths_json"])
                # Idempotent duplicate check: all provided hashes match stored hashes
                if all(prev_hashes.get(k) == v for k, v in computed_hashes.items()) and existing["status"] == "ingested":
                    _record_audit(conn, tender_id, "ingest", "duplicate", "Idempotent replay", computed_hashes)
                    return {
                        "tender_id": tender_id,
                        "status": existing["status"],
                        "duplicate": True,
                        "file_hashes": prev_hashes,
                        "missing_assets": json.loads(existing["missing_assets_json"]),
                        "visible_to_users": False,
                        "pii_review_required": True,
                        "owner_approved": False,
                    }
                if existing["status"] == "ingested":
                    _record_audit(conn, tender_id, "ingest", "conflict", "Different payload for ingested tender_id", computed_hashes)
                    raise TemplateConflictError(f"tender_id '{tender_id}' already ingested with different hashes")
                # Merge partial retry
                merged_hashes = {**prev_hashes, **computed_hashes}
                merged_paths = dict(prev_paths)
            else:
                merged_hashes = dict(computed_hashes)
                merged_paths = {}

            # Write files to disk under data/templates/<tender_id>/
            tender_dir = resolve_templates_root() / tender_id
            tender_dir.mkdir(parents=True, exist_ok=True)
            for key, content in provided.items():
                fname = asset_filenames[key]
                fpath = tender_dir / fname
                fpath.write_bytes(content)
                merged_paths[key] = str(fpath)

            missing = [a for a in expected_assets if a not in merged_paths]
            status = "ingested" if not missing else "partial"
            now = _now_iso()
            prov = {
                "dataset": dataset_name,
                "dxf_format": "R2018",
                "units": "pdf_points",
                "scale_verified": False,
                **(provenance or {}),
            }

            if existing is None:
                conn.execute(
                    """
                    INSERT INTO tender_templates (
                        tender_id, dataset_name, project_cluster, split, status,
                        dxf_format, units, scale_claimed, scale_verified, nearest_heading,
                        visible_to_users, pii_review_required, owner_approved, needs_review,
                        file_hashes_json, file_paths_json, missing_assets_json, provenance_json,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, 'R2018', 'pdf_points', ?, 0, ?, 0, 1, 0, 1, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        tender_id,
                        dataset_name,
                        eff_cluster,
                        eff_split,
                        status,
                        eff_scale,
                        eff_heading,
                        json.dumps(merged_hashes),
                        json.dumps(merged_paths),
                        json.dumps(missing),
                        json.dumps(prov),
                        now,
                        now,
                    ),
                )
                _record_audit(conn, tender_id, "ingest", status, "Initial ingestion", merged_hashes)
            else:
                conn.execute(
                    """
                    UPDATE tender_templates
                    SET status=?, project_cluster=COALESCE(?, project_cluster),
                        split=COALESCE(?, split), scale_claimed=COALESCE(?, scale_claimed),
                        nearest_heading=COALESCE(?, nearest_heading),
                        file_hashes_json=?, file_paths_json=?, missing_assets_json=?,
                        provenance_json=?, updated_at=?
                    WHERE tender_id=?
                    """,
                    (
                        status,
                        eff_cluster,
                        eff_split,
                        eff_scale,
                        eff_heading,
                        json.dumps(merged_hashes),
                        json.dumps(merged_paths),
                        json.dumps(missing),
                        json.dumps(prov),
                        now,
                        tender_id,
                    ),
                )
                _record_audit(conn, tender_id, "retry", status, "Partial/retry update", merged_hashes)
            conn.commit()

            return {
                "tender_id": tender_id,
                "status": status,
                "duplicate": False,
                "file_hashes": merged_hashes,
                "missing_assets": missing,
                "visible_to_users": False,
                "pii_review_required": True,
                "owner_approved": False,
            }
        finally:
            conn.close()


def get_tender_record(tender_id: str) -> Optional[Dict[str, Any]]:
    with _LOCK:
        conn = _connect()
        try:
            row = conn.execute(
                "SELECT * FROM tender_templates WHERE tender_id = ?", (tender_id,)
            ).fetchone()
            if row is None:
                return None
            audits = conn.execute(
                "SELECT action, outcome, detail, created_at FROM template_ingest_audit WHERE tender_id = ? ORDER BY id ASC",
                (tender_id,),
            ).fetchall()
            return {
                "tender_id": row["tender_id"],
                "dataset_name": row["dataset_name"],
                "project_cluster": row["project_cluster"],
                "split": row["split"],
                "status": row["status"],
                "dxf_format": row["dxf_format"],
                "units": row["units"],
                "scale_claimed": row["scale_claimed"],
                "scale_verified": bool(row["scale_verified"]),
                "nearest_heading": row["nearest_heading"],
                "visible_to_users": bool(row["visible_to_users"]),
                "pii_review_required": bool(row["pii_review_required"]),
                "owner_approved": bool(row["owner_approved"]),
                "file_hashes": json.loads(row["file_hashes_json"]),
                "missing_assets": json.loads(row["missing_assets_json"]),
                "audit_trail": [dict(a) for a in audits],
            }
        finally:
            conn.close()


def get_ingestion_summary() -> Dict[str, Any]:
    with _LOCK:
        conn = _connect()
        try:
            rows = conn.execute(
                "SELECT status, owner_approved, COUNT(*) as cnt FROM tender_templates GROUP BY status, owner_approved"
            ).fetchall()
            total = sum(r["cnt"] for r in rows)
            ingested = sum(r["cnt"] for r in rows if r["status"] == "ingested")
            partial = sum(r["cnt"] for r in rows if r["status"] == "partial")
            approved = sum(r["cnt"] for r in rows if r["owner_approved"])
            return {
                "available": True,
                "dataset": "karanjaWakaba/fundi_templates_batch1",
                "total": total,
                "ingested": ingested,
                "partial": partial,
                "pending_review": total - approved,
                "approved": approved,
            }
        finally:
            conn.close()
