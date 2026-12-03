"""FastAPI router for the Fundi Pulse cad_intelligence engine."""

from __future__ import annotations

import shutil
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, BackgroundTasks, File, HTTPException, Request, UploadFile, status
from pydantic import BaseModel, Field

from ..boq.boq_generator import BOQ, BOQItem
from ..classifiers.sheet_classifier import SheetClassification
from ..contracts.drawing_contract import FundiPulseResult, StructuralModel
from ..ingestion.dwg_adapter import is_libredwg_available
from ..spatial.room_classifier import Room
from .background_runner import JOB_TMP_ROOT, run_pipeline
from .job_store import JobState, JobStore

ALLOWED_EXTENSIONS = {".dxf", ".dwg"}
MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024  # 50 MB per file
MAX_JOB_SIZE_BYTES = 200 * 1024 * 1024  # 200 MB per job

router = APIRouter()


def _get_job_store(request: Request) -> JobStore:
    store = getattr(request.app.state, "cad_job_store", None)
    if store is None:
        store = JobStore()
        request.app.state.cad_job_store = store
    return store


def _require_job(job_store: JobStore, job_id: str) -> JobState:
    state = job_store.get_state(job_id)
    if state is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Job '{job_id}' not found",
        )
    return state


def _require_complete_result(job_store: JobStore, job_id: str) -> FundiPulseResult:
    state = _require_job(job_store, job_id)
    if state.status in ("queued", "processing"):
        raise HTTPException(
            status_code=status.HTTP_425_TOO_EARLY,
            detail=f"Job '{job_id}' is still {state.status} ({state.current_step})",
        )
    if state.status == "failed" or state.result is None:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=state.error or "Job failed without a result",
        )
    return state.result


@router.post("/upload")
async def upload_drawings(
    request: Request,
    background_tasks: BackgroundTasks,
    files: list[UploadFile] = File(...),
) -> dict[str, Any]:
    """Upload one or more .dxf/.dwg files and queue the CAD intelligence pipeline."""
    if not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="At least one file must be provided",
        )

    job_id = str(uuid.uuid4())
    job_dir = JOB_TMP_ROOT / job_id
    saved_paths: list[str] = []
    total_bytes = 0

    try:
        for upload in files:
            raw_name = Path(upload.filename or "drawing.dxf").name
            ext = Path(raw_name).suffix.lower()
            if ext not in ALLOWED_EXTENSIONS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Unsupported file extension '{ext}'. Only .dxf and .dwg are accepted.",
                )
            if ext == ".dwg" and not is_libredwg_available():
                raise HTTPException(
                    status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                    detail="DWG support requires LibreDWG installation",
                )

            data = await upload.read()
            file_size = len(data)
            if file_size > MAX_FILE_SIZE_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail=f"File '{raw_name}' exceeds 50MB per-file limit",
                )
            total_bytes += file_size
            if total_bytes > MAX_JOB_SIZE_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail="Total job upload size exceeds 200MB limit",
                )

            job_dir.mkdir(parents=True, exist_ok=True)
            dest = job_dir / raw_name
            dest.write_bytes(data)
            saved_paths.append(str(dest))
    except HTTPException:
        shutil.rmtree(job_dir, ignore_errors=True)
        raise

    job_store = _get_job_store(request)
    job_store.create_job(job_id)
    background_tasks.add_task(run_pipeline, job_id, saved_paths, job_store)

    return {
        "job_id": job_id,
        "status": "queued",
        "file_count": len(saved_paths),
    }


@router.get("/status/{job_id}")
async def get_status(job_id: str, request: Request) -> dict[str, Any]:
    """Return current job status and progress."""
    job_store = _get_job_store(request)
    state = _require_job(job_store, job_id)
    return {
        "job_id": state.id,
        "status": state.status,
        "progress_pct": state.progress_pct,
        "current_step": state.current_step,
        "error": state.error,
    }


@router.get("/result/{job_id}", response_model=FundiPulseResult)
async def get_result(job_id: str, request: Request) -> FundiPulseResult:
    """Return full FundiPulseResult JSON once complete."""
    return _require_complete_result(_get_job_store(request), job_id)


@router.get("/sheets/{job_id}", response_model=list[SheetClassification])
async def get_sheets(job_id: str, request: Request) -> list[SheetClassification]:
    """Return quick sheet classification overview."""
    result = _require_complete_result(_get_job_store(request), job_id)
    return result.sheets


