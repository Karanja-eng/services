"""Programmatic QS endpoint health and Android compatibility checker."""

from __future__ import annotations

import re
import time
from typing import Any

import httpx
from pydantic import BaseModel, Field

_SNAKE_RE = re.compile(r"^[a-z0-9]+(_[a-z0-9]+)+$")


class EndpointResult(BaseModel):
    endpoint: str
    method: str = "POST"
    status: int
    response_time_ms: float
    error: str | None = None
    android_issue: str | None = None
    payload_echoed: bool = False


class HealthReport(BaseModel):
    total: int
    passing: int
    failing: int
    results: list[EndpointResult] = Field(default_factory=list)
    android_compatibility_issues: list[str] = Field(default_factory=list)


DEFAULT_ENDPOINTS: list[tuple[str, dict[str, Any]]] = [
    ("/api/takeoff/manholes", {"depth": 1.5, "diameter": 1.2, "count": 2}),
    ("/api/takeoff/external-works", {"area": 100.0, "perimeter": 40.0}),
    ("/api/takeoff/roof", {"span": 8.0, "length": 12.0, "pitch_deg": 22.5}),
    ("/api/takeoff/septic", {"population": 20, "soil_type": "loam"}),
    ("/api/takeoff/pool", {"length": 10.0, "width": 5.0, "depth": 1.5}),
    ("/api/takeoff/basement", {"length": 12.0, "width": 8.0, "depth": 3.0}),
    ("/api/takeoff/doors-windows", {"doors": [{"type": "D1", "count": 4}], "windows": [{"type": "W1", "count": 6}]}),
    ("/api/takeoff/underground-tank", {"capacity_m3": 20.0}),
    ("/api/takeoff/stairs", {"height": 3.0, "width": 1.2, "tread": 0.28, "riser": 0.175}),
    ("/api/takeoff/internal-finishes", {"rooms": [{"name": "Room 1", "floor_area": 20.0, "wall_area": 45.0}]}),
    ("/api/takeoff/superstructure", {"ground_area": 120.0, "upper_area": 100.0, "roof_area": 138.0}),
    ("/api/takeoff/rc-superstructure", {"beams_m3": 4.5, "columns_m3": 2.5, "slabs_m3": 18.0}),
    ("/api/takeoff/rc-substructure", {"footing_m3": 6.0, "ground_beam_m3": 3.0}),
    ("/api/cad-intelligence/upload", {"_dxf_probe": True}),
]


def check_android_compatibility(
    body: Any,
    headers: httpx.Headers | dict[str, str],
) -> list[str]:
    """Validate response JSON and headers against Android REST conventions."""
    issues: list[str] = []
    header_keys = {k.lower(): v for k, v in headers.items()}
    if "access-control-allow-origin" not in header_keys:
        issues.append("Missing CORS header: Access-Control-Allow-Origin")

    if isinstance(body, dict):
        for key, val in body.items():
            if _SNAKE_RE.match(str(key)):
                issues.append(f"Root snake_case key '{key}' should be camelCase")
            if isinstance(val, str):
                try:
                    float(val)
                    if str(key).lower().endswith(("amount", "cost", "rate", "quantity", "area", "volume", "length")):
                        issues.append(f"Numeric field '{key}' returned as string")
                except ValueError:
                    pass
            if val is None and str(key).lower().endswith(("items", "results", "list", "rooms", "sheets", "warnings", "errors")):
                issues.append(f"List field '{key}' returned as null instead of []")
    return issues


class QSHealthChecker:
    """Programmatically checks all QS takeoff endpoints and Android compatibility."""

    def __init__(self, base_url: str = "http://127.0.0.1:8001", client: httpx.Client | None = None) -> None:
        self.base_url = base_url.rstrip("/")
        self._client = client

    def _probe(self, client: httpx.Client, endpoint: str, payload: dict[str, Any]) -> EndpointResult:
        t0 = time.perf_counter()
        try:
            if payload.get("_dxf_probe"):
                resp = client.post(
                    f"{self.base_url}{endpoint}",
                    files=[("files", ("probe.dxf", b"0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n", "application/dxf"))],
                    timeout=10.0,
                )
            else:
                resp = client.post(f"{self.base_url}{endpoint}", json=payload, timeout=10.0)
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            body: Any = None
            try:
                body = resp.json()
            except Exception:
                body = None

            issues = check_android_compatibility(body, resp.headers) if body is not None else []
            android_issue = "; ".join(issues) if issues else None
            ok = 200 <= resp.status_code < 300
            return EndpointResult(
                endpoint=endpoint,
                method="POST",
                status=resp.status_code,
                response_time_ms=elapsed_ms,
                error=None if ok else f"HTTP {resp.status_code}",
                android_issue=android_issue,
                payload_echoed=isinstance(body, dict) and len(body) > 0,
            )
        except Exception as exc:  # noqa: BLE001
            elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            return EndpointResult(
                endpoint=endpoint,
                method="POST",
                status=0,
                response_time_ms=elapsed_ms,
                error=str(exc),
                android_issue=None,
                payload_echoed=False,
            )

    def run_all(self) -> HealthReport:
        results: list[EndpointResult] = []
        compat_issues: list[str] = []

        if self._client is not None:
            for ep, payload in DEFAULT_ENDPOINTS:
                res = self._probe(self._client, ep, payload)
                results.append(res)
                if res.android_issue:
                    compat_issues.append(f"{ep}: {res.android_issue}")
        else:
            with httpx.Client() as client:
                for ep, payload in DEFAULT_ENDPOINTS:
                    res = self._probe(client, ep, payload)
                    results.append(res)
                    if res.android_issue:
                        compat_issues.append(f"{ep}: {res.android_issue}")

        passing = sum(1 for r in results if 200 <= r.status < 300)
        failing = len(results) - passing
        return HealthReport(
            total=len(results),
            passing=passing,
            failing=failing,
            results=results,
            android_compatibility_issues=compat_issues,
        )
