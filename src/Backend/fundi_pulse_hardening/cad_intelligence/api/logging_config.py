"""Structured JSON-lines logging."""

from __future__ import annotations

import json
import logging
import re
import sys
import time
from datetime import datetime, timezone

LOGGER_NAME = "fundi_pulse"
FIELDS = ("job_id", "user_id", "endpoint", "method", "status_code", "duration_ms", "file_count")
_JOB_PATH = re.compile(r"/api/cad-intelligence/(?:result|status|jobs?|boq)/([A-Za-z0-9_-]{1,64})")


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": datetime.fromtimestamp(record.created, timezone.utc).isoformat(),
            "level": record.levelname,
            "logger": record.name,
            **{field: getattr(record, field, None) for field in FIELDS},
            "message": record.getMessage(),
        }
        if record.exc_info:
            entry["exc_info"] = self.formatException(record.exc_info)
        return json.dumps(entry, default=str)


def configure_logging(level: str = "INFO") -> logging.Logger:
    logger = logging.getLogger(LOGGER_NAME)
    if not any(isinstance(h.formatter, JsonFormatter) for h in logger.handlers):
        handler = logging.StreamHandler(sys.stdout)
        handler.setFormatter(JsonFormatter())
        logger.addHandler(handler)
    logger.setLevel(level.upper())
    logger.propagate = False
    logging.getLogger("uvicorn.access").disabled = True  # replaced by our request log
    return logger


class RequestLoggingMiddleware:
    """Pure ASGI middleware that logs each request once, on completion."""

    def __init__(self, app) -> None:
        self.app = app
        self.logger = logging.getLogger(LOGGER_NAME)

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        started = time.perf_counter()
        state = scope.setdefault("state", {})
        status = 500

        async def capture(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
            await send(message)

        error: BaseException | None = None
        try:
            await self.app(scope, receive, capture)
        except BaseException as exc:
            error, status = exc, 500
            raise
        finally:
            self._log(scope, state, status, started, error or state.get("error"))

    def _log(self, scope, state, status, started, error) -> None:
        path = scope["path"]  # query string deliberately excluded
        job_id = scope.get("path_params", {}).get("job_id")
        if not job_id:
            match = _JOB_PATH.search(path)
            job_id = match.group(1) if match else None
        level = logging.ERROR if status >= 500 else logging.WARNING if status >= 400 else logging.INFO
        self.logger.log(
            level,
            "%s %s -> %s",
            scope["method"],
            path,
            status,
            exc_info=(type(error), error, error.__traceback__) if error and status >= 500 else None,
            extra={
                "job_id": job_id,
                "user_id": state.get("user_id"),
                "endpoint": path,
                "method": scope["method"],
                "status_code": status,
                "duration_ms": round((time.perf_counter() - started) * 1000),
                "file_count": state.get("file_count", 0),
            },
        )
