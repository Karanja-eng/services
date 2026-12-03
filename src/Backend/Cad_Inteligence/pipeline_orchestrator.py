"""Pipeline orchestration for Fundi Studio's drawing intelligence system.

:func:`run_full_pipeline` runs every drawing-intelligence module in a fixed
order for one source drawing and reports progress through a
:class:`PipelineStatus`.

Failure model
-------------
A failing step never aborts the pipeline and no exception ever leaves
:func:`run_full_pipeline`. The failed step is recorded in
``PipelineStatus.steps_failed``; steps that depend on it run on empty/default
inputs and the status gains the warning
``"Previous step <step> failed — results may be incomplete"``.

Step 8 / step 9 naming
----------------------
The pipeline has 13 steps. ``DETECT_ROOMS`` collects the room boundaries found
by the spatial interpreter (no module call); ``CLASSIFY_ROOMS`` calls
``room_classifier.classify_rooms`` on them. Every module function is therefore
called exactly once per run.

Status registry
---------------
Statuses are mutated live while the pipeline runs and published through
:data:`pipeline_registry`, so the status endpoint can report progress mid-run.
The registry is in-process and bounded; it is not shared between workers.
"""

from __future__ import annotations

import asyncio
import dataclasses
import inspect
import json
import logging
import math
import threading
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone
from enum import Enum
from typing import Any, Awaitable, Callable, Optional

from sqlalchemy import MetaData, Table, delete
from sqlalchemy import inspect as sa_inspect

from . import (
    classifier,
    ingestion,
    load_generator,
    mep_classifier,
    opening_detector,
    qs_feed,
    room_classifier,
    sheet_identifier,
    spatial,
    storey_detector,
    structural_feed,
    structural_proposals,
    units,
)

logger = logging.getLogger(__name__)

__all__ = [
    "PipelineStep",
    "StepResult",
    "PipelineStatus",
    "PipelineOptions",
    "PipelineRegistry",
    "pipeline_registry",
    "create_pipeline_status",
    "run_full_pipeline",
]

QS_TAKEOFFS_TABLE = "fundi_qs_takeoffs"
ANALYSIS_RUNS_TABLE = "fundi_analysis_runs"
CANONICAL_OBJECTS_TABLE = "fundi_canonical_objects"
ANALYSIS_STATUS_BUILT = "built_not_run"

_PAYLOAD_COLUMNS = ("payload", "data", "raw_data", "measurement_json", "details")
_MODEL_COLUMNS = ("model_json", "model_data", "analysis_model", "model", "payload", "data")


# --------------------------------------------------------------------------- #
# Public data model
# --------------------------------------------------------------------------- #
class PipelineStep(str, Enum):
    INGEST = "ingest"
    DETECT_UNITS = "detect_units"
    IDENTIFY_SHEET = "identify_sheet"
    DETECT_STOREYS = "detect_storeys"
    INTERPRET_SPATIAL = "interpret_spatial"
    CLASSIFY_ELEMENTS = "classify_elements"
    GENERATE_PROPOSALS = "generate_proposals"
    DETECT_ROOMS = "detect_rooms"
    CLASSIFY_ROOMS = "classify_rooms"
    DETECT_OPENINGS = "detect_openings"
    CLASSIFY_MEP = "classify_mep"
    GENERATE_QS_FEED = "generate_qs_feed"
    BUILD_STRUCTURAL_MODEL = "build_structural_model"


@dataclass
class StepResult:
    step: PipelineStep
    success: bool
    duration_s: float
    output_summary: dict  # counts: {"proposals": 5, "rooms": 3, etc.}
    error: Optional[str]


@dataclass
class PipelineStatus:
    pipeline_id: str
    source_doc_id: str
    project_id: str
    steps_completed: list[PipelineStep]
    step_results: list[StepResult]
    steps_failed: list[tuple[str, str]]  # (step_name, error_message)
    current_step: Optional[PipelineStep]
    is_complete: bool
    result_summary: dict
    started_at: str
    completed_at: Optional[str]
    total_time_s: Optional[float]
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        """Plain-JSON representation (enums become their string values)."""
        return _jsonable(self)


@dataclass
class PipelineOptions:
    skip_mep: bool = False
    skip_structural_model: bool = False
    auto_accept_threshold: float = 0.75  # auto-accept proposals at or above this
    include_loads: bool = True
    max_proposals: int = 500

    def __post_init__(self) -> None:
        if not 0.0 <= self.auto_accept_threshold <= 1.0:
            raise ValueError("auto_accept_threshold must be between 0 and 1")
        if self.max_proposals < 1:
            raise ValueError("max_proposals must be at least 1")


