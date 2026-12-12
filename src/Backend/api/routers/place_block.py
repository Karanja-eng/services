"""POST /api/bim/place-block and the DXF download it links to."""
from typing import Any, Protocol
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, ValidationError

from api.services.bim_block_registry import (
    BIMBlockRegistry, GeneratorNotBound, UnknownBlockType, registry,
)
from label_guard import LabelMismatchError


class Position(BaseModel):
    """Millimetres, model coordinates."""

    model_config = ConfigDict(allow_inf_nan=False)
    x: float
    y: float
    z: float


class PlaceBlockRequest(BaseModel):
    project_id: str
    storey_id: str
    block_type: str
    params: dict[str, Any]
    position: Position


class PlaceBlockResponse(BaseModel):
    entity_id: str
    dxf_preview_url: str
    ifc_entity_type: str


class BlockEntity(BaseModel):
    entity_id: str
    project_id: str
    storey_id: str
    block_type: str
    ifc_entity_type: str
    layer_prefix: str
    params: dict[str, Any]
    position: Position


class ModelRepository(Protocol):
    """Adapter over the canonical model."""

    def storey_exists(self, project_id: str, storey_id: str) -> bool: ...
    def add_block(self, entity: BlockEntity, dxf: bytes) -> None: ...
    def get_dxf(self, entity_id: str) -> bytes | None: ...


def get_repository() -> ModelRepository:
    raise HTTPException(503, "Canonical model repository is not configured")


def get_registry() -> BIMBlockRegistry:
    return registry


router = APIRouter(prefix="/api/bim", tags=["bim"])


@router.post("/place-block", response_model=PlaceBlockResponse, status_code=201)
def place_block(
    request: PlaceBlockRequest,
    repo: ModelRepository = Depends(get_repository),
    blocks: BIMBlockRegistry = Depends(get_registry),
) -> PlaceBlockResponse:
    try:
        family = blocks.get(request.block_type)
    except UnknownBlockType:
        raise HTTPException(404, f"Unknown block_type {request.block_type!r}")
    if not repo.storey_exists(request.project_id, request.storey_id):
        raise HTTPException(404, "Storey not found in project")
    try:
        dxf = family.generate_dxf(request.params)
    except ValidationError as exc:
        raise HTTPException(422, exc.errors(include_url=False, include_context=False, include_input=False))
    except GeneratorNotBound as exc:
        raise HTTPException(501, str(exc))
    except LabelMismatchError as exc:
        raise HTTPException(500, str(exc))

    entity = BlockEntity(
        entity_id=str(uuid4()),
        project_id=request.project_id,
        storey_id=request.storey_id,
        block_type=family.block_type,
        ifc_entity_type=family.ifc_entity_type,
        layer_prefix=family.layer_prefix,
        params=request.params,
        position=request.position,
    )
    repo.add_block(entity, dxf)
    return PlaceBlockResponse(
        entity_id=entity.entity_id,
        dxf_preview_url=f"/api/bim/blocks/{entity.entity_id}/preview.dxf",
        ifc_entity_type=entity.ifc_entity_type,
    )


@router.get("/blocks/{entity_id}/preview.dxf")
def preview(entity_id: str, repo: ModelRepository = Depends(get_repository)) -> Response:
    dxf = repo.get_dxf(entity_id)
    if dxf is None:
        raise HTTPException(404, "Block not found")
    return Response(dxf, media_type="application/dxf")
