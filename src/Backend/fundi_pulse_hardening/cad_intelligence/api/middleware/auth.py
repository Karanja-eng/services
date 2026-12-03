"""Authentication for cad-intelligence endpoints.

Used as a FastAPI dependency (not global middleware), so health stays clean.
"""

from __future__ import annotations

import hashlib
import hmac
import os
import re

import jwt
from fastapi import HTTPException, Request

API_PREFIX = "/api/cad-intelligence"
EXEMPT_PATHS = frozenset({f"{API_PREFIX}/docs", f"{API_PREFIX}/health"})
_SAFE_ID = re.compile(r"^[A-Za-z0-9_.@-]{1,64}$")


def _matches(candidate: str, secret: str) -> bool:
    """Constant-time comparison. Empty secrets never match."""
    if not candidate or not secret:
        return False
    return hmac.compare_digest(candidate.encode("utf-8"), secret.encode("utf-8"))


class CadIntelligenceAuthMiddleware:
    """Accepts an internal token, an API key, or a Fundi Studio JWT.

    Environment variables are read on each request.
    """

    async def __call__(self, request: Request) -> None:
        if request.url.path.rstrip("/") in EXEMPT_PATHS:
            self._attach(request, None, "exempt", None)
            return

        if self._internal(request) or self._api_key(request) or self._bearer(request):
            return

        raise HTTPException(
            status_code=401,
            detail="Authentication required",
            headers={"WWW-Authenticate": 'Bearer realm="fundi-pulse", ApiKey header="X-Fundi-Key"'},
        )

    @staticmethod
    def _attach(request: Request, user_id: str | None, mode: str, key_id: str | None) -> None:
        request.state.user_id = user_id
        request.state.auth_mode = mode
        request.state.api_key_id = key_id

    def _internal(self, request: Request) -> bool:
        token = request.headers.get("x-internal-token", "")
        if not _matches(token, os.getenv("INTERNAL_TOKEN", "")):
            return False
        # Only a trusted internal caller may name the end user. This gives each
        # Studio user a separate rate-limit bucket.
        user_id = request.headers.get("x-fundi-user-id", "")
        self._attach(request, user_id if _SAFE_ID.match(user_id) else None, "internal", None)
        return True

    def _api_key(self, request: Request) -> bool:
        presented = request.headers.get("x-fundi-key", "")
        keys = [k.strip() for k in os.getenv("FUNDI_PULSE_API_KEYS", "").split(",") if k.strip()]
        matched = False
        for key in keys:  # no early exit
            matched |= _matches(presented, key)
        if not matched:
            return False
        key_id = hashlib.sha256(presented.encode("utf-8")).hexdigest()[:12]
        self._attach(request, None, "api_key", key_id)
        return True

    def _bearer(self, request: Request) -> bool:
        scheme, _, token = request.headers.get("authorization", "").partition(" ")
        secret = os.getenv("SECRET_KEY", "")
        if scheme.lower() != "bearer" or not token or not secret:
            return False
        try:
            payload = jwt.decode(
                token.strip(),
                secret,
                algorithms=[os.getenv("JWT_ALGORITHM", "HS256")],
                options={"require": ["exp"]},
            )
        except jwt.PyJWTError:
            return False
        if payload.get("type") == "refresh":
            return False
        user_id = payload.get("user_id") or payload.get("sub")
        if user_id is None or str(user_id) == "":
            return False
        self._attach(request, str(user_id), "jwt", None)
        return True


require_auth = CadIntelligenceAuthMiddleware()