# --------------------------------------------------------------------------- #
# Status registry
# --------------------------------------------------------------------------- #
class PipelineRegistry:
    """Thread-safe, bounded in-process store of pipeline statuses."""

    def __init__(self, max_entries: int = 1000) -> None:
        self._max = max_entries
        self._lock = threading.RLock()
        self._by_id: "OrderedDict[str, PipelineStatus]" = OrderedDict()
        self._latest_by_doc: dict[str, str] = {}

    def register(self, status: PipelineStatus) -> None:
        with self._lock:
            self._by_id[status.pipeline_id] = status
            self._latest_by_doc[status.source_doc_id] = status.pipeline_id
            while len(self._by_id) > self._max:
                victim = next((pid for pid, s in self._by_id.items() if s.is_complete), None)
                if victim is None:
                    break
                self._by_id.pop(victim)
                self._latest_by_doc = {d: p for d, p in self._latest_by_doc.items() if p != victim}

    def get(self, pipeline_id: str) -> Optional[PipelineStatus]:
        with self._lock:
            return self._by_id.get(pipeline_id)

    def latest_for_document(self, source_doc_id: str) -> Optional[PipelineStatus]:
        with self._lock:
            pid = self._latest_by_doc.get(source_doc_id)
            return self._by_id.get(pid) if pid else None

    def latest_for_project(self, project_id: str) -> list[PipelineStatus]:
        """Latest pipeline per drawing in the project."""
        with self._lock:
            latest = (self._by_id.get(pid) for pid in self._latest_by_doc.values())
            return [s for s in latest if s is not None and s.project_id == project_id]

    def clear(self) -> None:
        with self._lock:
            self._by_id.clear()
            self._latest_by_doc.clear()


pipeline_registry = PipelineRegistry()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _empty_summary() -> dict:
    return {
        "entity_count": 0,
        "discipline": "unknown",
        "storey_count": 0,
        "proposal_count": 0,
        "auto_accepted": 0,
        "room_count": 0,
        "door_count": 0,
        "window_count": 0,
        "mep_entity_count": 0,
        "qs_item_count": 0,
        "structural_model_built": False,
        "structural_errors": 0,
        "structural_warnings": 0,
        "floor_area_m2": 0.0,
    }


def create_pipeline_status(
    source_doc_id: str, project_id: str, pipeline_id: Optional[str] = None
) -> PipelineStatus:
    """Create and register a fresh status so it can be polled before the run starts."""
    status = PipelineStatus(
        pipeline_id=pipeline_id or str(uuid.uuid4()),
        source_doc_id=str(source_doc_id),
        project_id=str(project_id),
        steps_completed=[],
        step_results=[],
        steps_failed=[],
        current_step=None,
        is_complete=False,
        result_summary=_empty_summary(),
        started_at=_now_iso(),
        completed_at=None,
        total_time_s=None,
    )
    pipeline_registry.register(status)
    return status


# --------------------------------------------------------------------------- #
# Generic helpers
# --------------------------------------------------------------------------- #
def _get(obj: Any, *names: str, default: Any = None) -> Any:
    if obj is None:
        return default
    for name in names:
        value = obj.get(name) if isinstance(obj, dict) else getattr(obj, name, None)
        if value is not None:
            return value
    return default


def _norm(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, Enum):
        value = value.value
    return str(value).strip().lower()


def _to_float(value: Any) -> Optional[float]:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _as_list(result: Any, *attrs: str) -> list:
    """Coerce a module result into a list, looking inside wrappers if needed."""
    if result is None:
        return []
    if isinstance(result, (list, tuple, set)):
        return list(result)
    for attr in attrs:
        inner = _get(result, attr)
        if isinstance(inner, (list, tuple, set)):
            return list(inner)
    return []


def _count(value: Any) -> int:
    if value is None:
        return 0
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, (int, float)):
        return int(value)
    try:
        return len(value)
    except TypeError:
        return 0


