"""Lazy, thread-safe, read-only wrapper around data/rag/rag_core.py (RagIndex)."""
from __future__ import annotations

import importlib.util
import logging
import os
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

_REPO_ROOT = Path(__file__).resolve().parents[4]
_DEFAULT_DB_REL = Path("data") / "rag" / "fundi_rag.db"
MAX_K = 20
MAX_QUERY_CHARS = 1000
MAX_BUDGET_CHARS = 12000


class RagUnavailableError(RuntimeError):
    """Raised when the local RAG pack is missing, unreadable, or corrupt."""


def resolve_rag_db_path() -> Path:
    raw = os.getenv("FUNDI_RAG_DB", "").strip()
    p = Path(raw) if raw else _DEFAULT_DB_REL
    if not p.is_absolute():
        p = (_REPO_ROOT / p).resolve()
    return p


def _load_rag_core_module(rag_dir: Path):
    core_path = rag_dir / "rag_core.py"
    if not core_path.exists():
        # Fallback to canonical data/rag/rag_core.py if FUNDI_RAG_DB points to a temp fixture
        core_path = (_REPO_ROOT / "data" / "rag" / "rag_core.py").resolve()
    if not core_path.exists():
        raise RagUnavailableError(f"rag_core.py not found at {core_path}")
    spec = importlib.util.spec_from_file_location("fundi_rag_core", str(core_path))
    if spec is None or spec.loader is None:
        raise RagUnavailableError(f"Unable to load rag_core.py from {core_path}")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _has_fastembed() -> bool:
    return importlib.util.find_spec("fastembed") is not None


class RagService:
    """Thread-safe singleton service exposing read-only RAG queries."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._index: Any = None
        self._db_path: Optional[Path] = None
        self._dense_enabled: bool = False

    def reset(self) -> None:
        with self._lock:
            if self._index is not None:
                try:
                    self._index.db.close()
                except Exception:
                    pass
            self._index = None
            self._db_path = None
            self._dense_enabled = False

    def _ensure_index(self):
        target = resolve_rag_db_path()
        with self._lock:
            if self._index is not None and self._db_path == target:
                return self._index
            if self._index is not None:
                self.reset()
            if not target.exists():
                raise RagUnavailableError(f"RAG database not found at {target}")
            # Verify read-only SQLite access before initializing RagIndex
            try:
                ro_conn = sqlite3.connect(f"file:{target}?mode=ro", uri=True)
                ro_conn.execute("SELECT 1 FROM meta LIMIT 1").fetchone()
                ro_conn.close()
            except sqlite3.Error as exc:
                raise RagUnavailableError(f"RAG database unreadable: {exc}") from exc

            mod = _load_rag_core_module(target.parent)
            dense = _has_fastembed()
            self._index = mod.RagIndex(str(target), dense=dense)
            self._db_path = target
            self._dense_enabled = dense and self._index.mat is not None
            return self._index

    def status(self) -> Dict[str, Any]:
        try:
            idx = self._ensure_index()
            h = idx.health()
            mode = "hybrid" if h.get("dense") else "bm25"
            return {
                "available": True,
                "status": "ready",
                "mode": mode,
                "version": h.get("version"),
                "chunks": h.get("chunks", 0),
                "embed_model": h.get("embed_model"),
                "dense": bool(h.get("dense")),
                "dense_error": h.get("dense_error"),
            }
        except RagUnavailableError as exc:
            return {
                "available": False,
                "status": "unavailable",
                "mode": "unavailable",
                "chunks": 0,
                "detail": str(exc),
            }

    def health(self) -> Dict[str, Any]:
        idx = self._ensure_index()
        h = idx.health()
        h["mode"] = "hybrid" if h.get("dense") else "bm25"
        h["status"] = "ready"
        return h

    def facets(self) -> Dict[str, Any]:
        idx = self._ensure_index()
        return idx.facets()

    def search(
        self,
        query: str,
        k: int = 5,
        layer: Optional[str] = None,
        kind: Optional[str] = None,
        standard: Optional[str] = None,
        mode: str = "hybrid",
    ) -> List[Dict[str, Any]]:
        idx = self._ensure_index()
        q = (query or "").strip()[:MAX_QUERY_CHARS]
        k_clamped = max(1, min(int(k), MAX_K))
        eff_mode = mode if (self._dense_enabled or mode == "bm25") else "bm25"
        t0 = time.perf_counter()
        results = idx.search(
            q,
            k=k_clamped,
            layer=layer,
            kind=kind,
            standard=standard,
            mode=eff_mode,
        )
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        logger.info(
            "rag.search q_len=%d k=%d mode=%s hits=%d ids=%s latency_ms=%.2f",
            len(q),
            k_clamped,
            eff_mode,
            len(results),
            [r.get("chunk_id") for r in results],
            latency_ms,
        )
        return results

    def context(
        self,
        query: str,
        k: int = 4,
        budget: int = 6000,
        expand: bool = True,
        layer: Optional[str] = None,
        kind: Optional[str] = None,
        standard: Optional[str] = None,
        mode: str = "hybrid",
    ) -> Dict[str, Any]:
        idx = self._ensure_index()
        q = (query or "").strip()[:MAX_QUERY_CHARS]
        k_clamped = max(1, min(int(k), MAX_K))
        budget_clamped = max(100, min(int(budget), MAX_BUDGET_CHARS))
        eff_mode = mode if (self._dense_enabled or mode == "bm25") else "bm25"
        t0 = time.perf_counter()
        res = idx.context(
            q,
            k=k_clamped,
            budget=budget_clamped,
            expand=expand,
            layer=layer,
            kind=kind,
            standard=standard,
            mode=eff_mode,
        )
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        logger.info(
            "rag.context q_len=%d k=%d budget=%d mode=%s used=%s latency_ms=%.2f",
            len(q),
            k_clamped,
            budget_clamped,
            eff_mode,
            res.get("chunk_ids_used", []),
            latency_ms,
        )
        res["mode"] = eff_mode
        res["latency_ms"] = latency_ms
        return res

    def get_chunk(self, chunk_id: str) -> Optional[Dict[str, Any]]:
        idx = self._ensure_index()
        t0 = time.perf_counter()
        chunk = idx.get(chunk_id)
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        logger.info("rag.chunk id=%s found=%s latency_ms=%.2f", chunk_id, chunk is not None, latency_ms)
        return chunk

    def used_by(self, chunk_id: str, layer: str = "WORKED", limit: int = 5) -> List[str]:
        idx = self._ensure_index()
        t0 = time.perf_counter()
        ids = idx.used_by(chunk_id, layer=layer, limit=max(1, min(int(limit), MAX_K)))
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        logger.info("rag.used_by id=%s count=%d latency_ms=%.2f", chunk_id, len(ids), latency_ms)
        return ids


_rag_service = RagService()


def get_rag_service() -> RagService:
    return _rag_service
