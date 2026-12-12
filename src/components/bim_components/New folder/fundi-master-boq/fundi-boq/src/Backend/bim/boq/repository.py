"""Entity repositories: SQLAlchemy (PostgreSQL) for the app, in-memory for tests and tooling.

The SQL repository reads two tables. If your schema differs, change the Table
definitions below (column names only) - nothing else depends on them:

  projects(id, name, client, location, qs_firm, nca_reg_no)
  canonical_entities(id, project_id, type, storey, props JSON)

`props` holds the measurement properties of CanonicalEntity (length, width, ...).
"""
from __future__ import annotations

from typing import Optional

from sqlalchemy import JSON, Column, MetaData, String, Table, select
from sqlalchemy.orm import Session

from .models import ProjectInfo

# A private MetaData so these definitions never interfere with the app's Alembic metadata.
_metadata = MetaData()

projects = Table(
    "projects", _metadata,
    Column("id", String, primary_key=True),
    Column("name", String),
    Column("client", String),
    Column("location", String),
    Column("qs_firm", String),
    Column("nca_reg_no", String),
)

canonical_entities = Table(
    "canonical_entities", _metadata,
    Column("id", String, primary_key=True),
    Column("project_id", String, index=True),
    Column("type", String),
    Column("storey", String),
    Column("props", JSON),
)


class SqlAlchemyEntityRepository:
    def __init__(self, session: Session) -> None:
        self._session = session

    def get_project(self, project_id: str) -> Optional[ProjectInfo]:
        row = self._session.execute(select(projects).where(projects.c.id == project_id)).mappings().first()
        if row is None:
            return None
        data = {k: v for k, v in row.items() if v is not None}
        return ProjectInfo(**data)

    def list_entities(self, project_id: str) -> list[dict]:
        rows = self._session.execute(
            select(canonical_entities).where(canonical_entities.c.project_id == project_id).order_by(canonical_entities.c.id)
        ).mappings()
        out = []
        for r in rows:
            flat = dict(r["props"] or {})
            flat.update(id=r["id"], type=r["type"])
            if r["storey"]:
                flat["storey"] = r["storey"]
            out.append(flat)
        return out


class InMemoryEntityRepository:
    def __init__(self, projects_: Optional[dict[str, ProjectInfo]] = None, entities: Optional[dict[str, list[dict]]] = None) -> None:
        self._projects = projects_ or {}
        self._entities = entities or {}

    def add_project(self, project: ProjectInfo, entities: list[dict]) -> None:
        self._projects[project.id] = project
        self._entities[project.id] = list(entities)

    def get_project(self, project_id: str) -> Optional[ProjectInfo]:
        return self._projects.get(project_id)

    def list_entities(self, project_id: str) -> list[dict]:
        return [dict(e) for e in self._entities.get(project_id, [])]
