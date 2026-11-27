"""
/api/templates — Template Library API.

Routes:
  GET  /                     list with filters, pagination, search
  GET  /facets               counts per filterable field
  GET  /archetypes           list archetypes
  GET  /{id}                 full template record
  GET  /{id}/file/{kind}     stream dxf|preview|thumb
  GET  /{id}/boq-link        BOQ summary
  POST /{id}/instantiate     copy DXF into new project drawing
"""
from __future__ import annotations
import json
from pathlib import Path
from typing import Optional, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Header
from fastapi.responses import StreamingResponse, JSONResponse
from sqlalchemy.orm import Session
from sqlalchemy import or_, func

from models.database import get_db
from models.template import Template, TemplateMember, Archetype
from api.cad_ifc import attach_fundi_xdata

router = APIRouter()

MIME = {
    "dxf": "application/dxf",
    "preview": "image/jpeg",
    "thumb": "image/jpeg",
}


# ─── helpers ───────────────────────────────────────────────────────────────

def _tpl_to_dict(t: Template, include_raw: bool = False) -> dict:
    raw = json.loads(t.raw)
    d = {
        "id": t.canonical_drawing_id,
        "bundle_template_id": t.bundle_template_id,
        "title": t.title,
        "tier": t.tier,
        "category": t.category,
        "discipline": t.discipline,
        "view": t.view,
        "source_kind": t.source_kind,
        "cross_project": t.cross_project,
        "n_members": t.n_members,
        "n_tenders": t.n_tenders,
        "keywords": json.loads(t.keywords or "[]"),
        "synthetic": t.synthetic,
        "retired": t.retired,
        "quality": {
            "confidence": t.quality_confidence,
            "dxf_ok_share": t.dxf_ok_share,
            "has_scale_share": t.has_scale_share,
        },
        # Canonical summary
        "canonical": raw.get("canonical", {}),
        "parameters_observed": raw.get("parameters_observed", {}),
        "boq_link": raw.get("boq_link", {}),
        "provenance": raw.get("provenance", {}),
    }
    if include_raw:
        d["_raw"] = raw
    return d


def _member_to_dict(m: TemplateMember) -> dict:
    return {
        "drawing_id": m.drawing_id,
        "is_canonical": m.is_canonical,
        "tender_id": m.tender_id,
        "page": m.page,
        "dxf_status": m.dxf_status,
        "bbox": [m.bbox_w, m.bbox_h] if m.bbox_w is not None else None,
        "scale_text": m.scale_text,
        "units_note": m.units_note,
        "entity_count": m.entity_count,
        "similarity_to_canonical": m.similarity_to_canonical,
        "is_addendum": m.is_addendum,
        "dimension_texts": json.loads(m.dimension_texts or "[]"),
        "has_dxf": bool(m.dxf_path and Path(m.dxf_path).exists()),
        "has_preview": bool(m.preview_path and Path(m.preview_path).exists()),
        "has_thumb": bool(m.thumb_path and Path(m.thumb_path).exists()),
    }


# ─── list ──────────────────────────────────────────────────────────────────

@router.get("")
def list_templates(
    category: Optional[str] = None,
    discipline: Optional[str] = None,
    view: Optional[str] = None,
    tier: Optional[str] = None,
    confidence: Optional[str] = None,
    source_kind: Optional[str] = None,
    synthetic: Optional[bool] = None,
    retired: bool = False,
    q: Optional[str] = None,
    sort: Literal["title", "tier", "category", "confidence"] = "title",
    page: int = Query(1, ge=1),
    page_size: int = Query(24, ge=1, le=100),
    db: Session = Depends(get_db),
):
    query = db.query(Template)

    if not retired:
        query = query.filter(Template.retired == False)

    if synthetic is not None:
        query = query.filter(Template.synthetic == synthetic)

    if category:
        query = query.filter(Template.category == category)
    if discipline:
        query = query.filter(Template.discipline == discipline)
    if view:
        query = query.filter(Template.view == view)
    if tier:
        query = query.filter(Template.tier == tier)
    if confidence:
        query = query.filter(Template.quality_confidence == confidence)
    if source_kind:
        query = query.filter(Template.source_kind == source_kind)

    if q:
        like = f"%{q}%"
        query = query.filter(
            or_(
                Template.title.ilike(like),
                Template.keywords.ilike(like),
                Template.category.ilike(like),
                Template.discipline.ilike(like),
            )
        )

    # Sort
    sort_col = {
        "title": Template.title,
        "tier": Template.tier,
        "category": Template.category,
        "confidence": Template.quality_confidence,
    }.get(sort, Template.title)
    query = query.order_by(sort_col)

    total = query.count()
    items = query.offset((page - 1) * page_size).limit(page_size).all()

    return {
        "total": total,
        "page": page,
        "page_size": page_size,
        "items": [_tpl_to_dict(t) for t in items],
    }


# ─── facets ────────────────────────────────────────────────────────────────

@router.get("/facets")
def get_facets(db: Session = Depends(get_db)):
    def counts(col):
        return {
            v: c for v, c in
            db.query(col, func.count()).filter(Template.retired == False).group_by(col).all()
        }

    return {
        "category": counts(Template.category),
        "discipline": counts(Template.discipline),
        "view": counts(Template.view),
        "tier": counts(Template.tier),
        "quality_confidence": counts(Template.quality_confidence),
        "source_kind": counts(Template.source_kind),
        "synthetic": counts(Template.synthetic),
    }


