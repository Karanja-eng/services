"""Standalone Fundi Pulse application (Docker entry point)."""

from __future__ import annotations

import importlib
import os
import shutil
import time
from contextlib import asynccontextmanager

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.exception_handlers import http_exception_handler
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.cors import CORSMiddleware

from . import health
from .logging_config import RequestLoggingMiddleware, configure_logging
from .middleware.auth import API_PREFIX, require_auth
from .middleware.file_validator import MAX_FILE_BYTES, MaxBodySizeMiddleware, validate_upload_files
from .middleware.rate_limiter import enforce_rate_limit


def load_router() -> APIRouter:
    """Import the existing router. Fails loudly at startup if the path is wrong."""
    target = os.getenv("PULSE_ROUTER", "cad_intelligence.api.router:router")
    module_name, _, attribute = target.partition(":")
    return getattr(importlib.import_module(module_name), attribute or "router")


def purge_old_jobs() -> None:
    """Delete job directories older than the retention period."""
    cutoff = time.time() - float(os.getenv("PULSE_JOB_RETENTION_HOURS", "24")) * 3600
    root = health.job_dir()
    if not root.is_dir():
        return
    for path in root.iterdir():
        try:
            if path.is_dir() and not path.is_symlink() and path.stat().st_mtime < cutoff:
                shutil.rmtree(path, ignore_errors=True)
        except FileNotFoundError:
            continue  # another worker removed it


@asynccontextmanager
async def lifespan(app: FastAPI):
    health.job_dir().mkdir(parents=True, exist_ok=True)
    yield
    purge_old_jobs()


async def _record_server_errors(request: Request, exc: StarletteHTTPException):
    if exc.status_code >= 500:
        request.state.error = exc  # lets the request log include exc_info
    return await http_exception_handler(request, exc)


def create_app(router: APIRouter | None = None) -> FastAPI:
    configure_logging(os.getenv("LOG_LEVEL", "INFO"))
    router = router if router is not None else load_router()

    app = FastAPI(
        title="Fundi Pulse API",
        docs_url=f"{API_PREFIX}/docs",
        openapi_url=f"{API_PREFIX}/openapi.json",
        redoc_url=None,
        lifespan=lifespan,
    )
    app.add_exception_handler(StarletteHTTPException, _record_server_errors)

    # Registered first so it wins over any health route in the existing router.
    app.include_router(health.router)

    has_prefix = any(getattr(r, "path", "").startswith(API_PREFIX) for r in router.routes)
    app.include_router(
        router,
        prefix="" if has_prefix else API_PREFIX,
        # Order matters: authenticate, then rate limit, then inspect files.
        dependencies=[Depends(require_auth), Depends(enforce_rate_limit), Depends(validate_upload_files)],
    )

    # The last middleware added is the outermost.
    app.add_middleware(
        MaxBodySizeMiddleware,
        max_bytes=int(os.getenv("PULSE_MAX_REQUEST_BYTES", str(2 * MAX_FILE_BYTES + 1024 * 1024))),
    )
    origins = [o.strip() for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=False,  # auth travels in headers, not cookies
            allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "X-Fundi-Key"],
            expose_headers=["Retry-After"],
        )
    app.add_middleware(RequestLoggingMiddleware)
    return app


def __getattr__(name: str):
    """Build `app` on first access, so tests can import create_app on its own."""
    if name == "app":
        globals()["app"] = create_app()
        return globals()["app"]
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
