"""Thread-safe in-memory job store (no DB tables)."""

from __future__ import annotations

import shutil
import threading
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, timezone
from enum import Enum
from pathlib import Path
from typing import TYPE_CHECKING

if TYPE_CHECKING:  # avoid importing the whole pipeline at module import time
    from cad_intelligence.pipeline.orchestrator import FundiPulseResult

WORK_ROOT = Path("/tmp/fundi_pulse")


def _utcnow() -> datetime:
    """Naive UTC timestamp (same semantics as the deprecated utcnow())."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def job_dir(job_id: str) -> Path:
    """Working directory for a job. Reads WORK_ROOT at call time (patchable)."""
    return WORK_ROOT / job_id


def ensure_work_root() -> Path:
    WORK_ROOT.mkdir(parents=True, exist_ok=True)
    return WORK_ROOT


def remove_job_dir(job_id: str) -> None:
    shutil.rmtree(job_dir(job_id), ignore_errors=True)


class JobStatus(str, Enum):
    QUEUED = "queued"
    PROCESSING = "processing"
    COMPLETE = "complete"
    FAILED = "failed"


@dataclass
class JobState:
    job_id: str
    status: JobStatus
    progress_pct: float = 0.0
    current_step: str = ""
    result: FundiPulseResult | None = None
    error: str | None = None
    created_at: datetime = field(default_factory=_utcnow)
    completed_at: datetime | None = None
    file_paths: list[str] = field(default_factory=list)


class JobStore:
    """All mutation happens under ``_lock``; readers receive snapshots."""

    def __init__(self) -> None:
        self._store: dict[str, JobState] = {}
        self._lock = threading.Lock()

    # -- internals ---------------------------------------------------------
    def _require(self, job_id: str) -> JobState:
        try:
            return self._store[job_id]
        except KeyError:
            raise KeyError(job_id) from None

    # -- API ---------------------------------------------------------------
    def create(self, job_id: str, file_paths: list[str]) -> JobState:
        state = JobState(
            job_id=job_id,
            status=JobStatus.QUEUED,
            file_paths=list(file_paths),
        )
        with self._lock:
            if job_id in self._store:
                raise ValueError(f"Job '{job_id}' already exists")
            self._store[job_id] = state
            return replace(state)

    def progress(self, job_id: str, step: str, pct: float) -> None:
        with self._lock:
            state = self._require(job_id)
            if state.status in (JobStatus.COMPLETE, JobStatus.FAILED):
                return
            state.status = JobStatus.PROCESSING
            state.current_step = step
            state.progress_pct = max(0.0, min(100.0, float(pct)))

    def complete(self, job_id: str, result: FundiPulseResult) -> None:
        with self._lock:
            state = self._require(job_id)
            state.result = result
            state.status = JobStatus.COMPLETE
            state.progress_pct = 100.0
            state.current_step = "complete"
            state.error = None
            state.completed_at = _utcnow()

    def fail(self, job_id: str, error: str) -> None:
        with self._lock:
            state = self._require(job_id)
            state.status = JobStatus.FAILED
            state.error = error
            state.completed_at = _utcnow()

    def get(self, job_id: str) -> JobState:
        """Snapshot of the job. Raises KeyError if the job is unknown."""
        with self._lock:
            return replace(self._require(job_id))

    def delete(self, job_id: str) -> bool:
        with self._lock:
            return self._store.pop(job_id, None) is not None

    def list_all(self) -> list[JobState]:
        with self._lock:
            states = [replace(s) for s in self._store.values()]
        return sorted(states, key=lambda s: s.created_at)

    def purge_older_than(self, hours: int) -> list[str]:
        """Drop jobs created more than ``hours`` ago. Returns purged job ids
        so callers can also remove their working directories."""
        cutoff = _utcnow() - timedelta(hours=hours)
        with self._lock:
            stale = [jid for jid, s in self._store.items() if s.created_at < cutoff]
            for jid in stale:
                del self._store[jid]
        return stale


# Process-wide singleton used by the router's dependency.
job_store = JobStore()