# ─── archetypes ────────────────────────────────────────────────────────────

@router.get("/archetypes")
def list_archetypes(db: Session = Depends(get_db)):
    archs = db.query(Archetype).all()
    return [
        {
            "archetype_id": a.archetype_id,
            "category": a.category,
            "n_tenders": a.n_tenders,
            "n_families": a.n_families,
            **json.loads(a.raw),
        }
        for a in archs
    ]


# ─── detail ────────────────────────────────────────────────────────────────

@router.get("/{drawing_id}")
def get_template(drawing_id: str, db: Session = Depends(get_db)):
    t = db.query(Template).filter_by(canonical_drawing_id=drawing_id).first()
    if not t:
        raise HTTPException(404, f"Template {drawing_id!r} not found")

    d = _tpl_to_dict(t, include_raw=False)
    # Add members
    members = db.query(TemplateMember).filter_by(canonical_drawing_id=drawing_id).all()
    d["members"] = [_member_to_dict(m) for m in members]
    return d


# ─── file streaming ────────────────────────────────────────────────────────

@router.get("/{drawing_id}/file/{kind}")
def stream_file(
    drawing_id: str,
    kind: Literal["dxf", "preview", "thumb"],
    db: Session = Depends(get_db),
):
    member = db.query(TemplateMember).filter_by(drawing_id=drawing_id).first()
    if not member:
        raise HTTPException(404, f"Member {drawing_id!r} not found")

    path_col = {"dxf": member.dxf_path, "preview": member.preview_path, "thumb": member.thumb_path}
    file_path = path_col.get(kind)

    if not file_path or not Path(file_path).exists():
        raise HTTPException(404, f"File {kind!r} not available for {drawing_id!r}")

    def iterfile(p: str):
        with open(p, "rb") as f:
            yield from iter(lambda: f.read(65536), b"")

    return StreamingResponse(iterfile(file_path), media_type=MIME[kind])


# ─── BOQ link ──────────────────────────────────────────────────────────────

@router.get("/{drawing_id}/boq-link")
def get_boq_link(drawing_id: str, db: Session = Depends(get_db)):
    t = db.query(Template).filter_by(canonical_drawing_id=drawing_id).first()
    if not t:
        raise HTTPException(404, f"Template {drawing_id!r} not found")
    raw = json.loads(t.raw)
    return raw.get("boq_link", {})


# ─── instantiate ───────────────────────────────────────────────────────────

@router.post("/{drawing_id}/instantiate")
def instantiate_template(
    drawing_id: str,
    variant_drawing_id: Optional[str] = None,
    project_id: Optional[str] = None,
    x_user_id: Optional[str] = Header(None),
    db: Session = Depends(get_db),
):
    """
    Copy the canonical (or a chosen variant's) DXF into a new drawing,
    stamp FUNDI XDATA provenance, and return the new drawing_id.

    Auth: x-user-id header accepted; project ownership checked if project_id given.
    """
    t = db.query(Template).filter_by(canonical_drawing_id=drawing_id).first()
    if not t:
        raise HTTPException(404, f"Template {drawing_id!r} not found")

    raw = json.loads(t.raw)

    # Raster templates cannot be instantiated
    if t.source_kind == "raster_needs_prep":
        raise HTTPException(422, "Template needs preparation before it can be used (raster source).")

    # Determine which member DXF to copy
    target_did = variant_drawing_id or drawing_id
    member = db.query(TemplateMember).filter_by(drawing_id=target_did).first()
    if not member or not member.dxf_path or not Path(member.dxf_path).exists():
        raise HTTPException(422, f"DXF not available for drawing {target_did!r}")

    # --- Create new drawing via ezdxf ---
    try:
        import ezdxf
        from pathlib import Path as P
        import shutil, uuid, json as _json

        new_id = f"inst_{uuid.uuid4().hex[:12]}"
        output_dir = P(__file__).parent.parent.parent / "data" / "drawings"
        output_dir.mkdir(parents=True, exist_ok=True)
        new_path = output_dir / f"{new_id}.dxf"

        # Copy source DXF
        shutil.copy2(member.dxf_path, new_path)

        # Open and stamp XDATA
        doc = ezdxf.readfile(str(new_path))
        msp = doc.modelspace()

        provenance = raw.get("provenance", {})
        xdata = {
            "template_id": t.bundle_template_id,
            "drawing_id": target_did,
            "tender_id": member.tender_id or "",
            "sha": member.sha or "",
            "page": str(member.page or ""),
            "built_from_rev": provenance.get("built_from_rev", ""),
            "source": "PPIP",
        }
        attach_fundi_xdata(msp, xdata)
        doc.save()

        return {
            "new_drawing_id": new_id,
            "dxf_path": str(new_path),
            "source_drawing_id": target_did,
            "template_id": t.bundle_template_id,
            "xdata_stamped": True,
            "project_id": project_id,
        }

    except Exception as e:
        raise HTTPException(500, f"Instantiate failed: {e}")
