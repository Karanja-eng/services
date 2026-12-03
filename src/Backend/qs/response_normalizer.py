"""FastAPI middleware to normalize QS JSON responses for Android consumers."""

from __future__ import annotations

import json
import re
from typing import Any

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

_NUMERIC_SUFFIXES = (
    "_amount",
    "_cost",
    "_rate",
    "_quantity",
    "_area",
    "_volume",
    "_length",
)
_LIST_KEY_HINTS = (
    "items",
    "results",
    "rooms",
    "sheets",
    "apertures",
    "warnings",
    "errors",
    "bars",
    "sections",
    "members",
    "nodes",
    "supports",
    "doors",
    "windows",
)
_ACRONYMS = {"nrm2", "csmm", "smm7", "kes", "mep", "dxf", "dwg", "rc", "boq", "bbs", "id"}
_CAMEL_ACRONYM_RE = re.compile(r"([a-z0-9])([A-Z])")


def snake_to_camel(key: str) -> str:
    """Convert snake_case key to camelCase while preserving known acronyms."""
    if "_" not in key:
        return key
    parts = [p for p in key.split("_") if p != ""]
    if not parts:
        return key
    head = parts[0].lower()
    tail = []
    for p in parts[1:]:
        low = p.lower()
        if low in _ACRONYMS and len(low) <= 4:
            tail.append(low.capitalize() if low != "id" else "Id")
        else:
            tail.append(p[:1].upper() + p[1:])
    return head + "".join(tail)


def _normalize_value(value: Any, orig_key: str = "") -> Any:
    if isinstance(value, dict):
        out: dict[str, Any] = {}
        for k, v in value.items():
            k_str = str(k)
            normalized_v = _normalize_value(v, k_str)
            out[snake_to_camel(k_str)] = normalized_v
        return out
    if isinstance(value, list):
        return [_normalize_value(item, orig_key) for item in value]
    if value is None:
        low_key = orig_key.lower()
        if any(low_key.endswith(h) or low_key == h for h in _LIST_KEY_HINTS):
            return []
        return None
    if isinstance(value, str) and orig_key.lower().endswith(_NUMERIC_SUFFIXES):
        try:
            return float(value)
        except ValueError:
            return value
    return value


def normalize_qs_payload(payload: Any) -> Any:
    """Recursively normalize a QS JSON payload for Android compatibility."""
    return _normalize_value(payload)


class QSResponseNormalizerMiddleware(BaseHTTPMiddleware):
    """Normalize JSON responses under /api/takeoff/ and /api/boq/."""

    async def dispatch(self, request: Request, call_next) -> Response:
        response = await call_next(request)
        path = request.url.path
        if not (path.startswith("/api/takeoff/") or path.startswith("/api/boq/")):
            return response

        content_type = response.headers.get("content-type", "")
        if "application/json" not in content_type.lower():
            response.headers["X-Fundi-QS-Version"] = "2.0"
            return response

        body_bytes = b""
        async for chunk in response.body_iterator:
            body_bytes += chunk

        try:
            parsed = json.loads(body_bytes.decode("utf-8"))
            normalized = normalize_qs_payload(parsed)
            new_bytes = json.dumps(normalized, ensure_ascii=False).encode("utf-8")
        except Exception:
            new_bytes = body_bytes

        headers = dict(response.headers)
        headers.pop("content-length", None)
        headers["X-Fundi-QS-Version"] = "2.0"
        return Response(
            content=new_bytes,
            status_code=response.status_code,
            headers=headers,
            media_type="application/json",
        )
