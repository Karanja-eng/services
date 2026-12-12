"""POST /api/bim/check-model.

Mount behind the same authentication and project-ownership dependency as other BIM routes.
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import ValidationError

from api.schemas.model_check import CheckerRules, CheckModelRequest, CheckModelResponse
from api.services.model_checker import run_model_check
from api.services.model_repository import ModelRepository, get_model_repository

router = APIRouter(prefix="/api/bim", tags=["bim"])


def get_checker_rules() -> CheckerRules:
    return CheckerRules()


@router.post("/check-model", response_model=CheckModelResponse)
def check_model(  # sync on purpose: CPU-bound, so FastAPI runs it in the threadpool
    request: CheckModelRequest,
    repository: ModelRepository = Depends(get_model_repository),
    rules: CheckerRules = Depends(get_checker_rules),
) -> CheckModelResponse:
    try:
        model = repository.get(request.project_id)
    except ValidationError as exc:
        problems = [f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:20]]
        raise HTTPException(422, detail={"message": "Stored BIM model is invalid",
                                         "problems": problems}) from exc
    if model is None:
        raise HTTPException(404, detail="BIM model not found for project")
    return run_model_check(model, rules)
