"""FastAPI route. Wire up with:
    app.include_router(router)
    app.dependency_overrides[get_project_repository] = lambda: YourRepository()
Add your auth / project-access dependency to the router before shipping.
"""
from fastapi import APIRouter, Depends, HTTPException

from .interior_elevation import (ElevationError, InteriorElevationRequest,
                                 InteriorElevationResponse, ProjectRepository,
                                 build_interior_elevation)

router = APIRouter(prefix="/api/bim", tags=["bim"])


def get_project_repository() -> ProjectRepository:
    raise NotImplementedError("Override with the canonical-model repository")


@router.post("/interior-elevation", response_model=InteriorElevationResponse)
def interior_elevation(
    body: InteriorElevationRequest,
    repo: ProjectRepository = Depends(get_project_repository),
) -> InteriorElevationResponse:
    project = repo.load_project(body.project_id)
    if project is None:
        raise HTTPException(404, f"Project '{body.project_id}' not found")
    try:
        return build_interior_elevation(project, body.room_id, body.face_direction)
    except ElevationError as exc:
        raise HTTPException(exc.status, exc.detail) from exc
