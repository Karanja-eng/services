"""HTTP endpoints for the drawing-intelligence pipeline.

Wire into ``router.py`` with two lines (``get_db`` is the session dependency
``router.py`` already uses)::

    from .pipeline_routes import build_pipeline_router

    router.include_router(build_pipeline_router(get_db, prefix=""))

Routes are defined relative to ``/api/drawing``. Pass ``prefix="/api/drawing"``
(the default) when including the sub-router on an app/router that has no
prefix of its own, or ``prefix=""`` when ``router`` already carries it.

Endpoints
---------
POST /api/drawing/{source_doc_id}/run-pipeline          → 202, runs in the background
GET  /api/drawing/{source_doc_id}/pipeline-status       → current PipelineStatus
GET  /api/drawing/projects/{project_id}/pipeline-results → aggregate over the project
"""

from __future__ import annotations

import asyncio
import inspect
import logging
import uuid
from typing import Any, Callable, Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import MetaData, Table, select
from sqlalchemy import inspect as sa_inspect

from .pipeline_orchestrator import (
    PipelineOptions,
    create_pipeline_status,
    pipeline_registry,
    run_full_pipeline,
)

logger = logging.getLogger(__name__)

# Tables/columns searched (in order) when resolving a source document's file.
_SOURCE_DOCUMENT_TABLES = ("source_documents", "fundi_source_documents", "drawings")
_FILE_PATH_COLUMNS = ("file_path", "storage_path", "path")


class PipelineOptionsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    skip_mep: bool = False
    skip_structural_model: bool = False
    auto_accept_threshold: float = Field(0.75, ge=0.0, le=1.0)
    include_loads: bool = True
    max_proposals: int = Field(500, ge=1, le=10_000)

    def to_options(self) -> PipelineOptions:
        return PipelineOptions(**self.model_dump())


class RunPipelineRequest(BaseModel):
    project_id: uuid.UUID
    options: PipelineOptionsIn = Field(default_factory=PipelineOptionsIn)


class RunPipelineResponse(BaseModel):
    pipeline_id: str
    status_url: str


class ProjectPipelineResults(BaseModel):
    drawings: int
    total_rooms: int
    total_floor_area_m2: float
    total_elements: int
    qs_items: int
    structural_models_built: int
    warnings: int
    errors: int


def resolve_source_file_path(db: Any, source_doc_id: str) -> Optional[str]:
    """Look up the stored file path of a source document.

    The path always comes from the database, never from the request body, so a
    client cannot point the pipeline at arbitrary files. Returns ``None`` when
    no matching record is found; the ingest step then reports the problem in
    the pipeline status.
    """
    try:
        connection = db.connection()
        inspector = sa_inspect(connection)
        for table_name in _SOURCE_DOCUMENT_TABLES:
            if not inspector.has_table(table_name):
                continue
            table = Table(table_name, MetaData(), autoload_with=connection)
            path_column = next((c for c in _FILE_PATH_COLUMNS if c in table.c), None)
            if path_column is None or "id" not in table.c:
                continue
            row = db.execute(select(table.c[path_column]).where(table.c["id"] == source_doc_id)).first()
            if row and row[0]:
                return str(row[0])
    except Exception:  # noqa: BLE001 - resolution failure is reported by the ingest step
        logger.exception("Could not resolve file path for source document %s", source_doc_id)
        try:
            db.rollback()
        except Exception:  # noqa: BLE001
            pass
    return None


def _open_session(get_db: Callable[..., Any]):
    """Open a session from the app's ``get_db`` dependency. Returns ``(session, closer)``."""
    produced = get_db()
    if inspect.isgenerator(produced):
        return next(produced), produced.close
    return produced, getattr(produced, "close", lambda: None)


def _run_pipeline_background(
    get_db: Callable[..., Any],
    pipeline_id: str,
    source_doc_id: str,
    project_id: str,
    options: PipelineOptions,
) -> None:
    """Background task body.

    Deliberately a plain ``def``: Starlette runs it in a worker thread, so the
    pipeline gets its own event loop and DB session without blocking the
    server's event loop.
    """
    closer: Callable[[], None] = lambda: None  # noqa: E731
    try:
        db, closer = _open_session(get_db)
        file_path = resolve_source_file_path(db, source_doc_id)
        asyncio.run(
            run_full_pipeline(
                source_doc_id=source_doc_id,
                project_id=project_id,
                db=db,
                options=options,
                file_path=file_path,
                pipeline_id=pipeline_id,
            )
        )
    except Exception as exc:  # noqa: BLE001 - never leave a status stuck "running"
        logger.exception("Pipeline %s failed outside the step runner", pipeline_id)
        current = pipeline_registry.get(pipeline_id)
        if current is not None and not current.is_complete:
            current.warnings.append(f"Pipeline could not run: {type(exc).__name__}: {exc}")
            current.is_complete = True
            current.current_step = None
    finally:
        try:
            closer()
        except Exception:  # noqa: BLE001
            logger.exception("Failed to close pipeline DB session")


def build_pipeline_router(get_db: Callable[..., Any], prefix: str = "/api/drawing") -> APIRouter:
    router = APIRouter(prefix=prefix, tags=["drawing-pipeline"])

    @router.post(
        "/{source_doc_id}/run-pipeline",
        status_code=status.HTTP_202_ACCEPTED,
        response_model=RunPipelineResponse,
    )
    def run_pipeline(source_doc_id: str, body: RunPipelineRequest, background_tasks: BackgroundTasks):
        running = pipeline_registry.latest_for_document(source_doc_id)
        if running is not None and not running.is_complete:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "message": "A pipeline is already running for this drawing",
                    "pipeline_id": running.pipeline_id,
                },
            )
        project_id = str(body.project_id)
        pipeline = create_pipeline_status(source_doc_id, project_id)
        background_tasks.add_task(
            _run_pipeline_background,
            get_db,
            pipeline.pipeline_id,
            source_doc_id,
            project_id,
            body.options.to_options(),
        )
        return RunPipelineResponse(
            pipeline_id=pipeline.pipeline_id,
            status_url=f"{prefix}/{source_doc_id}/pipeline-status",
        )

    @router.get("/{source_doc_id}/pipeline-status")
    def pipeline_status(source_doc_id: str) -> dict:
        current = pipeline_registry.latest_for_document(source_doc_id)
        if current is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No pipeline has run for this drawing")
        return current.to_dict()

    @router.get("/projects/{project_id}/pipeline-results", response_model=ProjectPipelineResults)
    def project_pipeline_results(project_id: uuid.UUID) -> ProjectPipelineResults:
        statuses = pipeline_registry.latest_for_project(str(project_id))
        totals = ProjectPipelineResults(
            drawings=len(statuses),
            total_rooms=0,
            total_floor_area_m2=0.0,
            total_elements=0,
            qs_items=0,
            structural_models_built=0,
            warnings=0,
            errors=0,
        )
        for item in statuses:
            summary = item.result_summary
            totals.total_rooms += int(summary.get("room_count", 0))
            totals.total_floor_area_m2 += float(summary.get("floor_area_m2", 0.0))
            totals.total_elements += int(summary.get("proposal_count", 0))
            totals.qs_items += int(summary.get("qs_item_count", 0))
            totals.structural_models_built += int(bool(summary.get("structural_model_built")))
            totals.warnings += len(item.warnings) + int(summary.get("structural_warnings", 0))
            totals.errors += len(item.steps_failed) + int(summary.get("structural_errors", 0))
        totals.total_floor_area_m2 = round(totals.total_floor_area_m2, 3)
        return totals

    return router