def _jsonable(obj: Any, _depth: int = 0) -> Any:
    """Convert arbitrary pipeline objects to plain JSON-compatible values."""
    if _depth > 25:
        return str(obj)
    if isinstance(obj, Enum):  # before str/int: str-mixin enums are also str
        return _jsonable(obj.value, _depth + 1)
    if obj is None or isinstance(obj, (bool, int, str)):
        return obj
    if isinstance(obj, float):
        return obj if math.isfinite(obj) else None
    if dataclasses.is_dataclass(obj) and not isinstance(obj, type):
        return {f.name: _jsonable(getattr(obj, f.name), _depth + 1) for f in dataclasses.fields(obj)}
    if isinstance(obj, dict):
        return {str(k): _jsonable(v, _depth + 1) for k, v in obj.items()}
    if isinstance(obj, (list, tuple, set, frozenset)):
        return [_jsonable(v, _depth + 1) for v in obj]
    if hasattr(obj, "model_dump"):
        try:
            return _jsonable(obj.model_dump(), _depth + 1)
        except Exception:  # noqa: BLE001 - fall through to generic handling
            pass
    if isinstance(obj, (datetime, uuid.UUID)):
        return str(obj) if isinstance(obj, uuid.UUID) else obj.isoformat()
    if hasattr(obj, "__dict__"):
        return {k: _jsonable(v, _depth + 1) for k, v in vars(obj).items() if not k.startswith("_")}
    return str(obj)


def _to_plain(item: Any) -> dict:
    plain = _jsonable(item)
    return plain if isinstance(plain, dict) else {"value": plain}


async def _invoke(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> Any:
    """Call a module function without blocking the event loop.

    Synchronous (CPU-bound) functions run in a worker thread; coroutine
    functions are awaited directly. Neither receives the database session.
    """
    if inspect.iscoroutinefunction(fn):
        return await fn(*args, **kwargs)
    result = await asyncio.to_thread(fn, *args, **kwargs)
    if inspect.isawaitable(result):
        result = await result
    return result


async def _invoke_adaptive(fn: Callable[..., Any], available: dict[str, Any]) -> Any:
    """Call ``fn`` with whichever of ``available`` its signature accepts."""
    name = getattr(fn, "__qualname__", repr(fn))
    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        return await _invoke(fn, **available)
    if any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params.values()):
        kwargs = dict(available)
    else:
        kwargs = {
            key: value
            for key, value in available.items()
            if key in params
            and params[key].kind in (inspect.Parameter.POSITIONAL_OR_KEYWORD, inspect.Parameter.KEYWORD_ONLY)
        }
    missing = [
        pname
        for pname, p in params.items()
        if p.default is inspect.Parameter.empty
        and p.kind in (inspect.Parameter.POSITIONAL_OR_KEYWORD, inspect.Parameter.KEYWORD_ONLY)
        and pname not in kwargs
    ]
    if missing:
        raise TypeError(f"{name} requires arguments the pipeline cannot supply: {', '.join(missing)}")
    return await _invoke(fn, **kwargs)


# --------------------------------------------------------------------------- #
# Proposal helpers
# --------------------------------------------------------------------------- #
def _element_type(proposal: Any) -> str:
    return _norm(_get(proposal, "element_type", "type", "proposed_type"))


def _confidence(proposal: Any) -> float:
    return _to_float(_get(proposal, "confidence", default=0.0)) or 0.0


def _mark_accepted(proposal: Any) -> tuple[Any, bool]:
    """Mark a proposal accepted, returning ``(proposal, changed)``."""
    try:
        if isinstance(proposal, dict):
            proposal["status"] = "accepted"
            proposal["auto_accepted"] = True
            return proposal, True
        if dataclasses.is_dataclass(proposal) and not isinstance(proposal, type):
            names = {f.name for f in dataclasses.fields(proposal)}
            changes = {k: v for k, v in (("status", "accepted"), ("auto_accepted", True)) if k in names}
            if "status" not in changes:
                raise AttributeError("proposal has no status field")
            return dataclasses.replace(proposal, **changes), True
        setattr(proposal, "status", "accepted")
        try:
            setattr(proposal, "auto_accepted", True)
        except (AttributeError, TypeError):
            pass
        return proposal, True
    except Exception as exc:  # noqa: BLE001 - one odd proposal must not stop the step
        logger.warning("Could not mark proposal %s accepted: %s", _get(proposal, "proposal_id", "id"), exc)
        return proposal, False


def _auto_accept(proposals: list, threshold: float) -> tuple[list, int]:
    """Accept proposals with confidence >= threshold. FOUNDATION is never auto-accepted."""
    result: list = []
    accepted = 0
    for proposal in proposals:
        if "foundation" in _element_type(proposal) or _confidence(proposal) < threshold:
            result.append(proposal)
            continue
        updated, changed = _mark_accepted(proposal)
        result.append(updated)
        accepted += int(changed)
    return result, accepted


