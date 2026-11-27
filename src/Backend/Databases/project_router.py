"""REST API router for project, canonical model revision, and QS persistence."""
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from Databases.config import get_db
from Databases.project_models import (
    DesignCalculationRecord,
    EngineeringModelRevision,
    Project,
    QsTakeoffRecord,
)

router = APIRouter(tags=["projects"])


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    length_unit: str = "m"


class RevisionCreate(BaseModel):
    model_id: str = Field(..., min_length=1, max_length=128)
    schema_id: str = "fundi.canonical/1"
    fingerprint: str = ""
    document_json: Dict[str, Any]
    dxf_url: str = ""
    ifc_url: str = ""


class TakeoffCreate(BaseModel):
    category: str
    model_revision_id: Optional[str] = None
    items_json: List[Dict[str, Any]]
    summary_json: Dict[str, Any] = Field(default_factory=dict)
    total_cost: float = 0.0


@router.get("")
def list_projects(db: Session = Depends(get_db)) -> Dict[str, Any]:
    rows = db.query(Project).order_by(Project.updated_at.desc()).all()
    return {
        "projects": [
            {
                "id": p.id,
                "name": p.name,
                "description": p.description,
                "length_unit": p.length_unit,
                "coordinate_system": p.coordinate_system,
                "revision_count": len(p.revisions),
                "updated_at": p.updated_at.isoformat() if p.updated_at else None,
            }
            for p in rows
        ]
    }


@router.post("", status_code=201)
def create_project(payload: ProjectCreate, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = Project(
        name=payload.name.strip(),
        description=payload.description,
        length_unit=payload.length_unit,
    )
    db.add(project)
    db.commit()
    db.refresh(project)
    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "length_unit": project.length_unit,
        "coordinate_system": project.coordinate_system,
    }


@router.get("/{project_id}")
def get_project(project_id: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail=f"Project {project_id!r} not found")
    return {
        "id": project.id,
        "name": project.name,
        "description": project.description,
        "length_unit": project.length_unit,
        "coordinate_system": project.coordinate_system,
        "revisions": [
            {
                "id": r.id,
                "model_id": r.model_id,
                "revision_index": r.revision_index,
                "fingerprint": r.fingerprint,
                "dxf_url": r.dxf_url,
                "ifc_url": r.ifc_url,
                "created_at": r.created_at.isoformat() if r.created_at else None,
            }
            for r in project.revisions
        ],
        "takeoff_count": len(project.takeoffs),
        "design_count": len(project.designs),
    }


@router.post("/{project_id}/revisions", status_code=201)
def save_revision(
    project_id: str,
    payload: RevisionCreate,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail=f"Project {project_id!r} not found")
    latest = (
        db.query(EngineeringModelRevision)
        .filter(
            EngineeringModelRevision.project_id == project_id,
            EngineeringModelRevision.model_id == payload.model_id,
        )
        .order_by(EngineeringModelRevision.revision_index.desc())
        .first()
    )
    next_rev = (latest.revision_index + 1) if latest else 1
    rev = EngineeringModelRevision(
        project_id=project_id,
        model_id=payload.model_id,
        schema_id=payload.schema_id,
        revision_index=next_rev,
        fingerprint=payload.fingerprint,
        document_json=payload.document_json,
        dxf_url=payload.dxf_url,
        ifc_url=payload.ifc_url,
    )
    db.add(rev)
    db.commit()
    db.refresh(rev)
    return {
        "id": rev.id,
        "project_id": rev.project_id,
        "model_id": rev.model_id,
        "revision_index": rev.revision_index,
        "fingerprint": rev.fingerprint,
    }


@router.post("/{project_id}/takeoffs", status_code=201)
def save_takeoff(
    project_id: str,
    payload: TakeoffCreate,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail=f"Project {project_id!r} not found")
    rec = QsTakeoffRecord(
        project_id=project_id,
        model_revision_id=payload.model_revision_id,
        category=payload.category,
        items_json=payload.items_json,
        summary_json=payload.summary_json,
        total_cost=payload.total_cost,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"id": rec.id, "project_id": rec.project_id, "category": rec.category}
