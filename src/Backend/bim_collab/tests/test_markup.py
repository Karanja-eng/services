import re

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bim_collab import Member, MarkupNotifier, MarkupStore, install

H = {"X-User-Name": "joseph"}


def anchor(d):
    m = re.match(r"^\s*M\s*(-?[\d.]+)[ ,]\s*(-?[\d.]+)", d)
    return float(m.group(1)), float(m.group(2))


class Sink:
    def __init__(self):
        self.sent = []

    async def push(self, member, title, body):
        self.sent.append((member.user, title, body))


@pytest.fixture
def env():
    sink = Sink()
    members = [Member("joseph", push_token="t1"), Member("wanjiru", push_token="t2"), Member("otieno", email="o@x.ke")]
    app = FastAPI()
    notifier = MarkupNotifier(members=lambda pid: members, push=sink.push)
    install(app, store=MarkupStore(), notifier=notifier)
    return TestClient(app), sink


def pin(**kw):
    return {"project_id": "p1", "view_id": "floor-1", "type": "pin",
            "geometry": "M100 200", "text": "Lap length?", **kw}


def test_pin_at_100_200_stored_with_view_and_point(env):
    c, _ = env
    r = c.post("/api/bim/markup", json=pin(), headers=H)
    assert r.status_code == 201
    got = c.get("/api/bim/markup", params={"view_id": "floor-1"}, headers=H).json()
    assert len(got) == 1
    assert got[0]["view_id"] == "floor-1" and got[0]["type"] == "pin"
    assert anchor(got[0]["geometry"]) == (100.0, 200.0)
    assert got[0]["author"] == "joseph" and got[0]["resolved"] is False
    assert c.get("/api/bim/markup", params={"view_id": "other"}, headers=H).json() == []


def test_author_comes_from_auth_not_body(env):
    c, _ = env
    r = c.post("/api/bim/markup", json=pin(author="spoof"), headers=H)
    assert r.json()["author"] == "joseph"


def test_resolve_sets_flag_and_is_idempotent(env):
    c, _ = env
    mid = c.post("/api/bim/markup", json=pin(), headers=H).json()["id"]
    r = c.patch(f"/api/bim/markup/{mid}/resolve", headers={"X-User-Name": "wanjiru"})
    assert r.status_code == 200 and r.json()["resolved"] is True and r.json()["resolved_by"] == "wanjiru"
    assert c.patch(f"/api/bim/markup/{mid}/resolve", headers=H).json()["resolved_by"] == "wanjiru"
    assert c.patch("/api/bim/markup/nope1234/resolve", headers=H).status_code == 404


def test_idempotent_replay_does_not_duplicate_or_rebroadcast(env):
    c, sink = env
    body = pin(id="offline-abc12345")
    with c.websocket_connect("/ws/bim/p1") as ws:
        assert c.post("/api/bim/markup", json=body, headers=H).status_code == 201
        assert ws.receive_json()["event"] == "markup_added"
        assert c.post("/api/bim/markup", json=body, headers=H).status_code == 200
        ws.send_text("ping")
        assert ws.receive_text() == "pong"          # nothing else queued before pong
    assert len(c.get("/api/bim/markup", params={"view_id": "floor-1"}, headers=H).json()) == 1
    assert len(sink.sent) == 1                       # replay did not re-notify (wanjiru only; author skipped)


def test_websocket_room_fanout_and_isolation(env):
    c, _ = env
    with c.websocket_connect("/ws/bim/p1") as a, c.websocket_connect("/ws/bim/p1") as b, \
            c.websocket_connect("/ws/bim/p2") as other:
        mid = c.post("/api/bim/markup", json=pin(), headers=H).json()["id"]
        for ws in (a, b):
            ev = ws.receive_json()
            assert ev["event"] == "markup_added" and ev["markup"]["id"] == mid
        c.patch(f"/api/bim/markup/{mid}/resolve", headers=H)
        assert a.receive_json()["event"] == "markup_resolved"
        assert b.receive_json()["markup"]["resolved"] is True
        c.delete(f"/api/bim/markup/{mid}", headers=H)
        assert a.receive_json() == {"event": "markup_deleted", "id": mid, "view_id": "floor-1"}
        other.send_text("ping")
        assert other.receive_text() == "pong"       # p2 saw none of p1's events


@pytest.mark.parametrize("patch", [
    {"geometry": "M0 0 <script>"}, {"text": " "}, {"colour": "red"}, {"type": "circle"},
    {"type": "stamp", "text": "LGTM"},
])
def test_validation_rejects_bad_input(env, patch):
    c, _ = env
    assert c.post("/api/bim/markup", json={**pin(), **patch}, headers=H).status_code == 422


def test_stamp_and_arrow_ok(env):
    c, _ = env
    assert c.post("/api/bim/markup", json=pin(type="stamp", text="APPROVED"), headers=H).status_code == 201
    assert c.post("/api/bim/markup", json=pin(type="arrow", geometry="M1 2 L30 40", text=None), headers=H).status_code == 201


def test_requires_auth(env):
    c, _ = env
    assert c.post("/api/bim/markup", json=pin()).status_code == 401


def test_notification_skips_author_prefers_push_then_email(env):
    c, sink = env
    c.post("/api/bim/markup", json=pin(), headers=H)
    assert [u for u, *_ in sink.sent] == ["wanjiru"]   # joseph = author; otieno has no push + no email sender