def _is_accepted(proposal: Any) -> bool:
    return _norm(_get(proposal, "status")) == "accepted"


def _count_openings(result: Any) -> tuple[int, int]:
    if isinstance(result, (list, tuple)):
        items = list(result)
    else:
        doors, windows = _get(result, "doors"), _get(result, "windows")
        if isinstance(doors, (list, tuple)) or isinstance(windows, (list, tuple)):
            return _count(doors), _count(windows)
        items = _as_list(result, "openings")
    door_count = window_count = 0
    for opening in items:
        kind = _norm(_get(opening, "opening_type", "type", "kind", "category"))
        if "door" in kind:
            door_count += 1
        elif "window" in kind:
            window_count += 1
    return door_count, window_count


def _structural_counts(model: Any) -> tuple[int, int]:
    holders = [model, _get(model, "validation", "validation_result")]
    errors = warnings = 0
    for holder in holders:
        errors = errors or _count(_get(holder, "errors", "validation_errors"))
        warnings = warnings or _count(_get(holder, "warnings", "validation_warnings"))
    return errors, warnings


@dataclass
class _EmptySpatialDocument:
    wall_pairs: list = field(default_factory=list)
    columns: list = field(default_factory=list)
    grids: list = field(default_factory=list)
    room_boundaries: list = field(default_factory=list)


# --------------------------------------------------------------------------- #
# Database helpers (synchronous — always called from the pipeline's own thread)
# --------------------------------------------------------------------------- #
def _reflect_table(db: Any, name: str) -> Table:
    connection = db.connection()
    if not sa_inspect(connection).has_table(name):
        raise LookupError(f"Table '{name}' does not exist")
    return Table(name, MetaData(), autoload_with=connection)


def _python_type(column: Any) -> Optional[type]:
    try:
        return column.type.python_type
    except NotImplementedError:
        return None


def _coerce_for_column(column: Any, value: Any) -> Any:
    if value is None:
        return None
    if isinstance(value, Enum):
        value = value.value
    py_type = _python_type(column)
    if py_type is uuid.UUID:
        try:
            return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))
        except ValueError:
            return value
    if isinstance(value, (dict, list, tuple, set)) or (dataclasses.is_dataclass(value) and not isinstance(value, type)):
        plain = _jsonable(value)
        return plain if py_type in (dict, list) else json.dumps(plain)
    if py_type is str and not isinstance(value, str):
        return str(value)
    return value


def _fill_generated(table: Table, row: dict) -> None:
    if "id" in table.c and "id" not in row:
        py_type = _python_type(table.c["id"])
        if py_type is uuid.UUID:
            row["id"] = uuid.uuid4()
        elif py_type is str:
            row["id"] = str(uuid.uuid4())
    if "created_at" in table.c and "created_at" not in row and table.c["created_at"].server_default is None:
        row["created_at"] = datetime.now(timezone.utc)


def _persist_rows(
    db: Any,
    table_name: str,
    rows: list[dict],
    scope: Optional[dict[str, Any]] = None,
    payload_columns: tuple[str, ...] = _PAYLOAD_COLUMNS,
    replace_scope: bool = False,
) -> int:
    """Insert ``rows`` into ``table_name``, keeping only columns the table has.

    ``scope`` values (project/source document ids) are stamped on every row.
    With ``replace_scope`` previous rows with the same scope are deleted first,
    which makes re-running the pipeline for a drawing idempotent. Whole-row
    JSON goes into the first existing column of ``payload_columns``.
    """
    scope = scope or {}
    try:
        table = _reflect_table(db, table_name)
        if replace_scope:
            conditions = [table.c[k] == _coerce_for_column(table.c[k], v) for k, v in scope.items() if k in table.c]
            if conditions:
                db.execute(delete(table).where(*conditions))
        inserted = 0
        for plain in rows:
            row = {k: _coerce_for_column(table.c[k], v) for k, v in plain.items() if k in table.c}
            for key, value in scope.items():
                if key in table.c:
                    row[key] = _coerce_for_column(table.c[key], value)
            payload_col = next((c for c in payload_columns if c in table.c and c not in row), None)
            if payload_col:
                row[payload_col] = _coerce_for_column(table.c[payload_col], plain)
            _fill_generated(table, row)
            db.execute(table.insert().values(**row))
            inserted += 1
        db.commit()
        return inserted
    except Exception:
        db.rollback()
        raise


