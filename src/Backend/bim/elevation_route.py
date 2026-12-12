"""FastAPI wrapper. Wire get_repository (and your auth) in the app."""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .elevation_service import BimRepository, build_view

router = APIRouter(prefix="/api/bim", tags=["bim"])


class ElevationRequest(BaseModel):
    project_id: str = Field(min_length=1)
    elevation_id: str = Field(min_length=1)
    direction_deg: float = Field(allow_inf_nan=False)


def get_repository() -> BimRepository:
    raise NotImplementedError("override via app.dependency_overrides[get_repository]")


# TODO: add the project-access dependency used by your other BIM routes.
# Plain def: FastAPI runs it in a threadpool, so the CPU work won't block the loop.
@router.post("/generate-elevation")
def generate_elevation_route(body: ElevationRequest,
                             repo: BimRepository = Depends(get_repository)) -> dict:
    try:
        return build_view(repo, body.project_id, body.elevation_id, body.direction_deg)
    except LookupError as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
