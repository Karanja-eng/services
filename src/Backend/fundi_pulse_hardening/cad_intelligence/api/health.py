"""Unauthenticated health check for the load balancer.

Assumes each job owns one directory directly under the job tmp dir.
"""

from __future__ import annotations

import importlib
import os
import tempfile
import time
from pathlib import Path

from fastapi import APIRouter
from starlette.responses import JSONResponse

router = APIRouter()
_STARTED = time.monotonic()


def job_dir() -> Path:
    return Path(os.getenv("PULSE_TMP_DIR", "/tmp/fundi_pulse"))


def _version() -> str:
    try:
        return str(importlib.import_module("cad_intelligence").__version__)
    except Exception:
        return "unknown"


def _pipeline_importable() -> bool:
    try:
        importlib.import_module(os.getenv("PULSE_PIPELINE_MODULE", "cad_intelligence.pipeline"))
        return True
    except Exception:
        return False


def _tmp_dir_writable() -> bool:
    try:
        with tempfile.NamedTemporaryFile(dir=job_dir(), prefix=".health-"):
            pass
        return True
    except OSError:
        return False


def _job_stats() -> tuple[int, float | None]:
    modified: list[float] = []
    try:
        with os.scandir(job_dir()) as entries:
            for entry in entries:
                try:
                    if entry.is_dir(follow_symlinks=False):
                        modified.append(entry.stat(follow_symlinks=False).st_mtime)
                except OSError:
                    continue  # removed while scanning
    except OSError:
        return 0, None
    if not modified:
        return 0, None
    return len(modified), round(max(0.0, time.time() - min(modified)) / 60, 2)


@router.get("/api/cad-intelligence/health")
def health():
    importable = _pipeline_importable()
    writable = _tmp_dir_writable()
    active, oldest = _job_stats()
    stale_after = float(os.getenv("PULSE_STALE_JOB_MINUTES", "1500"))

    if not (importable and writable):
        status = "down"
    elif oldest is not None and oldest > stale_after:
        status = "degraded"  # cleanup is overdue
    else:
        status = "ok"

    body = {
        "status": status,
        "version": _version(),
        "checks": {
            "pipeline_importable": importable,
            "tmp_dir_writable": writable,
            "active_jobs": active,
            "oldest_job_age_minutes": oldest,
        },
        "uptime_seconds": round(time.monotonic() - _STARTED, 2),
    }
    return JSONResponse(body, status_code=503 if status == "down" else 200)
