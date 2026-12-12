"""GET /api/bim/view-svg?view_id=X&storey_id=Y

Server-side DXF -> SVG for the mobile BIM view. Gzip-compressed, cached 5 min
(Redis when REDIS_URL is set and reachable, otherwise a file cache).
"""
from __future__ import annotations

import gzip
import hashlib
import os
import re
import tempfile
import time
from pathlib import Path
from typing import Callable, Optional

from fastapi import APIRouter, HTTPException, Query, Request, Response

from bim.svg_renderer import dxf_to_svg, load_dxf

router = APIRouter(prefix="/api/bim", tags=["bim-mobile"])

TTL_SECONDS = 300
_ID = re.compile(r"^[A-Za-z0-9_\-\.]{1,128}$")
DXF_DIR = Path(os.getenv("BIM_VIEW_DXF_DIR", "./data/bim_views"))
CACHE_DIR = Path(os.getenv("BIM_SVG_CACHE_DIR", Path(tempfile.gettempdir()) / "fundi_view_svg"))


class SvgCache:
    """Redis if available, else file cache. Values are gzip bytes."""

    def __init__(self) -> None:
        self._redis = None
        url = os.getenv("REDIS_URL")
        if url:
            try:
                import redis  # type: ignore
                self._redis = redis.Redis.from_url(url)
                self._redis.ping()
            except Exception:
                self._redis = None
        CACHE_DIR.mkdir(parents=True, exist_ok=True)

    def get(self, key: str) -> Optional[bytes]:
        if self._redis:
            try:
                return self._redis.get(key)
            except Exception:
                pass
        p = CACHE_DIR / key
        try:
            if time.time() - p.stat().st_mtime < TTL_SECONDS:
                return p.read_bytes()
            p.unlink(missing_ok=True)
        except FileNotFoundError:
            pass
        return None

    def set(self, key: str, value: bytes) -> None:
        if self._redis:
            try:
                self._redis.setex(key, TTL_SECONDS, value)
                return
            except Exception:
                pass
        tmp = CACHE_DIR / f"{key}.{os.getpid()}.tmp"
        tmp.write_bytes(value)
        tmp.replace(CACHE_DIR / key)


cache = SvgCache()


def resolve_dxf_path(view_id: str, storey_id: Optional[str]) -> Path:
    """Default resolver: {view_id}__{storey_id}.dxf, falling back to {view_id}.dxf.
    Replace via `dxf_resolver` to point at the BIM store."""
    if storey_id and (DXF_DIR / f"{view_id}__{storey_id}.dxf").exists():
        return DXF_DIR / f"{view_id}__{storey_id}.dxf"
    p = DXF_DIR / f"{view_id}.dxf"
    if not p.exists():
        raise HTTPException(404, "View not found")
    return p


dxf_resolver: Callable[[str, Optional[str]], Path] = resolve_dxf_path


@router.get("/view-svg")
def view_svg(
    request: Request,
    view_id: str = Query(...),
    storey_id: Optional[str] = Query(None),
):
    if not _ID.match(view_id) or (storey_id and not _ID.match(storey_id)):
        raise HTTPException(400, "Invalid id")

    path = dxf_resolver(view_id, storey_id)
    # Key includes source mtime so a re-parsed drawing never serves stale SVG.
    stamp = f"{view_id}|{storey_id}|{path.stat().st_mtime_ns}"
    key = hashlib.sha1(stamp.encode()).hexdigest() + ".svgz"

    gz = cache.get(key)
    hit = gz is not None
    if gz is None:
        svg = dxf_to_svg(load_dxf(str(path), storey_id))
        gz = gzip.compress(svg.encode("utf-8"), compresslevel=6)
        cache.set(key, gz)

    headers = {
        "Content-Type": "image/svg+xml; charset=utf-8",
        "Cache-Control": f"private, max-age={TTL_SECONDS}",
        "ETag": f'"{key}"',
        "X-Cache": "HIT" if hit else "MISS",
        "Vary": "Accept-Encoding",
    }
    if request.headers.get("if-none-match") == headers["ETag"]:
        return Response(status_code=304, headers=headers)
    if "gzip" in request.headers.get("accept-encoding", ""):
        headers["Content-Encoding"] = "gzip"
        return Response(gz, headers=headers)
    return Response(gzip.decompress(gz), headers=headers)