def _load_accepted_canonical_objects(db: Any, project_id: str) -> list[dict]:
    """Accepted canonical objects for the project (all of its drawings)."""
    table = _reflect_table(db, CANONICAL_OBJECTS_TABLE)
    query = table.select()
    if "project_id" in table.c:
        query = query.where(table.c["project_id"] == _coerce_for_column(table.c["project_id"], project_id))
    if "status" in table.c:
        query = query.where(table.c["status"] == "accepted")
    return [dict(row._mapping) for row in db.execute(query)]


# --------------------------------------------------------------------------- #
# The pipeline run
# --------------------------------------------------------------------------- #
# Steps whose inputs come from earlier steps. A failed dependency means the
# step runs on default inputs and a warning is recorded.
_STEP_DEPENDENCIES: dict[PipelineStep, tuple[PipelineStep, ...]] = {
    PipelineStep.DETECT_UNITS: (PipelineStep.INGEST,),
    PipelineStep.IDENTIFY_SHEET: (PipelineStep.INGEST,),
    PipelineStep.DETECT_STOREYS: (PipelineStep.INGEST, PipelineStep.IDENTIFY_SHEET),
    PipelineStep.INTERPRET_SPATIAL: (PipelineStep.INGEST, PipelineStep.DETECT_UNITS),
    PipelineStep.CLASSIFY_ELEMENTS: (PipelineStep.INGEST, PipelineStep.INTERPRET_SPATIAL),
    PipelineStep.GENERATE_PROPOSALS: (PipelineStep.INTERPRET_SPATIAL, PipelineStep.CLASSIFY_ELEMENTS),
    PipelineStep.DETECT_ROOMS: (PipelineStep.INTERPRET_SPATIAL,),
    PipelineStep.CLASSIFY_ROOMS: (PipelineStep.INGEST, PipelineStep.DETECT_ROOMS),
    PipelineStep.DETECT_OPENINGS: (PipelineStep.INGEST, PipelineStep.INTERPRET_SPATIAL, PipelineStep.CLASSIFY_ROOMS),
    PipelineStep.CLASSIFY_MEP: (PipelineStep.INGEST, PipelineStep.CLASSIFY_ROOMS),
    PipelineStep.GENERATE_QS_FEED: (PipelineStep.GENERATE_PROPOSALS,),
    PipelineStep.BUILD_STRUCTURAL_MODEL: (PipelineStep.GENERATE_PROPOSALS,),
}


@dataclass
class _Context:
    """Intermediate results handed from step to step (defaults = empty inputs)."""

    raw_sheet: Any = None
    entity_count: int = 0
    unit_result: Any = None
    sheet_identification: Any = None
    discipline: str = "unknown"
    storeys: list = field(default_factory=list)
    spatial_document: Any = field(default_factory=_EmptySpatialDocument)
    classification: Any = field(default_factory=list)
    proposals: list = field(default_factory=list)
    auto_accepted: int = 0
    room_boundaries: list = field(default_factory=list)
    classified_rooms: list = field(default_factory=list)
    floor_area_m2: float = 0.0
    openings: Any = field(default_factory=list)
    door_count: int = 0
    window_count: int = 0
    mep_result: Any = None
    mep_entity_count: int = 0
    qs_result: Any = None
    qs_items: list = field(default_factory=list)
    analysis_model: Any = None
    default_loads: Any = None
    structural_model_built: bool = False
    structural_errors: int = 0
    structural_warnings: int = 0


