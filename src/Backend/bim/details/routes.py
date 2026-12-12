"""FastAPI adapter. Wire get_repository to your storage and add your auth dependency."""
from fastapi import APIRouter, Depends, HTTPException

from . import service
from .models import (AnnotateDetailRequest, AnnotateDetailResponse, CreateDetailRequest,
                     CreateDetailResponse)
from .repository import DetailRepository

router = APIRouter(prefix="/api/bim", tags=["bim-details"])


def get_repository() -> DetailRepository:
    raise NotImplementedError("override get_repository via app.dependency_overrides")


@router.post("/create-detail", response_model=CreateDetailResponse)
def create_detail(req: CreateDetailRequest, repo: DetailRepository = Depends(get_repository)):
    try:
        return service.create_detail(req, repo)
    except service.NotFound as exc:
        raise HTTPException(404, str(exc)) from exc
    except service.EmptyRegion as exc:
        raise HTTPException(422, str(exc)) from exc


@router.post("/annotate-detail", response_model=AnnotateDetailResponse)
def annotate_detail(req: AnnotateDetailRequest, repo: DetailRepository = Depends(get_repository)):
    try:
        return service.annotate_detail(req, repo)
    except service.NotFound as exc:
        raise HTTPException(404, str(exc)) from exc
