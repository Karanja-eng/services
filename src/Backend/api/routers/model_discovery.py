"""Backend model, RAG, and template discovery endpoints for frontend consumption."""
from __future__ import annotations

from fastapi import APIRouter

from api.services.model_client import model_client

router = APIRouter(prefix="/api/model", tags=["model-discovery"])


@router.get("/health")
async def model_health():
    """Report actual remote model readiness without exposing credentials."""
    return await model_client.health()


@router.get("/adapters")
async def model_adapters():
    """Discover active and available LoRA adapters from the remote inference server."""
    return await model_client.adapters()


@router.get("/capabilities")
async def model_capabilities():
    """Combined discovery payload for frontend UI: model, adapters, RAG, and template ingestion."""
    health = await model_client.health()
    adapters = await model_client.adapters()

    rag_status = {"available": False, "mode": "unavailable", "chunks": 0}
    try:
        from api.services.rag_service import get_rag_service

        rag_status = get_rag_service().status()
    except Exception:
        pass

    template_status = {"available": False, "total": 0, "pending_review": 0}
    try:
        from api.services.template_ingest_service import get_ingestion_summary

        template_status = get_ingestion_summary()
    except Exception:
        pass

    return {
        "model": {
            "available": health.get("available", False),
            "status": health.get("status", "offline"),
            "provider": health.get("provider"),
            "model_name": health.get("model"),
            "streaming": health.get("streaming", True),
            "multimodal": health.get("multimodal", True),
            "active_adapter": adapters.get("active_adapter"),
            "adapters": adapters.get("adapters", []),
        },
        "rag": rag_status,
        "templates": template_status,
    }
