"""Project and revision endpoints.

Integration contract with the existing application modules:
  backend.database.get_db          -> sync SQLAlchemy Session dependency
  backend.auth.get_current_user    -> authenticated user exposing `.id`
  backend.models.Project           -> id (UUID), owner_id, name, building_name,
                                      created_at, updated_at
  backend.models.ProjectRevision   -> id (UUID), project_id, revision_number,
                                      document_json (JSONB), created_at;
                                      UNIQUE (project_id, revision_number)
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated, Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import ValidationError
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, defer

from backend.auth import get_current_user
from backend.database import get_db
from backend.models import Project, ProjectRevision, User
from backend.schemas.project import (
    ProjectCreate,
    ProjectOut,
    RevisionCreate,
    RevisionOut,
    RevisionSummary,
    WorkspaceDocument,
)

router = APIRouter(prefix="/projects", tags=["projects"])

DbSession = Annotated[Session, Depends(get_db)]
CurrentUser = Annotated[User, Depends(get_current_user)]


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _comparable(document: dict[str, Any]) -> dict[str, Any]:
    """Document content without the volatile `savedAt` timestamp."""
    return {key: value for key, value in document.items() if key != "savedAt"}


def _load_project(
    db: Session, project_id: UUID, user: User, *, for_update: bool = False
) -> Project:
    stmt = select(Project).where(Project.id == project_id, Project.owner_id == user.id)
    if for_update:
        stmt = stmt.with_for_update()
    project = db.execute(stmt).scalar_one_or_none()
    if project is None:
        # 404 (not 403) so project ids of other users are not disclosed.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found")
    return project


def _latest_revision(
    db: Session, project_id: UUID, *, with_document: bool = False
) -> ProjectRevision | None:
    stmt = (
        select(ProjectRevision)
        .where(ProjectRevision.project_id == project_id)
        .order_by(ProjectRevision.revision_number.desc())
        .limit(1)
    )
    if not with_document:
        stmt = stmt.options(defer(ProjectRevision.document_json))
    return db.execute(stmt).scalar_one_or_none()


def _project_out(db: Session, project: Project) -> ProjectOut:
    latest = _latest_revision(db, project.id)
    count = db.execute(
        select(func.count())
        .select_from(ProjectRevision)
        .where(ProjectRevision.project_id == project.id)
    ).scalar_one()
    return ProjectOut(
        id=project.id,
        name=project.name,
        building_name=project.building_name,
        created_at=project.created_at,
        updated_at=project.updated_at,
        revision_count=count,
        latest_revision=RevisionSummary.model_validate(latest) if latest else None,
    )


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
def create_project(payload: ProjectCreate, db: DbSession, user: CurrentUser) -> ProjectOut:
    """Create a project together with its first revision."""
    now = _utcnow()
    document = payload.document.model_dump(mode="json", by_alias=True)

    project = Project(
        id=uuid4(),
        owner_id=user.id,
        name=payload.name,
        building_name=payload.building_name or payload.document.building_name.strip() or None,
        created_at=now,
        updated_at=now,
    )
    revision = ProjectRevision(
        id=uuid4(),
        project_id=project.id,
        revision_number=1,
        document_json=document,
        created_at=now,
    )

    # Build the response from local values so no reload of the large JSON is needed after commit.
    result = ProjectOut(
        id=project.id,
        name=project.name,
        building_name=project.building_name,
        created_at=now,
        updated_at=now,
        revision_count=1,
        latest_revision=RevisionSummary(
            id=revision.id,
            project_id=project.id,
            revision_number=1,
            created_at=now,
        ),
    )

    db.add(project)
    db.flush()  # the project row must exist before its revision references it
    db.add(revision)
    try:
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise
    return result


@router.get("/{project_id}", response_model=ProjectOut)
def get_project(project_id: UUID, db: DbSession, user: CurrentUser) -> ProjectOut:
    project = _load_project(db, project_id, user)
    return _project_out(db, project)


@router.post(
    "/{project_id}/revisions",
    response_model=RevisionSummary,
    status_code=status.HTTP_201_CREATED,
)
def create_revision(
    project_id: UUID,
    payload: RevisionCreate,
    response: Response,
    db: DbSession,
    user: CurrentUser,
) -> RevisionSummary:
    """Append a revision. Returns 200 with the existing latest revision if content is unchanged."""
    # Row lock serialises concurrent saves so revision numbers stay gapless.
    project = _load_project(db, project_id, user, for_update=True)
    document = payload.document.model_dump(mode="json", by_alias=True)

    latest = _latest_revision(db, project.id, with_document=True)
    if latest is not None and _comparable(latest.document_json) == _comparable(document):
        summary = RevisionSummary.model_validate(latest)
        db.rollback()  # releases the row lock; nothing was changed
        response.status_code = status.HTTP_200_OK
        return summary

    now = _utcnow()
    revision = ProjectRevision(
        id=uuid4(),
        project_id=project.id,
        revision_number=(latest.revision_number + 1) if latest is not None else 1,
        document_json=document,
        created_at=now,
    )
    summary = RevisionSummary(
        id=revision.id,
        project_id=project.id,
        revision_number=revision.revision_number,
        created_at=now,
    )

    project.name = payload.document.project_name.strip() or project.name
    project.building_name = payload.document.building_name.strip() or project.building_name
    project.updated_at = now
    db.add(revision)

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Concurrent revision conflict; please retry"
        )
    except SQLAlchemyError:
        db.rollback()
        raise
    return summary


@router.get("/{project_id}/revisions/{revision_id}", response_model=RevisionOut)
def get_revision(
    project_id: UUID, revision_id: UUID, db: DbSession, user: CurrentUser
) -> RevisionOut:
    stmt = (
        select(ProjectRevision)
        .join(Project, Project.id == ProjectRevision.project_id)
        .where(
            ProjectRevision.id == revision_id,
            ProjectRevision.project_id == project_id,
            Project.owner_id == user.id,
        )
    )
    revision = db.execute(stmt).scalar_one_or_none()
    if revision is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Revision not found")

    try:
        document = WorkspaceDocument.model_validate(revision.document_json)
    except ValidationError:
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "Stored revision does not match the workspace schema",
        )

    return RevisionOut(
        id=revision.id,
        project_id=revision.project_id,
        revision_number=revision.revision_number,
        created_at=revision.created_at,
        document=document,
    )
