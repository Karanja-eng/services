"""Thread-safe in-memory job state manager for Fundi Pulse CAD intelligence."""

from __future__ import annotations

import threading
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Literal

from ..contracts.drawing_contract import FundiPulseResult

JobStatus = Literal["queued", "processing", "complete", "failed"]


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class JobState:
    """Mutable state of a single CAD intelligence job."""

    id: str
    status: JobStatus = "queued"
    progress_pct: float = 0.0
    current_step: str = "queued"
    result: FundiPulseResult | None = None
    error: str | None = None
    created_at: datetime = field(default_factory=_utcnow)
    completed_at: datetime | None = None


class JobStore:
    """Thread-safe in-memory store for CAD intelligence jobs."""

    def __init__(self) -> None:
        self._jobs: dict[str, JobState] = {}
        self._lock = threading.Lock()

    def create_job(self, job_id: str) -> JobState:
        with self._lock:
            state = JobState(id=job_id)
            self._jobs[job_id] = state
            return state

    def update_progress(self, job_id: str, step: str, pct: float) -> None:
        with self._lock:
            state = self._jobs.get(job_id)
            if state is None:
                return
            if state.status == "queued":
                state.status = "processing"
            state.current_step = step
            state.progress_pct = float(max(0.0, min(100.0, pct)))

    def set_result(self, job_id: str, result: FundiPulseResult) -> None:
        with self._lock:
            state = self._jobs.get(job_id)
            if state is None:
                return
            state.result = result
            state.status = "complete"
            state.progress_pct = 100.0
            state.current_step = "complete"
            state.error = None
            state.completed_at = _utcnow()

    def set_failed(self, job_id: str, error: str) -> None:
        with self._lock:
            state = self._jobs.get(job_id)
            if state is None:
                return
            state.status = "failed"
            state.error = error
            state.completed_at = _utcnow()

    def get_state(self, job_id: str) -> JobState | None:
        with self._lock:
            return self._jobs.get(job_id)

    def delete_job(self, job_id: str) -> bool:
        with self._lock:
            return self._jobs.pop(job_id, None) is not None
