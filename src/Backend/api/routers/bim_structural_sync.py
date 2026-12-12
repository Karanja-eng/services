"""
POST /api/bim/structural-sync                         BIM element -> structural model member
GET  /api/bim/structural-sync/entity/{entity_id}      member data for StructuralPanel / Structure Builder pre-load

Mount:  app.include_router(bim_structural_sync.router)
Env:    FUNDI_STRUCT_STORE_DIR   persist records as JSON files (omit = in-memory, lost on restart)
        FUNDI_API_INTERNAL_URL   base URL used to call /api/structural/columns/design (default http://127.0.0.1:8000)
"""
from __future__ import annotations

import os
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, Field

from ..services.structural_sync_core import (
    EntityIn, StructuralStore, SyncError, apply_sync, build_pynite_model, column_design_payload,
    describe_entity,
)

router = APIRouter(prefix="/api/bim", tags=["bim-structural-sync"])


# ------------------------------------------------------------------ schemas
class PositionIn(BaseModel):
    x: float
    y: float
    z: float = 0.0


class EntityBody(BaseModel):
    id: Optional[str] = None          # BIM element id. REQUIRED for element_modified / element_deleted
    type: str                         # 'column' | 'beam' | 'slab' (anything else is ignored with 200)
    params: Dict[str, Any] = Field(default_factory=dict)
    position: Optional[PositionIn] = None


class SyncRequest(BaseModel):
    project_id: str
    trigger: str                      # element_added | element_modified | element_deleted
    entity: EntityBody


# ------------------------------------------------------------------ dependencies (override in tests)
_store = StructuralStore(os.getenv("FUNDI_STRUCT_STORE_DIR") or None)


def get_store() -> StructuralStore:
    return _store


class HttpColumnDesignGateway:
    """Calls the existing column design router. Never raises: a failed design call must not block BIM editing."""

    def __init__(self, base_url: Optional[str] = None, timeout: float = 5.0):
        self.base_url = base_url or os.getenv("FUNDI_API_INTERNAL_URL", "http://127.0.0.1:8000")
        self.timeout = timeout

    async def design(self, payload: Dict[str, Any], authorization: Optional[str] = None) -> Dict[str, Any]:
        try:
            import httpx
            headers = {"Authorization": authorization} if authorization else {}
            async with httpx.AsyncClient(base_url=self.base_url, timeout=self.timeout) as c:
                r = await c.post("/api/structural/columns/design", json=payload, headers=headers)
                r.raise_for_status()
                return {"status": "ok", "result": r.json()}
        except Exception as exc:  # noqa: BLE001 - deliberately broad, see class docstring
            return {"status": "unavailable", "reason": f"{type(exc).__name__}: {exc}"}


def get_column_design_gateway() -> HttpColumnDesignGateway:
    return HttpColumnDesignGateway()


def _http(exc: SyncError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail={"code": exc.code, "message": exc.message})


# ------------------------------------------------------------------ routes
@router.post("/structural-sync")
async def structural_sync(
    req: SyncRequest,
    store: StructuralStore = Depends(get_store),
    gateway: HttpColumnDesignGateway = Depends(get_column_design_gateway),
    authorization: Optional[str] = Header(default=None),
):
    e = req.entity
    ent = EntityIn(id=e.id, type=e.type, params=e.params,
                   position=(e.position.x, e.position.y, e.position.z) if e.position else None)
    try:
        with store.locked(req.project_id) as pm:       # rolls back automatically if anything below raises
            result = apply_sync(pm, req.trigger, ent)
            if not result.get("ignored") and req.trigger != "element_deleted":
                # Rebuild the solver model so bad geometry is caught now. Records stay the source of truth,
                # so a solver problem is reported as a warning rather than blocking the BIM edit.
                try:
                    build_pynite_model(pm)
                except ImportError:
                    result["warnings"].append("PyNite not installed: records saved, solver model not built")
                except Exception as exc:  # noqa: BLE001
                    result["warnings"].append(f"solver_model_build_failed: {type(exc).__name__}: {exc}")
            detail = (describe_entity(pm, result["bim_entity_id"])
                      if result.get("design_summary") is not None else None)
    except SyncError as exc:
        raise _http(exc)

    if detail is not None:                              # column: preliminary design call, outside the lock
        design = await gateway.design(column_design_payload(detail), authorization)
        result["design_summary"]["design_status"] = design["status"]
        if design["status"] == "ok":
            result["design_summary"]["preliminary_design"] = design["result"]
        else:
            result["design_summary"]["design_unavailable_reason"] = design["reason"]
    return result


@router.get("/structural-sync/entity/{entity_id}")
def get_structural_member(entity_id: str, project_id: str = Query(...), store: StructuralStore = Depends(get_store)):
    try:
        return describe_entity(store.read(project_id), entity_id)
    except SyncError as exc:
        raise _http(exc)
