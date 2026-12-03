"""Fundi Pulse REST layer.

Usage::

    from fastapi import FastAPI
    from cad_intelligence.api import router, api_lifespan

    app = FastAPI(lifespan=api_lifespan)
    app.include_router(router)

NOTE: ``router`` and ``job_store`` re-exported here shadow the submodules of
the same name as *package attributes*. Import the modules themselves with
``from cad_intelligence.api.router import ...`` or ``sys.modules[...]``,
never ``import cad_intelligence.api.router as m``.
"""

from cad_intelligence.api.job_store import JobStore, job_store
from cad_intelligence.api.router import api_lifespan, router

__all__ = ["router", "JobStore", "job_store", "api_lifespan"]
