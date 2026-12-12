"""POST /api/bim/full-boq and its Excel / PDF exports."""
from __future__ import annotations

import re
from datetime import date
from typing import Any, Callable, Optional, Sequence

from fastapi import APIRouter, Depends, HTTPException, Response

from .export_pdf import build_pdf
from .export_xlsx import build_workbook
from .models import Boq, FullBoqRequest
from .service import EntityRepository, ProjectNotFound, build_full_boq

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def _compute(repo: EntityRepository, body: FullBoqRequest) -> Boq:
    try:
        return build_full_boq(
            repo, body.project_id,
            storeys=body.storeys, sections=body.sections, preliminaries_pct=body.preliminaries_pct,
        )
    except ProjectNotFound:
        raise HTTPException(status_code=404, detail=f"project '{body.project_id}' not found") from None
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None


def _filename(boq: Boq, ext: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", boq.project.name).strip("_") or "project"
    return f"BOQ_{slug}_{date.today().isoformat()}.{ext}"


def create_full_boq_router(
    get_repo: Callable[..., EntityRepository],
    *,
    dependencies: Optional[Sequence[Any]] = None,
) -> APIRouter:
    """Build the router.

    get_repo: a FastAPI dependency returning an EntityRepository (e.g. wraps your DB session).
    dependencies: router-level dependencies, e.g. [Depends(require_user)] for Bearer auth.
    """
    router = APIRouter(prefix="/api/bim/full-boq", tags=["bim-boq"], dependencies=list(dependencies or []))

    @router.post("", response_model=Boq)
    def full_boq(body: FullBoqRequest, repo: EntityRepository = Depends(get_repo)) -> Boq:
        return _compute(repo, body)

    @router.post("/export/xlsx")
    def export_xlsx(body: FullBoqRequest, repo: EntityRepository = Depends(get_repo)) -> Response:
        boq = _compute(repo, body)
        return Response(
            build_workbook(boq), media_type=XLSX_MIME,
            headers={"Content-Disposition": f'attachment; filename="{_filename(boq, "xlsx")}"'},
        )

    @router.post("/export/pdf")
    def export_pdf(body: FullBoqRequest, repo: EntityRepository = Depends(get_repo)) -> Response:
        boq = _compute(repo, body)
        return Response(
            build_pdf(boq), media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="{_filename(boq, "pdf")}"'},
        )

    return router
