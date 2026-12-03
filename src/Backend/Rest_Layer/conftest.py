"""Shared fixtures for the Fundi Pulse API tests.

IMPORTANT: ``cad_intelligence.api`` re-exports ``router`` and ``job_store``,
which shadow the submodules of the same name as package attributes. Tests
therefore fetch the *modules* via ``sys.modules`` (see the *_module fixtures).

``make_result()`` is the single place that knows how to build a synthetic
FundiPulseResult. Adjust its field names if your contract differs.
"""

import sys
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from cad_intelligence.api import JobStore, router
from cad_intelligence.api.router import get_job_store

BASE = "/api/cad-intelligence"
JOB_ID = "c0ffee" + "0" * 26  # 32 hex chars, like uuid4().hex

MINIMAL_DXF = (
    "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n0\nENDSEC\n"
    "0\nSECTION\n2\nENTITIES\n"
    "0\nLINE\n8\n0\n10\n0.0\n20\n0.0\n30\n0.0\n11\n1.0\n21\n1.0\n31\n0.0\n"
    "0\nENDSEC\n0\nEOF\n"
)


# -- module handles (avoid the package-attribute shadowing) -----------------
@pytest.fixture
def router_module():
    return sys.modules["cad_intelligence.api.router"]


@pytest.fixture
def js_module():
    return sys.modules["cad_intelligence.api.job_store"]


@pytest.fixture
def runner_module():
    return sys.modules["cad_intelligence.api.background_runner"]


# -- environment ------------------------------------------------------------
@pytest.fixture(autouse=True)
def work_root(tmp_path, js_module, monkeypatch):
    root = tmp_path / "fundi_pulse"
    monkeypatch.setattr(js_module, "WORK_ROOT", root)
    return root


@pytest.fixture(autouse=True)
def noop_pipeline(router_module, monkeypatch):
    """Upload tests must never run the real pipeline."""
    mock = AsyncMock(return_value=None)
    monkeypatch.setattr(router_module, "run_pipeline", mock)
    return mock


@pytest.fixture
def dxf_file(tmp_path):
    p = tmp_path / "plan.dxf"
    p.write_text(MINIMAL_DXF)
    return p


@pytest.fixture
def dxf_bytes():
    return MINIMAL_DXF.encode()


# -- app / client -----------------------------------------------------------
@pytest.fixture
def store():
    return JobStore()


@pytest.fixture
def app(store):
    application = FastAPI()
    application.include_router(router)
    application.dependency_overrides[get_job_store] = lambda: store
    return application


@pytest_asyncio.fixture
async def client(app):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        yield c


# -- synthetic pipeline result ---------------------------------------------
def make_result():
    from cad_intelligence.classifiers.sheet_classifier import SheetClassification
    from cad_intelligence.classifiers.storey_detector import StoreyStack
    from cad_intelligence.contracts.drawing_contract import Aperture, BOQItem, Room
    from cad_intelligence.mep.mep_classifier import MEPModel
    from cad_intelligence.pipeline.element_linker import CrossSheetLink
    from cad_intelligence.pipeline.orchestrator import FundiPulseResult
    from cad_intelligence.qs.boq_generator import BOQ
    from cad_intelligence.structural.model_builder import StructuralModel

    # Nested shapes whose exact classes aren't known here are plain dicts;
    # the router's accessors handle both models and dicts.
    return FundiPulseResult.model_construct(
        sheets=[
            SheetClassification.model_construct(
                index=0, sheet_type="floor_plan", confidence=0.93, storey_label="Ground Floor"
            ),
            SheetClassification.model_construct(
                index=1, sheet_type="section", confidence=0.81, storey_label=None
            ),
        ],
        storeys=StoreyStack.model_construct(
            storeys=[
                {"id": "L0", "label": "Ground Floor"},
                {"id": "L1", "label": "First Floor"},
            ]
        ),
        rooms=[
            Room.model_construct(
                id="R1", label="Living", room_type="living", area_m2=24.5,
                storey_id="L0", aperture_ids=["A1", "A2"],
            ),
            Room.model_construct(
                id="R2", label="Bedroom 1", room_type="bedroom", area_m2=12.0,
                storey_id="L1", aperture_ids=["A3"],
            ),
        ],
        apertures=[
            Aperture.model_construct(id="A1", aperture_type="door", width_m=0.9),
            Aperture.model_construct(id="A2", aperture_type="window", width_m=1.2),
            Aperture.model_construct(id="A3", aperture_type="window", width_m=1.2),
        ],
        mep=MEPModel.model_construct(
            entities=[
                {"id": "E1", "discipline": "electrical", "entity_type": "socket",
                 "layer": "E-POWR", "confidence": 0.9},
                {"id": "P1", "discipline": "plumbing", "entity_type": "wc",
                 "layer": "P-FIXT", "confidence": 0.8},
                {"id": "F1", "discipline": "fire", "entity_type": "extinguisher",
                 "layer": "F-EQPM", "confidence": 0.7},
            ]
        ),
        boq=BOQ.model_construct(
            total_kes=7_500.0,
            items=[
                BOQItem.model_construct(
                    nrm2_code="2.1.1", description="Concrete C25", unit="m3",
                    quantity=10.0, rate_kes=650.0, amount_kes=6_500.0,
                ),
                BOQItem.model_construct(
                    nrm2_code="3.4.2", description="Blockwork, 200mm", unit="m2",
                    quantity=5.0, rate_kes=200.0, amount_kes=1_000.0,
                ),
            ],
        ),
        structural=StructuralModel.model_construct(
            members=[
                {"id": "M1", "max_moment_knm": 42.5},
                {"id": "M2", "max_moment_knm": -61.0},
            ],
            nodes=[{"id": "N1"}, {"id": "N2"}, {"id": "N3"}],
            analysis_ready=True,
            max_deflection_mm=8.2,
            warnings=["Column C3 slenderness near limit"],
        ),
        links=[CrossSheetLink.model_construct(id="X1")],
    )


@pytest.fixture
def make_result_fn():
    return make_result


@pytest.fixture
def complete_job(store):
    store.create(JOB_ID, ["/tmp/x.dxf"])
    store.complete(JOB_ID, make_result())
    return JOB_ID