@router.get("/rooms/{job_id}", response_model=list[Room])
async def get_rooms(job_id: str, request: Request) -> list[Room]:
    """Return classified rooms with area_m2, room_type, and storey_id."""
    result = _require_complete_result(_get_job_store(request), job_id)
    return result.rooms


@router.get("/boq/{job_id}", response_model=BOQ)
async def get_boq(job_id: str, request: Request) -> BOQ:
    """Return generated BOQ with items, quantities, and KES amounts."""
    result = _require_complete_result(_get_job_store(request), job_id)
    return result.boq or BOQ(project_id=job_id, items=[], total_cost_estimate=None)


@router.get("/structural/{job_id}", response_model=StructuralModel)
async def get_structural(job_id: str, request: Request) -> StructuralModel:
    """Return structural model summary (members count, max moment, warnings)."""
    result = _require_complete_result(_get_job_store(request), job_id)
    return result.structural_model


@router.delete("/job/{job_id}")
async def delete_job(job_id: str, request: Request) -> dict[str, Any]:
    """Clean up /tmp/fundi_pulse/{job_id}/ and in-memory job state."""
    job_store = _get_job_store(request)
    _require_job(job_store, job_id)
    shutil.rmtree(JOB_TMP_ROOT / job_id, ignore_errors=True)
    job_store.delete_job(job_id)
    return {"job_id": job_id, "deleted": True}


class AutoTakeoffResult(BaseModel):
    job_id: str
    source_boq_items: int
    calculator_boq_items: int
    merged_boq: list[BOQItem] = Field(default_factory=list)
    duplicates_merged: int = 0
    calculators_called: list[str] = Field(default_factory=list)
    failed_calculators: list[str] = Field(default_factory=list)


_CALCULATOR_URLS: dict[str, str] = {
    "superstructure": "/api/takeoff/superstructure",
    "internal_finishes": "/api/takeoff/internal-finishes",
    "doors_windows": "/api/takeoff/doors-windows",
    "rc_superstructure": "/api/takeoff/rc-superstructure",
}


@router.post("/auto-takeoff/{job_id}", response_model=AutoTakeoffResult)
async def run_auto_takeoff(job_id: str, request: Request) -> AutoTakeoffResult:
    """Bridge FundiPulseResult into QS takeoff calculators and consolidate BOQ."""
    import httpx
    from qs.auto_takeoff_bridge import AutoTakeoffBridge

    result = _require_complete_result(_get_job_store(request), job_id)
    bridge = AutoTakeoffBridge()
    bridge_res = bridge.run_all_bridges(result)

    source_items = list(result.boq.items) if result.boq else []
    calc_items: list[BOQItem] = []
    calculators_called: list[str] = []
    failed_calculators: list[str] = []

    transport = httpx.ASGITransport(app=request.app)
    async with httpx.AsyncClient(transport=transport, base_url="http://internal") as client:
        for entry in bridge_res.entries:
            url = _CALCULATOR_URLS.get(entry.calculator)
            if not url:
                continue
            try:
                resp = await client.post(url, json=entry.payload, timeout=10.0)
                if 200 <= resp.status_code < 300:
                    calculators_called.append(entry.calculator)
                    data = resp.json()
                    for raw_item in data.get("items", []):
                        calc_items.append(BOQItem(**raw_item))
                else:
                    failed_calculators.append(entry.calculator)
            except Exception:
                failed_calculators.append(entry.calculator)

    merged: dict[str, BOQItem] = {}
    duplicates_merged = 0
    for it in source_items + calc_items:
        if it.nrm2_code in merged:
            duplicates_merged += 1
            prev = merged[it.nrm2_code]
            new_qty = round(prev.quantity + it.quantity, 4)
            new_amt = (
                round((prev.amount_kes or 0.0) + (it.amount_kes or 0.0), 2)
                if (prev.amount_kes is not None or it.amount_kes is not None)
                else None
            )
            merged[it.nrm2_code] = BOQItem(
                nrm2_code=prev.nrm2_code,
                description=prev.description,
                unit=prev.unit,
                quantity=new_qty,
                rate_kes=prev.rate_kes,
                amount_kes=new_amt,
                source=prev.source,
                confidence=min(prev.confidence, it.confidence),
            )
        else:
            merged[it.nrm2_code] = it

    return AutoTakeoffResult(
        job_id=job_id,
        source_boq_items=len(source_items),
        calculator_boq_items=len(calc_items),
        merged_boq=list(merged.values()),
        duplicates_merged=duplicates_merged,
        calculators_called=calculators_called,
        failed_calculators=failed_calculators,
    )
