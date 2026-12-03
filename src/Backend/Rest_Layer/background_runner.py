"""Background execution of the Fundi Pulse pipeline.

Each pipeline stage runs in a worker thread (``asyncio.to_thread``) so the
event loop stays free; progress is published to the JobStore between stages.

Orchestrator adapter contract (the ONLY coupling to pipeline internals):

    orch = Orchestrator(config)
    orch.run_stage(step: str, file_paths: list[str], ctx: dict) -> None
        # executes one stage, storing its output in ``ctx``
    orch.run(file_paths: list[str], ctx: dict) -> FundiPulseResult
        # assembles the final result from ``ctx`` (used by "serializing")

If your orchestrator exposes different names, change ``_build_orchestrator``
/ ``_run_stage`` below and nothing else.
"""

from __future__ import annotations

import asyncio
import logging
import traceback
from typing import Any

from cad_intelligence.api.job_store import JobStore, ensure_work_root, job_dir
from cad_intelligence.pipeline.orchestrator import (
    FundiPulseResult,
    Orchestrator,
    PipelineConfig,
)

logger = logging.getLogger(__name__)

STEPS: tuple[tuple[str, int], ...] = (
    ("ingesting", 5),
    ("classifying", 20),
    ("storeys", 30),
    ("rooms", 45),
    ("apertures", 55),
    ("mep", 65),
    ("boq", 75),
    ("structural", 85),
    ("linking", 95),
    ("serializing", 100),
)


def _build_orchestrator(config: PipelineConfig) -> Any:
    return Orchestrator(config)


def _run_stage(orch: Any, step: str, file_paths: list[str], ctx: dict[str, Any]) -> None:
    orch.run_stage(step, file_paths, ctx)


def _write_result(job_id: str, result: FundiPulseResult) -> None:
    ensure_work_root()
    out_dir = job_dir(job_id)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "result.json").write_text(result.model_dump_json(), encoding="utf-8")


async def run_pipeline(
    job_id: str,
    file_paths: list[str],
    store: JobStore,
    config: PipelineConfig,
) -> None:
    try:
        orch = _build_orchestrator(config)
        ctx: dict[str, Any] = {}
        result: FundiPulseResult | None = None

        for step, pct in STEPS:
            store.progress(job_id, step, pct)
            if step == "serializing":
                result = await asyncio.to_thread(orch.run, file_paths, ctx)
                await asyncio.to_thread(_write_result, job_id, result)
            else:
                await asyncio.to_thread(_run_stage, orch, step, file_paths, ctx)

        assert result is not None
        store.complete(job_id, result)
    except Exception:
        tb = traceback.format_exc()
        logger.error("Pipeline failed for job %s\n%s", job_id, tb)
        try:
            store.fail(job_id, tb)
        except KeyError:
            # Job was deleted while running; nothing left to update.
            logger.info("Job %s was deleted before failure could be recorded", job_id)
