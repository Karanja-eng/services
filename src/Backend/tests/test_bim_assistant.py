import asyncio
import json
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import bim_assistant
from api.services.bim_assistant import narrative_handler as nh
from api.services.bim_assistant import query_handlers as qh
from api.services.bim_assistant.intent_classifier import classify


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    qh.cache.clear()
    monkeypatch.setattr(bim_assistant, "_source_factory", None)
    for name in ("AI_MODEL_URL", "ANTHROPIC_API_KEY"):
        monkeypatch.delenv(name, raising=False)


def source(**data):
    db = AsyncMock()
    for name in ("entities", "rebar_schedule", "rooms"):
        getattr(db, name).return_value = data.get(name, [])
    db.full_boq.return_value = data.get("full_boq", {"sections": []})
    db.check_model.return_value = data.get("check_model", {})
    db.cached_boq.return_value = None
    return db


def row(i, kind="column", storey="GF", **extra):
    return {"id": f"e{i}", "entity_type": kind, "storey": storey, **extra}


def client(db):
    app = FastAPI()
    app.include_router(bim_assistant.router)
    bim_assistant.configure_model_source(lambda project_id, request: db)
    return TestClient(app)


def ask(c, question, **headers):
    return c.post("/api/bim/assistant", json={"project_id": "p1", "question": question}, headers=headers)


def test_classify_concrete_volume():
    assert classify("what is the total concrete volume").intent == "CONCRETE_VOLUME"


def test_classify_element_show():
    result = classify("show me all columns on ground floor")
    assert result.intent == "ELEMENT_SHOW"
    assert result.entities == {"element_type": "column", "storey_ref": "GF"}


def test_classify_compliance():
    assert classify("does this comply with Kenya Building Code").intent == "COMPLIANCE_CHECK"


def test_classify_narrative():
    assert classify("write me a design statement for this project").intent == "NARRATIVE"


def test_concrete_volume_sum():
    db = source(entities=[
        row(i, material_type="Reinforced Concrete", grade="C25", volume_m3=v)
        for i, v in enumerate((10, 5, 2.3))
    ])
    result = asyncio.run(qh.handle_concrete_volume("p1", {}, db))
    assert result.payload["value"] == "17.30m³"
    assert result.payload["breakdown"] == [{"grade": "C25", "volume_m3": 17.3}]


def test_element_show_ids():
    db = source(entities=[row(i) for i in range(4)] + [row(9, storey="1F"), row(10, "beam")])
    result = asyncio.run(qh.handle_element_show("p1", {"element_type": "column", "storey_ref": "GF"}, db))
    assert result.highlight_ids == ["e0", "e1", "e2", "e3"]


def test_classify_rebar():
    result = classify("how many Y16 bars")
    assert result.intent == "REBAR_QUERY"
    assert result.entities["bar_size"] == "Y16"


@pytest.mark.parametrize("question,intent,entities", [
    ("Show columns GF", "ELEMENT_SHOW", {"element_type": "column", "storey_ref": "GF"}),
    ("Rooms on GF?", "ROOM_QUERY", {"storey_ref": "GF"}),
    ("Total cost?", "COST_QUERY", {}),
    ("how many doors on first floor", "COUNT_QUERY", {"element_type": "door", "storey_ref": "1F"}),
    ("area of floor 1", "AREA_QUERY", {"storey_ref": "1F"}),
    ("what is on floor 2", "STOREY_QUERY", {"storey_ref": "2F"}),
    ("how many Y8 bars", "REBAR_QUERY", {"bar_size": "Y8"}),
    ("total concrete grade 25", "CONCRETE_VOLUME", {"grade": "C25"}),
])
def test_classify_more(question, intent, entities):
    result = classify(question)
    assert (result.intent, result.entities) == (intent, entities)


def test_every_intent_has_a_handler():
    from api.services.bim_assistant.intent_classifier import _INTENTS
    assert {name for name, _ in _INTENTS} | {"NARRATIVE"} == set(bim_assistant.HANDLER_MAP)


def test_cache_hit_and_invalidate():
    db = source(entities=[row(1)])

    async def run():
        await qh.handle_count("p1", {"element_type": "column"}, db)
        await qh.handle_count("p1", {"element_type": "column"}, db)
        assert db.entities.await_count == 1
        bim_assistant.invalidate_project("p1")
        await qh.handle_count("p1", {"element_type": "column"}, db)
        assert db.entities.await_count == 2

    asyncio.run(run())


def test_endpoint_cost():
    db = source(full_boq={"sections": [
        {"section": "Substructure", "amount_KES": 1_230_000},
        {"section": "Superstructure", "amount_KES": 3_000_000},
    ]})
    body = ask(client(db), "Total cost?").json()
    assert body["payload"]["value"] == "KES 4,230,000"


def test_unconfigured_source_is_503():
    app = FastAPI()
    app.include_router(bim_assistant.router)
    assert ask(TestClient(app), "Total cost?").status_code == 503


def events(text):
    return [json.loads(line[6:]) for line in text.splitlines() if line.startswith("data: ")]


def test_narrative_stream(monkeypatch):
    async def fake(prompt):
        yield "Hello "
        yield "world"

    monkeypatch.setattr(nh, "stream_ai_model", fake)
    response = ask(client(source()), "write me a design statement", Accept="text/event-stream")
    assert [e["type"] for e in events(response.text)] == ["chunk", "chunk", "done"]


def test_narrative_without_model_is_502():
    assert ask(client(source()), "write me a design statement").status_code == 502


def test_qwen_failure_falls_back(monkeypatch):
    async def broken(prompt, url):
        raise nh.AIModelError("down")
        yield

    async def claude(prompt):
        yield "fallback"

    monkeypatch.setenv("AI_MODEL_URL", "http://model.invalid/v1/chat/completions")
    monkeypatch.setattr(nh, "_stream_qwen", broken)
    monkeypatch.setattr(nh, "_stream_claude", claude)
    assert asyncio.run(nh.call_ai_model("q")) == "fallback"
