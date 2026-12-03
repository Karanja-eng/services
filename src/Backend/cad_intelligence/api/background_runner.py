"""Async background pipeline runner for Fundi Pulse CAD intelligence."""

from __future__ import annotations

import asyncio
from pathlib import Path

from ..orchestrator import run_cad_pipeline
from .job_store import JobStore

PIPELINE_STEPS: tuple[tuple[float, str], ...] = (
    (0.0, "ingesting files"),
    (15.0, "classifying sheets"),
    (30.0, "detecting storeys"),
    (45.0, "classifying rooms"),
    (55.0, "detecting apertures"),
    (65.0, "classifying MEP"),
    (75.0, "generating BOQ"),
    (85.0, "building structural model"),
    (95.0, "linking cross-sheet elements"),
    (100.0, "complete"),
)

JOB_TMP_ROOT = Path("/tmp/fundi_pulse")


async def run_pipeline(job_id: str, file_paths: list[str], job_store: JobStore) -> None:
    """Run the synchronous CAD intelligence pipeline in a worker thread."""

    def _on_progress(step: str, pct: float) -> None:
        job_store.update_progress(job_id, step, pct)

    try:
        job_store.update_progress(job_id, "ingesting files", 0.0)
        result = await asyncio.to_thread(
            run_cad_pipeline,
            job_id,
            file_paths,
            _on_progress,
        )

        # Persist JSON result under /tmp/fundi_pulse/{job_id}/result.json
        job_dir = JOB_TMP_ROOT / job_id
        await asyncio.to_thread(job_dir.mkdir, parents=True, exist_ok=True)
        result_file = job_dir / "result.json"
        await asyncio.to_thread(
            result_file.write_text,
            result.model_dump_json(indent=2),
            "utf-8",
        )

        job_store.set_result(job_id, result)
    except Exception as exc:  # noqa: BLE001
        job_store.set_failed(job_id, str(exc))
