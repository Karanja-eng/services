"""Fundi Pulse REST router: /api/cad-intelligence/*"""

import csv
import hmac
import io
import os
import re
import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from enum import Enum
from pathlib import Path
from typing import Annotated, Any

from fastapi import (
    APIRouter,
    BackgroundTasks,
    Depends,
    FastAPI,
    File,
    Header,
    HTTPException,
    UploadFile,
)
from fastapi.responses import StreamingResponse

from cad_intelligence.api.background_runner import run_pipeline
from cad_intelligence.api.job_store import (
    JobState,
    JobStatus,
    JobStore,
    ensure_work_root,
    job_dir,
    job_store as _job_store_singleton,
    remove_job_dir,
)
from cad_intelligence.api.schemas import (
    BOQResponse,
    DeleteResponse,
    ErrorResponse,
    MEPResponse,
    MEPSummary,
    RoomsResponse,
    RoomSummary,
    SheetsResponse,
    SheetSummary,
    StatusResponse,
    StructuralResponse,
    UploadResponse,
)
from cad_intelligence.contracts.drawing_contract import Aperture
from cad_intelligence.pipeline.element_linker import CrossSheetLink
from cad_intelligence.pipeline.orchestrator import FundiPulseResult, PipelineConfig

# --------------------------------------------------------------------------
# Limits (module-level so tests can lower them)
# --------------------------------------------------------------------------
ALLOWED_EXTENSIONS = {".dxf", ".dwg"}
MAX_FILE_BYTES = 50 * 1024 * 1024
MAX_FILES_PER_JOB = 5
MAX_JOB_BYTES = 200 * 1024 * 1024
CHUNK_BYTES = 1024 * 1024
PURGE_AFTER_HOURS = 24

CSV_COLUMNS = ["nrm2_code", "description", "unit", "quantity", "rate_kes", "amount_kes"]

router = APIRouter(prefix="/api/cad-intelligence", tags=["Fundi Pulse"])

_NOT_FOUND = {404: {"model": ErrorResponse, "description": "Unknown job_id"}}
_NOT_READY = {
    425: {"model": ErrorResponse, "description": "Job not complete yet"},
    500: {"model": ErrorResponse, "description": "Pipeline error"},
}


# --------------------------------------------------------------------------
# Lifespan (wire with FastAPI(lifespan=api_lifespan))
# --------------------------------------------------------------------------
async def _startup() -> None:
    ensure_work_root()


async def _shutdown() -> None:
    for job_id in _job_store_singleton.purge_older_than(PURGE_AFTER_HOURS):
        remove_job_dir(job_id)


@asynccontextmanager
async def api_lifespan(_app: FastAPI) -> AsyncIterator[None]:
    await _startup()
    try:
        yield
    finally:
        await _shutdown()


# --------------------------------------------------------------------------
# Dependencies
# --------------------------------------------------------------------------
def get_job_store() -> JobStore:
    return _job_store_singleton


def get_pipeline_config() -> PipelineConfig:
    return PipelineConfig()


def require_admin(x_admin_token: Annotated[str | None, Header()] = None) -> None:
    """Open in dev; enforced when FUNDI_PULSE_ADMIN_TOKEN is set."""
    expected = os.getenv("FUNDI_PULSE_ADMIN_TOKEN")
    if expected and not hmac.compare_digest(x_admin_token or "", expected):
        raise _err(403, "FORBIDDEN", "Admin token required.")


StoreDep = Annotated[JobStore, Depends(get_job_store)]
ConfigDep = Annotated[PipelineConfig, Depends(get_pipeline_config)]


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------
_MISSING = object()