class _PipelineRun:
    def __init__(
        self,
        status: PipelineStatus,
        db: Any,
        options: PipelineOptions,
        file_path: Optional[str],
    ) -> None:
        self.status = status
        self.db = db
        self.options = options
        self.file_path = file_path
        self.ctx = _Context()
        self._failed: set[PipelineStep] = set()
        self._clock = time.perf_counter()
        self._plan: list[tuple[PipelineStep, Callable[[], Awaitable[dict]], bool]] = [
            (PipelineStep.INGEST, self._ingest, False),
            (PipelineStep.DETECT_UNITS, self._detect_units, False),
            (PipelineStep.IDENTIFY_SHEET, self._identify_sheet, False),
            (PipelineStep.DETECT_STOREYS, self._detect_storeys, False),
            (PipelineStep.INTERPRET_SPATIAL, self._interpret_spatial, False),
            (PipelineStep.CLASSIFY_ELEMENTS, self._classify_elements, False),
            (PipelineStep.GENERATE_PROPOSALS, self._generate_proposals, False),
            (PipelineStep.DETECT_ROOMS, self._detect_rooms, False),
            (PipelineStep.CLASSIFY_ROOMS, self._classify_rooms, False),
            (PipelineStep.DETECT_OPENINGS, self._detect_openings, False),
            (PipelineStep.CLASSIFY_MEP, self._classify_mep, options.skip_mep),
            (PipelineStep.GENERATE_QS_FEED, self._generate_qs_feed, False),
            (PipelineStep.BUILD_STRUCTURAL_MODEL, self._build_structural_model, options.skip_structural_model),
        ]

    # -- orchestration ------------------------------------------------------ #
    async def execute(self) -> None:
        for step, handler, skipped in self._plan:
            await self._run_step(step, handler, skipped)

    async def _run_step(self, step: PipelineStep, handler: Callable[[], Awaitable[dict]], skipped: bool) -> None:
        status = self.status
        status.current_step = step
        if skipped:
            status.step_results.append(StepResult(step, True, 0.0, {"skipped": True}, None))
            logger.info("Pipeline %s: step %s skipped by options", status.pipeline_id, step.value)
            self._refresh_summary()
            return

        for dependency in _STEP_DEPENDENCIES.get(step, ()):
            if dependency in self._failed:
                self._warn(f"Previous step {dependency.value} failed — results may be incomplete")

        started = time.perf_counter()
        summary: dict = {}
        error: Optional[str] = None
        try:
            summary = await handler() or {}
        except Exception as exc:  # noqa: BLE001 - the pipeline must keep going
            error = f"{type(exc).__name__}: {exc}"
            logger.exception("Pipeline %s: step %s failed", status.pipeline_id, step.value)
        duration = time.perf_counter() - started

        status.step_results.append(StepResult(step, error is None, round(duration, 4), _jsonable(summary), error))
        if error is None:
            status.steps_completed.append(step)
        else:
            self._failed.add(step)
            status.steps_failed.append((step.value, error))
        self._refresh_summary()

    def _warn(self, message: str) -> None:
        if message not in self.status.warnings:
            self.status.warnings.append(message)

    def _refresh_summary(self) -> None:
        c = self.ctx
        self.status.result_summary.update(
            {
                "entity_count": c.entity_count,
                "discipline": c.discipline,
                "storey_count": len(c.storeys),
                "proposal_count": len(c.proposals),
                "auto_accepted": c.auto_accepted,
                "room_count": len(c.classified_rooms),
                "door_count": c.door_count,
                "window_count": c.window_count,
                "mep_entity_count": c.mep_entity_count,
                "qs_item_count": len(c.qs_items),
                "structural_model_built": c.structural_model_built,
                "structural_errors": c.structural_errors,
                "structural_warnings": c.structural_warnings,
                "floor_area_m2": round(c.floor_area_m2, 3),
            }
        )

    def finalize(self) -> None:
        self._refresh_summary()
        self.status.current_step = None
        self.status.is_complete = True
        self.status.completed_at = _now_iso()
        self.status.total_time_s = round(time.perf_counter() - self._clock, 4)

    # -- steps -------------------------------------------------------------- #
    async def _ingest(self) -> dict:
        result = await _invoke(ingestion.ingest_drawing, self.file_path)
        if isinstance(result, tuple) and len(result) == 2:
            raw_sheet, entity_count = result
        else:
            raw_sheet = result
            entity_count = _get(raw_sheet, "entity_count")
            if entity_count is None:
                entity_count = _count(_get(raw_sheet, "entities"))
        if raw_sheet is None:
            raise ValueError("ingest_drawing returned no sheet")
        self.ctx.raw_sheet = raw_sheet
        self.ctx.entity_count = _count(entity_count)
        return {"entities": self.ctx.entity_count}

    async def _detect_units(self) -> dict:
        self.ctx.unit_result = await _invoke(units.detect_units, self.ctx.raw_sheet)
        detected = _get(self.ctx.unit_result, "unit", "detected_unit", "units")
        return {"unit": _norm(detected)}

    async def _identify_sheet(self) -> dict:
        ident = await _invoke(sheet_identifier.identify_sheet, self.ctx.raw_sheet)
        self.ctx.sheet_identification = ident
        self.ctx.discipline = _norm(_get(ident, "discipline")) or "unknown"
        return {
            "discipline": self.ctx.discipline,
            "scale": str(_get(ident, "scale", default="")),
            "drawing_number": str(_get(ident, "drawing_number", default="")),
        }

    async def _detect_storeys(self) -> dict:
        result = await _invoke(storey_detector.detect_storeys, self.ctx.raw_sheet, self.ctx.sheet_identification)
        self.ctx.storeys = _as_list(result, "storeys")
        return {"storeys": len(self.ctx.storeys)}

    async def _interpret_spatial(self) -> dict:
        document = await _invoke(spatial.interpret_spatial, self.ctx.raw_sheet, self.ctx.unit_result)
        if document is None:
            raise ValueError("interpret_spatial returned no spatial document")
        self.ctx.spatial_document = document
        return {
            "wall_pairs": _count(_get(document, "wall_pairs", default=[])),
            "columns": _count(_get(document, "columns", default=[])),
            "grids": _count(_get(document, "grids", default=[])),
            "room_boundaries": _count(_get(document, "room_boundaries", default=[])),
        }

    async def _classify_elements(self) -> dict:
        result = await _invoke(classifier.classify_sheet, self.ctx.raw_sheet, self.ctx.spatial_document)
        self.ctx.classification = result if result is not None else []
        return {"classifications": _count(self.ctx.classification)}

    async def _generate_proposals(self) -> dict:
        result = await _invoke(
            structural_proposals.generate_proposals, self.ctx.spatial_document, self.ctx.classification
        )
        proposals = _as_list(result, "proposals")
        if len(proposals) > self.options.max_proposals:
            self._warn(
                f"Proposal list truncated from {len(proposals)} to {self.options.max_proposals} "
                "(lowest-confidence proposals dropped)"
            )
            proposals = sorted(proposals, key=_confidence, reverse=True)[: self.options.max_proposals]
        proposals, accepted = _auto_accept(proposals, self.options.auto_accept_threshold)
        self.ctx.proposals = proposals
        self.ctx.auto_accepted = accepted
        return {"proposals": len(proposals), "auto_accepted": accepted}

    async def _detect_rooms(self) -> dict:
        boundaries = _get(self.ctx.spatial_document, "room_boundaries", default=[])
        self.ctx.room_boundaries = list(boundaries) if isinstance(boundaries, (list, tuple, set)) else []
        return {"room_boundaries": len(self.ctx.room_boundaries)}

    async def _classify_rooms(self) -> dict:
        result = await _invoke(room_classifier.classify_rooms, self.ctx.room_boundaries, self.ctx.raw_sheet)
        rooms = _as_list(result, "rooms")
        self.ctx.classified_rooms = rooms
        self.ctx.floor_area_m2 = sum(_to_float(_get(r, "area_m2", "area")) or 0.0 for r in rooms)
        return {"rooms": len(rooms), "floor_area_m2": round(self.ctx.floor_area_m2, 3)}

    async def _detect_openings(self) -> dict:
        wall_pairs = _get(self.ctx.spatial_document, "wall_pairs", default=[])
        result = await _invoke(
            opening_detector.detect_openings, self.ctx.raw_sheet, wall_pairs, self.ctx.classified_rooms
        )
        self.ctx.openings = result
        self.ctx.door_count, self.ctx.window_count = _count_openings(result)
        return {"doors": self.ctx.door_count, "windows": self.ctx.window_count}

    async def _classify_mep(self) -> dict:
        result = await _invoke(mep_classifier.classify_mep_entities, self.ctx.raw_sheet, self.ctx.classified_rooms)
        self.ctx.mep_result = result
        entities = _as_list(result, "entities", "mep_entities", "items")
        self.ctx.mep_entity_count = len(entities) if entities else _count(_get(result, "entity_count"))
        return {"mep_entities": self.ctx.mep_entity_count}

    def _available_inputs(self) -> dict[str, Any]:
        c = self.ctx
        document = c.spatial_document
        return {
            "raw_sheet": c.raw_sheet,
            "unit_detection_result": c.unit_result,
            "sheet_identification": c.sheet_identification,
            "detected_storeys": c.storeys,
            "storeys": c.storeys,
            "spatial_document": document,
            "grids": _get(document, "grids", default=[]),
            "classification_results": c.classification,
            "proposals": c.proposals,
            "classified_rooms": c.classified_rooms,
            "rooms": c.classified_rooms,
            "detected_openings": c.openings,
            "openings": c.openings,
            "mep_result": c.mep_result,
            "project_id": self.status.project_id,
            "source_doc_id": self.status.source_doc_id,
        }

    async def _generate_qs_feed(self) -> dict:
        result = await _invoke_adaptive(qs_feed.generate_qs_feed, self._available_inputs())
        self.ctx.qs_result = result
        self.ctx.qs_items = _as_list(result, "measurements", "items", "qs_items", "takeoffs")
        persisted = _persist_rows(
            self.db,
            QS_TAKEOFFS_TABLE,
            [_to_plain(item) for item in self.ctx.qs_items],
            scope={"project_id": self.status.project_id, "source_doc_id": self.status.source_doc_id},
            replace_scope=True,
        )
        return {"qs_items": len(self.ctx.qs_items), "persisted": persisted}

    async def _build_structural_model(self) -> dict:
        accepted = self._accepted_objects()
        available = self._available_inputs()
        available.update(
            {
                "accepted_objects": accepted,
                "canonical_objects": accepted,
                "accepted_canonical_objects": accepted,
                "elements": accepted,
            }
        )
        model = await _invoke_adaptive(structural_feed.build_analytical_model, available)
        if model is None:
            raise ValueError("build_analytical_model returned no model")
        self.ctx.analysis_model = model
        self.ctx.structural_errors, self.ctx.structural_warnings = _structural_counts(model)

        if self.options.include_loads:
            available.update({"analysis_model": model, "model": model, "analytical_model": model})
            self.ctx.default_loads = await _invoke_adaptive(load_generator.generate_default_loads, available)

        _persist_rows(
            self.db,
            ANALYSIS_RUNS_TABLE,
            [
                {
                    "status": ANALYSIS_STATUS_BUILT,
                    "analysis_model": _jsonable(model),
                    "default_loads": _jsonable(self.ctx.default_loads),
                    "created_at": datetime.now(timezone.utc),
                }
            ],
            scope={"project_id": self.status.project_id, "source_doc_id": self.status.source_doc_id},
            payload_columns=_MODEL_COLUMNS,
        )
        self.ctx.structural_model_built = True
        return {
            "accepted_objects": len(accepted),
            "errors": self.ctx.structural_errors,
            "warnings": self.ctx.structural_warnings,
            "loads_generated": self.ctx.default_loads is not None,
        }

    def _accepted_objects(self) -> list:
        """Accepted canonical objects from the DB, falling back to this run's accepted proposals."""
        try:
            stored = _load_accepted_canonical_objects(self.db, self.status.project_id)
        except Exception as exc:  # noqa: BLE001 - table missing/unreadable is recoverable
            self.db.rollback()
            logger.warning("Pipeline %s: could not load canonical objects: %s", self.status.pipeline_id, exc)
            stored = []
        if stored:
            return stored
        fallback = [p for p in self.ctx.proposals if _is_accepted(p)]
        if fallback:
            self._warn("No accepted canonical objects stored for project — using this drawing's auto-accepted proposals")
        else:
            self._warn("No accepted objects available — structural model built from empty input")
        return fallback


