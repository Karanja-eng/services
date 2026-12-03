"""Tests for multi_sheet_linker and pipeline_orchestrator.

Every individual pipeline step function is mocked, so no DXF is processed and
the suite runs in milliseconds. Persistence is exercised against an in-memory
SQLite database containing the three ``fundi_*`` tables.
"""

from __future__ import annotations

import asyncio
import dataclasses
import json
import sys
import uuid
from contextlib import ExitStack
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest


def _add_backend_to_path() -> None:
    for parent in Path(__file__).resolve().parents:
        for candidate in (parent / "src" / "Backend", parent / "Backend", parent):
            if (candidate / "drawing_intelligence").is_dir():
                sys.path.insert(0, str(candidate))
                return


_add_backend_to_path()

from sqlalchemy import JSON, Column, DateTime, MetaData, String, Table, create_engine, select  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from drawing_intelligence import (  # noqa: E402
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
from drawing_intelligence.multi_sheet_linker import CROSS_DISCIPLINE_WARNING, link_across_sheets  # noqa: E402
from drawing_intelligence.pipeline_orchestrator import (  # noqa: E402
    PipelineOptions,
    PipelineStep,
    pipeline_registry,
    run_full_pipeline,
)

# --------------------------------------------------------------------------- #
# Linker helpers
# --------------------------------------------------------------------------- #
STOREYS = [
    SimpleNamespace(name="Ground", elevation_m=0.0),
    SimpleNamespace(name="First", elevation_m=3.2),
]


def proposal(pid, element_type, x=None, y=None, confidence=0.8, grid_ref=None):
    return SimpleNamespace(
        proposal_id=pid,
        element_type=element_type,
        grid_ref=grid_ref,
        confidence=confidence,
        position_m={"x": x, "y": y} if x is not None else None,
    )


def ident(discipline="structural", storey="Ground"):
    return SimpleNamespace(discipline=discipline, storey=storey)


# --------------------------------------------------------------------------- #
# 1-3: multi_sheet_linker
# --------------------------------------------------------------------------- #
def test_same_grid_ref_on_two_sheets_gives_one_link():
    links = link_across_sheets(
        proposals_by_sheet={
            "S-100": [proposal("p1", "column", 5.0, 3.0, 0.80, grid_ref="B3")],
            "S-101": [proposal("p2", "column", 5.0, 3.0, 0.92, grid_ref="b3")],
        },
        sheet_identifications={"S-100": ident(storey="Ground"), "S-101": ident(storey="First")},
        detected_storeys=STOREYS,
        detected_grids=[],
    )

    assert len(links) == 1
    link = links[0]
    assert link.element_type == "column"
    assert link.grid_ref == "B3"
    assert link.canonical_id == str(uuid.uuid5(uuid.NAMESPACE_DNS, "column:B3"))
    assert link.link_confidence == pytest.approx(0.90)
    assert link.primary_sheet_id == "S-101"  # highest confidence
    assert link.storey_range == ["Ground", "First"]
    assert {a.sheet_id for a in link.sheet_appearances} == {"S-100", "S-101"}
    assert link.warnings == []

    # Deterministic: the same input yields the same canonical id.
    again = link_across_sheets(
        {"S-100": [proposal("p1", "column", grid_ref="B3")], "S-101": [proposal("p2", "column", grid_ref="B3")]},
        {"S-100": ident(), "S-101": ident(storey="First")},
        STOREYS,
        [],
    )
    assert again[0].canonical_id == link.canonical_id


def test_elements_within_40mm_on_different_storeys_are_linked():
    sheets = {
        "A-100": [proposal("c1", "column", 5.000, 3.000, 0.75)],
        "A-101": [proposal("c2", "column", 5.040, 3.000, 0.85)],
    }
    idents = {"A-100": ident("structural", "Ground"), "A-101": ident("structural", "First")}

    links = link_across_sheets(sheets, idents, STOREYS, [], position_tolerance_m=0.050)

    assert len(links) == 1
    link = links[0]
    assert link.link_confidence == pytest.approx(0.70)
    assert uuid.UUID(link.canonical_id).version == 4
    assert link.primary_sheet_id == "A-101"
    assert link.storey_range == ["Ground", "First"]

    # Outside the tolerance (60mm) the columns are different elements.
    sheets["A-101"] = [proposal("c2", "column", 5.060, 3.000, 0.85)]
    assert link_across_sheets(sheets, idents, STOREYS, []) == []


def test_different_element_types_at_same_position_are_not_linked():
    links = link_across_sheets(
        proposals_by_sheet={
            "S-100": [proposal("c1", "column", 5.0, 3.0)],
            "S-101": [proposal("b1", "beam", 5.0, 3.0), proposal("w1", "wall", 5.0, 3.0)],
        },
        sheet_identifications={"S-100": ident(storey="Ground"), "S-101": ident(storey="First")},
        detected_storeys=STOREYS,
        detected_grids=[],
    )
    assert links == []


# Extra linker coverage (beyond the required eight).
def test_beams_link_only_within_the_same_storey():
    idents = {"S-100": ident(storey="Ground"), "S-101": ident(storey="First"), "S-102": ident(storey="Ground")}
    links = link_across_sheets(
        {
            "S-100": [proposal("b1", "beam", 2.0, 2.0)],
            "S-101": [proposal("b2", "beam", 2.0, 2.0)],  # other storey: must not link
            "S-102": [proposal("b3", "beam", 2.01, 2.0)],  # same storey: links to b1
        },
        idents,
        STOREYS,
        [],
    )
    assert len(links) == 1
    assert {a.proposal_id for a in links[0].sheet_appearances} == {"b1", "b3"}


def test_cross_discipline_match_is_warned_or_forbidden():
    args = (
        {"A-100": [proposal("c1", "column", 1.0, 1.0)], "S-101": [proposal("c2", "column", 1.0, 1.0)]},
        {"A-100": ident("architectural", "Ground"), "S-101": ident("structural", "First")},
        STOREYS,
        [],
    )
    (link,) = link_across_sheets(*args)
    assert CROSS_DISCIPLINE_WARNING in link.warnings
    assert link.link_confidence < 0.70
    assert link_across_sheets(*args, allow_cross_discipline=False) == []


def test_position_link_reports_grid_ref_from_detected_grids():
    grids = [
        SimpleNamespace(label="B", orientation="vertical", position_m=5.0),
        SimpleNamespace(label="3", orientation="horizontal", position_m=3.0),
    ]
    (link,) = link_across_sheets(
        {"S-100": [proposal("c1", "column", 5.01, 3.0)], "S-101": [proposal("c2", "column", 5.0, 3.0)]},
        {"S-100": ident(storey="Ground"), "S-101": ident(storey="First")},
        STOREYS,
        grids,
    )
    assert link.grid_ref == "B3"


# --------------------------------------------------------------------------- #
# Pipeline fixtures
# --------------------------------------------------------------------------- #
def _make_session():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    meta = MetaData()
    Table(
        "fundi_qs_takeoffs", meta,
        Column("id", String, primary_key=True), Column("project_id", String), Column("source_doc_id", String),
        Column("payload", JSON), Column("created_at", DateTime),
    )
    Table(
        "fundi_analysis_runs", meta,
        Column("id", String, primary_key=True), Column("project_id", String), Column("source_doc_id", String),
        Column("status", String), Column("model_json", JSON), Column("created_at", DateTime),
    )
    Table(
        "fundi_canonical_objects", meta,
        Column("id", String, primary_key=True), Column("project_id", String), Column("status", String),
        Column("payload", JSON),
    )
    meta.create_all(engine)
    return sessionmaker(bind=engine)(), meta


@pytest.fixture
def db():
    session, meta = _make_session()
    session.meta = meta
    yield session
    session.close()


@pytest.fixture(autouse=True)
def _clean_registry():
    pipeline_registry.clear()
    yield
    pipeline_registry.clear()


DEFAULT_PROPOSALS = [
    proposal("p-col", "column", confidence=0.90),
    proposal("p-beam", "beam", confidence=0.60),
    proposal("p-fnd", "foundation", confidence=0.95),
]


@pytest.fixture
def steps():
    """Patch every module-level step function; yields ``{name: mock}``."""
    spatial_doc = SimpleNamespace(
        wall_pairs=["w1", "w2"], columns=["c1"], grids=["g1"], room_boundaries=["r1", "r2", "r3"]
    )
    specs = {
        "ingest_drawing": (ingestion, ("raw-sheet", 120)),
        "detect_units": (units, SimpleNamespace(unit="mm")),
        "identify_sheet": (
            sheet_identifier,
            SimpleNamespace(discipline="structural", scale="1:100", drawing_number="S-101"),
        ),
        "detect_storeys": (storey_detector, [SimpleNamespace(name="Ground"), SimpleNamespace(name="First")]),
        "interpret_spatial": (spatial, spatial_doc),
        "classify_sheet": (classifier, ["classified"] * 4),
        "generate_proposals": (structural_proposals, list(DEFAULT_PROPOSALS)),
        "classify_rooms": (
            room_classifier,
            [SimpleNamespace(area_m2=12.5), SimpleNamespace(area_m2=20.0), SimpleNamespace(area_m2=7.5)],
        ),
        "detect_openings": (
            opening_detector,
            [SimpleNamespace(opening_type="door"), SimpleNamespace(opening_type="door"),
             SimpleNamespace(opening_type="window")],
        ),
        "classify_mep_entities": (mep_classifier, ["m1", "m2"]),
        "generate_qs_feed": (qs_feed, [{"item": "concrete", "quantity": 3.2, "unit": "m3"}]),
        "build_analytical_model": (
            structural_feed,
            SimpleNamespace(nodes=4, errors=[], warnings=["unrestrained node"]),
        ),
        "generate_default_loads": (load_generator, {"dead_kn_m2": 1.5}),
    }
    mocks = {}
    with ExitStack() as stack:
        for name, (module, return_value) in specs.items():
            mocks[name] = stack.enter_context(patch.object(module, name, MagicMock(return_value=return_value)))
        mocks["_spatial_doc"] = spatial_doc
        yield mocks


def run(db, **kwargs):
    options = kwargs.pop("options", None)
    return asyncio.run(
        run_full_pipeline("doc-1", str(uuid.uuid4()), db, options=options, file_path="/tmp/plan.dxf", **kwargs)
    )


# --------------------------------------------------------------------------- #
# 4-8: pipeline_orchestrator
# --------------------------------------------------------------------------- #
def test_pipeline_runs_all_13_steps_calling_each_module_function_once(db, steps):
    status = run(db)

    for name, mock in steps.items():
        if name.startswith("_"):
            continue
        mock.assert_called_once()

    steps["ingest_drawing"].assert_called_once_with("/tmp/plan.dxf")
    assert [r.step for r in status.step_results] == list(PipelineStep)
    assert len(status.step_results) == 13
    assert all(r.success for r in status.step_results)
    assert status.steps_completed == list(PipelineStep)
    assert status.steps_failed == []
    assert status.is_complete and status.current_step is None
    assert status.completed_at and status.total_time_s is not None

    summary = status.result_summary
    assert summary == {
        **summary,
        "entity_count": 120,
        "discipline": "structural",
        "storey_count": 2,
        "proposal_count": 3,
        "auto_accepted": 1,  # column 0.90; beam below 0.75; foundation never
        "room_count": 3,
        "door_count": 2,
        "window_count": 1,
        "mep_entity_count": 2,
        "qs_item_count": 1,
        "structural_model_built": True,
        "structural_errors": 0,
        "structural_warnings": 1,
    }

    # Persistence: QS takeoffs and the analysis run (status built_not_run).
    meta = db.meta
    assert len(db.execute(select(meta.tables["fundi_qs_takeoffs"])).all()) == 1
    (run_row,) = db.execute(select(meta.tables["fundi_analysis_runs"])).all()
    assert run_row._mapping["status"] == "built_not_run"
    assert run_row._mapping["project_id"] == status.project_id


def test_step_5_failure_does_not_stop_pipeline(db, steps):
    steps["interpret_spatial"].side_effect = RuntimeError("boom")

    status = run(db)

    steps["classify_sheet"].assert_called_once()
    # Step 6 received an empty default spatial document rather than the failed output.
    spatial_arg = steps["classify_sheet"].call_args.args[1]
    assert spatial_arg.wall_pairs == [] and spatial_arg.room_boundaries == []
    assert "Previous step interpret_spatial failed — results may be incomplete" in status.warnings
    assert PipelineStep.GENERATE_PROPOSALS in status.steps_completed
    assert status.is_complete


def test_steps_failed_records_step_and_error_message(db, steps):
    steps["interpret_spatial"].side_effect = RuntimeError("boom")

    status = run(db)

    assert status.steps_failed == [("interpret_spatial", "RuntimeError: boom")]
    failed = next(r for r in status.step_results if r.step is PipelineStep.INTERPRET_SPATIAL)
    assert failed.success is False and failed.error == "RuntimeError: boom"
    assert PipelineStep.INTERPRET_SPATIAL not in status.steps_completed
    assert len(status.steps_completed) == 12


def test_auto_accept_threshold_is_respected_and_foundations_never_accepted(db, steps):
    column = proposal("p-col", "column", confidence=0.85)
    below = proposal("p-beam", "beam", confidence=0.79)
    foundation = proposal("p-fnd", "foundation", confidence=0.99)
    steps["generate_proposals"].return_value = [column, below, foundation]

    status = run(db, options=PipelineOptions(auto_accept_threshold=0.80))

    assert column.status == "accepted"
    assert not hasattr(below, "status")
    assert not hasattr(foundation, "status")
    assert status.result_summary["auto_accepted"] == 1
    assert status.result_summary["proposal_count"] == 3


def test_pipeline_status_is_json_serialisable(db, steps):
    steps["detect_units"].side_effect = ValueError("no units")  # exercise the tuple/error paths too

    status = run(db, options=PipelineOptions(skip_mep=True))

    payload = json.loads(json.dumps(status.to_dict()))
    assert payload["steps_failed"] == [["detect_units", "ValueError: no units"]]
    assert payload["step_results"][0]["step"] == "ingest"
    assert payload["is_complete"] is True
    # The raw dataclass (str-mixin enums, tuples) also serialises.
    json.dumps(dataclasses.asdict(status))
    skipped = next(r for r in status.step_results if r.step is PipelineStep.CLASSIFY_MEP)
    assert skipped.output_summary == {"skipped": True}
    steps["classify_mep_entities"].assert_not_called()
