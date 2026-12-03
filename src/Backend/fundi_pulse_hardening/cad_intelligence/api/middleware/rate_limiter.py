"""In-memory sliding-window rate limiter (per process)."""

from __future__ import annotations

import math
import re
import threading
from collections import deque
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request

from .auth import require_auth

# endpoint_key -> (max_calls, window_seconds)
LIMITS: dict[str, tuple[int, int]] = {
    "upload": (10, 3600),
    "result": (60, 60),
    "boq_export": (20, 3600),
    "default": (120, 60),
}

_RULES: tuple[tuple[str, re.Pattern[str], str], ...] = (
    ("POST", re.compile(r"/upload/?$"), "upload"),
    ("GET", re.compile(r"/result(/[^/]+)?/?$"), "result"),
    ("GET", re.compile(r"/boq/[^/]+/export(/[^/]+)?/?$"), "boq_export"),
)

_SWEEP_EVERY = timedelta(minutes=5)


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class RateLimiter:
    def __init__(self, clock: Callable[[], datetime] = _utcnow) -> None:
        self.clock = clock
        self.store: dict[tuple[str, str], deque[datetime]] = {}
        self._windows: dict[tuple[str, str], int] = {}
        self._lock = threading.Lock()
        self._last_sweep = clock()

    def check(self, identity: str, endpoint: str, max_calls: int, window_seconds: int) -> int | None:
        """Record a call. Return None if allowed, else seconds until a slot frees."""
        key = (identity, endpoint)
        window = timedelta(seconds=window_seconds)
        with self._lock:
            now = self.clock()
            self._sweep(now)
            calls = self.store.setdefault(key, deque())
            self._windows[key] = window_seconds
            while calls and calls[0] <= now - window:
                calls.popleft()
            if len(calls) >= max_calls:
                # Rejected calls are not recorded, so retrying does not extend the block.
                oldest = calls[0] if calls else now
                return max(1, math.ceil((oldest + window - now).total_seconds()))
            calls.append(now)
            return None

    def _sweep(self, now: datetime) -> None:
        """Drop idle keys so memory stays bounded. Caller holds the lock."""
        if now - self._last_sweep < _SWEEP_EVERY:
            return
        self._last_sweep = now
        for key, calls in list(self.store.items()):
            if not calls or calls[-1] <= now - timedelta(seconds=self._windows[key]):
                del self.store[key]
                del self._windows[key]

    def reset(self) -> None:
        with self._lock:
            self.store.clear()
            self._windows.clear()


limiter = RateLimiter()


def identity_for(request: Request) -> str:
    state = request.state
    user_id = getattr(state, "user_id", None)
    key_id = getattr(state, "api_key_id", None)
    if user_id:
        return f"user:{user_id}"
    if key_id:
        return f"key:{key_id}"
    if getattr(state, "auth_mode", None) == "internal":
        return "internal"
    return f"ip:{request.client.host if request.client else 'unknown'}"


def classify(method: str, path: str) -> str:
    for rule_method, pattern, endpoint_key in _RULES:
        if method == rule_method and pattern.search(path):
            return endpoint_key
    return "default"


def _apply(request: Request, endpoint_key: str, max_calls: int, window_seconds: int) -> None:
    retry_after = limiter.check(identity_for(request), endpoint_key, max_calls, window_seconds)
    if retry_after is not None:
        raise HTTPException(
            status_code=429,
            detail="Rate limit exceeded",
            headers={"Retry-After": str(retry_after)},
        )


def rate_limit(endpoint_key: str, max_calls: int, window_seconds: int):
    """Build a dependency: dependencies=[Depends(rate_limit("upload", 10, 3600))]."""

    async def dependency(request: Request, _: None = Depends(require_auth)) -> None:
        _apply(request, endpoint_key, max_calls, window_seconds)

    return dependency


async def enforce_rate_limit(request: Request, _: None = Depends(require_auth)) -> None:
    """Router-wide dependency that picks the limit from method and path."""
    endpoint_key = classify(request.method, request.url.path)
    _apply(request, endpoint_key, *LIMITS[endpoint_key])