def _err(
    status: int,
    code: str,
    message: str,
    detail: str | dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> HTTPException:
    body = ErrorResponse(code=code, message=message, detail=detail).model_dump()
    return HTTPException(status_code=status, detail=body, headers=headers)


def _val(x: Any) -> Any:
    return x.value if isinstance(x, Enum) else x


def _g(obj: Any, *names: str, default: Any = None) -> Any:
    """First non-None attribute / key among ``names`` (works for models & dicts)."""
    for name in names:
        v = obj.get(name, _MISSING) if isinstance(obj, dict) else getattr(obj, name, _MISSING)
        if v is not _MISSING and v is not None:
            return v
    return default


def _short_error(error: str | None) -> str | None:
    if not error:
        return None
    lines = [ln for ln in error.strip().splitlines() if ln.strip()]
    return lines[-1] if lines else error


def _get_job(store: JobStore, job_id: str) -> JobState:
    try:
        return store.get(job_id)
    except KeyError:
        raise _err(404, "JOB_NOT_FOUND", f"Unknown job_id '{job_id}'.") from None


def _ready_result(store: JobStore, job_id: str) -> FundiPulseResult:
    job = _get_job(store, job_id)
    if job.status is JobStatus.FAILED:
        raise _err(500, "PIPELINE_ERROR", "Pipeline failed.", _short_error(job.error))
    if job.status is not JobStatus.COMPLETE or job.result is None:
        raise _err(
            425,
            "JOB_NOT_READY",
            f"Job is {job.status.value}.",
            {"progress_pct": job.progress_pct, "current_step": job.current_step},
            headers={"Retry-After": "2"},
        )
    return job.result


def _status_response(job: JobState) -> StatusResponse:
    return StatusResponse(
        job_id=job.job_id,
        status=job.status,
        progress_pct=job.progress_pct,
        current_step=job.current_step,
        error=_short_error(job.error),
    )


def _safe_name(filename: str | None) -> str:
    name = Path(filename or "").name
    return re.sub(r"[^A-Za-z0-9._-]", "_", name)


def _storey_labels(result: FundiPulseResult) -> dict[str, str]:
    stack = _g(result, "storeys", "storey_stack")
    storeys = _g(stack, "storeys", "levels", default=[]) if stack is not None else []
    out: dict[str, str] = {}
    for s in storeys:
        sid = _g(s, "id", "storey_id")
        if sid is not None:
            out[str(sid)] = str(_g(s, "label", "name", default=sid))
    return out


def _aperture_count(room: Any, apertures: list[Any]) -> int:
    ids = _g(room, "aperture_ids")
    if ids is not None:
        return len(ids)
    rid = _g(room, "id")
    count = 0
    for a in apertures:
        linked = {
            _g(a, "room_id"),
            _g(a, "from_room_id"),
            _g(a, "to_room_id"),
            *_g(a, "room_ids", default=[]),
        }
        if rid in linked:
            count += 1
    return count


def _room_summaries(result: FundiPulseResult, storey_id: str | None) -> list[RoomSummary]:
    apertures = list(_g(result, "apertures", default=[]))
    out: list[RoomSummary] = []
    for r in _g(result, "rooms", default=[]):
        if storey_id is not None and str(_g(r, "storey_id")) != storey_id:
            continue
        out.append(
            RoomSummary(
                id=str(_g(r, "id", default="")),
                label=str(_g(r, "label", "name", default="")),
                room_type=str(_val(_g(r, "room_type", default="unknown"))),
                area_m2=float(_g(r, "area_m2", default=0.0)),
                aperture_count=_aperture_count(r, apertures),
            )
        )
    return out


def _mep_entities(mep: Any) -> list[Any]:
    ents = _g(mep, "entities")
    if ents is not None:
        return list(ents)
    merged: list[Any] = []
    for attr in ("electrical", "plumbing", "mechanical", "fire"):
        merged.extend(_g(mep, attr, default=[]))
    return merged


def _max_abs(members: list[Any], *names: str) -> float:
    vals = [abs(float(v)) for m in members if (v := _g(m, *names)) is not None]
    return max(vals, default=0.0)


# --------------------------------------------------------------------------
# Upload / status
# --------------------------------------------------------------------------
@router.post(
    "/upload",
    response_model=UploadResponse,
    status_code=202,
    responses={
        400: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
        415: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
    summary="Upload DXF/DWG files and queue a pipeline job",
)
async def upload(
    background_tasks: BackgroundTasks,
    files: Annotated[list[UploadFile], File(description="1-5 .dxf/.dwg files")],
    store: StoreDep,
    config: ConfigDep,
) -> UploadResponse:
    if len(files) > MAX_FILES_PER_JOB:
        raise _err(400, "TOO_MANY_FILES", f"At most {MAX_FILES_PER_JOB} files per job.")

    for f in files:
        ext = Path(f.filename or "").suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            raise _err(
                415,
                "UNSUPPORTED_FILE_TYPE",
                f"'{f.filename}' is not supported. Accepted: .dxf, .dwg.",
            )

    job_id = uuid.uuid4().hex
    ensure_work_root()
    dest = job_dir(job_id)
    dest.mkdir(parents=True, exist_ok=True)

    saved: list[str] = []
    total = 0
    try:
        for idx, f in enumerate(files):
            path = dest / f"{idx:02d}_{_safe_name(f.filename)}"
            size = 0
            with path.open("wb") as out:
                while chunk := await f.read(CHUNK_BYTES):
                    size += len(chunk)
                    total += len(chunk)
                    if size > MAX_FILE_BYTES:
                        raise _err(
                            413,
                            "FILE_TOO_LARGE",
                            f"'{f.filename}' exceeds {MAX_FILE_BYTES // (1024 * 1024)} MB.",
                        )
                    if total > MAX_JOB_BYTES:
                        raise _err(
                            413,
                            "JOB_TOO_LARGE",
                            f"Job exceeds {MAX_JOB_BYTES // (1024 * 1024)} MB total.",
                        )
                    out.write(chunk)
            if size == 0:
                raise _err(422, "EMPTY_FILE", f"'{f.filename}' is empty.")
            saved.append(str(path))
    except HTTPException:
        remove_job_dir(job_id)
        raise
    finally:
        for f in files:
            await f.close()

    store.create(job_id, saved)
    background_tasks.add_task(run_pipeline, job_id, saved, store, config)

    estimated = max(10, 5 * len(saved) + 3 * (total // (1024 * 1024)))
    return UploadResponse(
        job_id=job_id,
        status=JobStatus.QUEUED,
        file_count=len(saved),
        estimated_seconds=estimated,
    )


@router.get(
    "/status/{job_id}",
    response_model=StatusResponse,
    responses=_NOT_FOUND,
    summary="Job status and progress",
)
async def get_status(job_id: str, store: StoreDep) -> StatusResponse:
    return _status_response(_get_job(store, job_id))


# --------------------------------------------------------------------------
# Result endpoints
# --------------------------------------------------------------------------
@router.get(
    "/result/{job_id}",
    response_model=FundiPulseResult,
    responses={**_NOT_FOUND, **_NOT_READY},
    summary="Full pipeline result",
)
async def get_result(job_id: str, store: StoreDep) -> FundiPulseResult:
    return _ready_result(store, job_id)


@router.get(
    "/sheets/{job_id}",
    response_model=SheetsResponse,
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_sheets(job_id: str, store: StoreDep) -> SheetsResponse:
    result = _ready_result(store, job_id)
    labels = _storey_labels(result)
    sheets: list[SheetSummary] = []
    for i, s in enumerate(_g(result, "sheets", default=[])):
        storey_label = _g(s, "storey_label")
        if storey_label is None:
            storey_label = labels.get(str(_g(s, "storey_id")))
        sheets.append(
            SheetSummary(
                index=int(_g(s, "index", "sheet_index", default=i)),
                sheet_type=str(_val(_g(s, "sheet_type", default="unknown"))),
                confidence=float(_g(s, "confidence", default=0.0)),
                storey_label=None if storey_label is None else str(storey_label),
            )
        )
    return SheetsResponse(job_id=job_id, sheets=sheets)


@router.get(
    "/rooms/{job_id}",
    response_model=RoomsResponse,
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_rooms(job_id: str, store: StoreDep) -> RoomsResponse:
    result = _ready_result(store, job_id)
    return RoomsResponse(job_id=job_id, rooms=_room_summaries(result, None))


@router.get(
    "/rooms/{job_id}/{storey_id}",
    response_model=RoomsResponse,
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_rooms_by_storey(job_id: str, storey_id: str, store: StoreDep) -> RoomsResponse:
    result = _ready_result(store, job_id)
    known = _storey_labels(result)
    if known and storey_id not in known:
        raise _err(404, "STOREY_NOT_FOUND", f"Unknown storey_id '{storey_id}'.")
    return RoomsResponse(
        job_id=job_id, storey_id=storey_id, rooms=_room_summaries(result, storey_id)
    )


@router.get(
    "/apertures/{job_id}",
    response_model=list[Aperture],
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_apertures(job_id: str, store: StoreDep) -> list[Aperture]:
    return list(_g(_ready_result(store, job_id), "apertures", default=[]))


@router.get(
    "/mep/{job_id}",
    response_model=MEPResponse,
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_mep(job_id: str, store: StoreDep) -> MEPResponse:
    result = _ready_result(store, job_id)
    entities = _mep_entities(_g(result, "mep"))
    summaries = [
        MEPSummary(
            id=str(_g(e, "id", default="")),
            discipline=str(_val(_g(e, "discipline", default="unknown"))),
            entity_type=str(_val(_g(e, "entity_type", "type", default="unknown"))),
            layer=str(_g(e, "layer", default="")),
            confidence=float(_g(e, "confidence", default=0.0)),
        )
        for e in entities
    ]

    def count(prefix: str) -> int:
        return sum(1 for s in summaries if s.discipline.lower().startswith(prefix))

    return MEPResponse(
        job_id=job_id,
        electrical_count=count("elec"),
        plumbing_count=count("plumb"),
        mechanical_count=count("mech"),
        fire_count=count("fire"),
        entities=summaries,
    )


@router.get(
    "/boq/{job_id}",
    response_model=BOQResponse,
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_boq(job_id: str, store: StoreDep) -> BOQResponse:
    boq = _g(_ready_result(store, job_id), "boq")
    items = list(_g(boq, "items", default=[]))
    total = _g(boq, "total_kes")
    if total is None:
        total = sum(float(_g(i, "amount_kes", default=0.0)) for i in items)
    return BOQResponse(
        job_id=job_id, item_count=len(items), total_kes=float(total), items=items
    )


def _csv_stream(items: list[Any]) -> Iterator[str]:
    buf = io.StringIO()
    writer = csv.writer(buf)

    def flush() -> str:
        data = buf.getvalue()
        buf.seek(0)
        buf.truncate(0)
        return data

    writer.writerow(CSV_COLUMNS)
    yield flush()
    for item in items:
        writer.writerow([_val(_g(item, col, default="")) for col in CSV_COLUMNS])
        yield flush()


@router.get(
    "/boq/{job_id}/export",
    response_class=StreamingResponse,
    responses={
        200: {"content": {"text/csv": {}}, "description": "BOQ as CSV"},
        **_NOT_FOUND,
        **_NOT_READY,
    },
    summary="Download BOQ as CSV",
)
async def export_boq(job_id: str, store: StoreDep) -> StreamingResponse:
    boq = _g(_ready_result(store, job_id), "boq")
    items = list(_g(boq, "items", default=[]))
    return StreamingResponse(
        _csv_stream(items),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=boq_{job_id}.csv"},
    )


@router.get(
    "/structural/{job_id}",
    response_model=StructuralResponse,
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_structural(job_id: str, store: StoreDep) -> StructuralResponse:
    model = _g(_ready_result(store, job_id), "structural")
    members = list(_g(model, "members", default=[]))
    nodes = list(_g(model, "nodes", default=[]))
    ready = _g(model, "analysis_ready")
    max_moment = _g(model, "max_moment_knm")
    max_defl = _g(model, "max_deflection_mm")
    return StructuralResponse(
        job_id=job_id,
        member_count=len(members),
        node_count=len(nodes),
        analysis_ready=bool(members and nodes) if ready is None else bool(ready),
        max_moment_knm=(
            _max_abs(members, "max_moment_knm", "moment_knm")
            if max_moment is None
            else float(max_moment)
        ),
        max_deflection_mm=(
            _max_abs(members, "max_deflection_mm", "deflection_mm")
            if max_defl is None
            else float(max_defl)
        ),
        warnings=[str(w) for w in _g(model, "warnings", default=[])],
    )


@router.get(
    "/links/{job_id}",
    response_model=list[CrossSheetLink],
    responses={**_NOT_FOUND, **_NOT_READY},
)
async def get_links(job_id: str, store: StoreDep) -> list[CrossSheetLink]:
    return list(_g(_ready_result(store, job_id), "links", "cross_sheet_links", default=[]))


# --------------------------------------------------------------------------
# Job management
# --------------------------------------------------------------------------
@router.delete(
    "/job/{job_id}",
    response_model=DeleteResponse,
    responses=_NOT_FOUND,
    summary="Delete a job and its working files",
)
async def delete_job(job_id: str, store: StoreDep) -> DeleteResponse:
    if not store.delete(job_id):
        raise _err(404, "JOB_NOT_FOUND", f"Unknown job_id '{job_id}'.")
    remove_job_dir(job_id)
    return DeleteResponse(deleted=True)


@router.get(
    "/jobs",
    response_model=list[StatusResponse],
    dependencies=[Depends(require_admin)],
    responses={403: {"model": ErrorResponse}},
    summary="List all jobs (admin)",
)
async def list_jobs(store: StoreDep) -> list[StatusResponse]:
    return [_status_response(j) for j in store.list_all()]