# --------------------------------------------------------------------------- #
# Public entry point
# --------------------------------------------------------------------------- #
async def run_full_pipeline(
    source_doc_id: str,
    project_id: str,
    db,  # SQLAlchemy Session
    options: Optional[PipelineOptions] = None,
    file_path: Optional[str] = None,
    pipeline_id: Optional[str] = None,
) -> PipelineStatus:
    """Run the 13-step drawing intelligence pipeline for one drawing.

    Never raises (other than task cancellation): failures are recorded in the
    returned :class:`PipelineStatus`. Pass ``pipeline_id`` of a status created
    with :func:`create_pipeline_status` to make progress pollable from the
    start; otherwise a status is created here.
    """
    status = pipeline_registry.get(pipeline_id) if pipeline_id else None
    if status is None:
        status = create_pipeline_status(source_doc_id, project_id, pipeline_id)
    run = _PipelineRun(status, db, options or PipelineOptions(), file_path)
    try:
        await run.execute()
    except Exception as exc:  # noqa: BLE001 - last-resort guard, see module docstring
        logger.exception("Pipeline %s aborted unexpectedly", status.pipeline_id)
        status.warnings.append(f"Pipeline aborted unexpectedly: {type(exc).__name__}: {exc}")
    finally:
        run.finalize()
    return status
