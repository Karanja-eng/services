"""Tests for cad_intelligence.api. The real pipeline is never executed."""

import csv
import io
import json
import threading
from datetime import timedelta
from unittest.mock import MagicMock

import pytest

from tests.conftest import BASE, JOB_ID, MINIMAL_DXF, make_result

DXF_MIME = "application/octet-stream"


def _dxf(name="plan.dxf", data=MINIMAL_DXF.encode()):
    return ("files", (name, data, DXF_MIME))


# ==========================================================================
# UPLOAD
# ==========================================================================
@pytest.mark.asyncio
async def test_upload_single_dxf(client, store):
    r = await client.post(f"{BASE}/upload", files=[_dxf()])
    assert r.status_code == 202
    body = r.json()
    assert len(body["job_id"]) == 32
    assert body["status"] == "queued"
    assert body["file_count"] == 1
    assert body["estimated_seconds"] > 0
    assert store.get(body["job_id"]).status.value == "queued"


@pytest.mark.asyncio
async def test_upload_multiple_dxf(client):
    files = [_dxf("a.dxf"), _dxf("b.dxf"), _dxf("c.dwg")]
    r = await client.post(f"{BASE}/upload", files=files)
    assert r.status_code == 202
    assert r.json()["file_count"] == 3


@pytest.mark.asyncio
async def test_upload_saves_files_to_job_dir(client, js_module):
    r = await client.post(f"{BASE}/upload", files=[_dxf("plan.dxf")])
    saved = list(js_module.job_dir(r.json()["job_id"]).iterdir())
    assert len(saved) == 1
    assert saved[0].read_text() == MINIMAL_DXF


@pytest.mark.asyncio
async def test_upload_schedules_pipeline(client, noop_pipeline):
    r = await client.post(f"{BASE}/upload", files=[_dxf()])
    noop_pipeline.assert_awaited_once()
    assert noop_pipeline.await_args.args[0] == r.json()["job_id"]


@pytest.mark.asyncio
async def test_upload_wrong_extension(client):
    r = await client.post(f"{BASE}/upload", files=[_dxf("notes.pdf")])
    assert r.status_code == 415
    assert r.json()["detail"]["code"] == "UNSUPPORTED_FILE_TYPE"


@pytest.mark.asyncio
async def test_upload_oversized(client, router_module, monkeypatch, js_module):
    monkeypatch.setattr(router_module, "MAX_FILE_BYTES", 1024)
    r = await client.post(f"{BASE}/upload", files=[_dxf("big.dxf", b"0" * 4096)])
    assert r.status_code == 413
    assert r.json()["detail"]["code"] == "FILE_TOO_LARGE"
    # partial upload is cleaned up
    assert not any(js_module.WORK_ROOT.iterdir())


@pytest.mark.asyncio
async def test_upload_job_total_too_large(client, router_module, monkeypatch):
    monkeypatch.setattr(router_module, "MAX_JOB_BYTES", 2048)
    files = [_dxf("a.dxf", b"0" * 1500), _dxf("b.dxf", b"0" * 1500)]
    r = await client.post(f"{BASE}/upload", files=files)
    assert r.status_code == 413
    assert r.json()["detail"]["code"] == "JOB_TOO_LARGE"


@pytest.mark.asyncio
async def test_upload_too_many_files(client):
    files = [_dxf(f"{i}.dxf") for i in range(6)]
    r = await client.post(f"{BASE}/upload", files=files)
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "TOO_MANY_FILES"


@pytest.mark.asyncio
async def test_upload_no_file(client):
    r = await client.post(f"{BASE}/upload")
    assert r.status_code == 422


# ==========================================================================
# STATUS
# ==========================================================================
@pytest.mark.asyncio
async def test_status_queued_immediately(client):
    job_id = (await client.post(f"{BASE}/upload", files=[_dxf()])).json()["job_id"]
    r = await client.get(f"{BASE}/status/{job_id}")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "queued"
    assert body["progress_pct"] == 0.0
    assert body["error"] is None


@pytest.mark.asyncio
async def test_status_unknown_job(client):
    r = await client.get(f"{BASE}/status/nope")
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "JOB_NOT_FOUND"


@pytest.mark.asyncio
async def test_status_reports_progress(client, store):
    store.create(JOB_ID, [])
    store.progress(JOB_ID, "rooms", 45)
    body = (await client.get(f"{BASE}/status/{JOB_ID}")).json()
    assert body["status"] == "processing"
    assert body["current_step"] == "rooms"
    assert body["progress_pct"] == 45


@pytest.mark.asyncio
async def test_status_failed_shows_short_error(client, store):
    store.create(JOB_ID, [])
    store.fail(JOB_ID, "Traceback (most recent call last):\n  File x\nValueError: bad dxf")
    body = (await client.get(f"{BASE}/status/{JOB_ID}")).json()
    assert body["status"] == "failed"
    assert body["error"] == "ValueError: bad dxf"


# ==========================================================================
# RESULT
# ==========================================================================
@pytest.mark.asyncio
async def test_result_processing_returns_425(client, store):
    store.create(JOB_ID, [])
    store.progress(JOB_ID, "mep", 65)
    r = await client.get(f"{BASE}/result/{JOB_ID}")
    assert r.status_code == 425
    assert r.json()["detail"]["code"] == "JOB_NOT_READY"
    assert r.headers["retry-after"] == "2"


@pytest.mark.asyncio
async def test_result_unknown(client):
    assert (await client.get(f"{BASE}/result/nope")).status_code == 404


@pytest.mark.asyncio
async def test_result_failed_returns_500(client, store):
    store.create(JOB_ID, [])
    store.fail(JOB_ID, "RuntimeError: boom")
    r = await client.get(f"{BASE}/result/{JOB_ID}")
    assert r.status_code == 500
    assert r.json()["detail"]["code"] == "PIPELINE_ERROR"


@pytest.mark.asyncio
@pytest.mark.filterwarnings("ignore::UserWarning")
async def test_result_complete_shape(client, complete_job):
    from cad_intelligence.pipeline.orchestrator import FundiPulseResult

    r = await client.get(f"{BASE}/result/{complete_job}")
    assert r.status_code == 200
    assert set(r.json()) == set(FundiPulseResult.model_fields)


@pytest.mark.asyncio
async def test_data_endpoints_425_while_processing(client, store):
    store.create(JOB_ID, [])
    for path in ("sheets", "rooms", "mep", "boq", "boq/{}/export", "structural", "apertures", "links"):
        url = f"{BASE}/{path.format(JOB_ID)}" if "{}" in path else f"{BASE}/{path}/{JOB_ID}"
        assert (await client.get(url)).status_code == 425, path


# ==========================================================================
# ENDPOINTS
# ==========================================================================
@pytest.mark.asyncio
async def test_sheets_endpoint(client, complete_job):
    r = await client.get(f"{BASE}/sheets/{complete_job}")
    assert r.status_code == 200
    sheets = r.json()["sheets"]
    assert [s["index"] for s in sheets] == [0, 1]
    assert sheets[0] == {
        "index": 0, "sheet_type": "floor_plan", "confidence": 0.93,
        "storey_label": "Ground Floor",
    }
    assert sheets[1]["storey_label"] is None


@pytest.mark.asyncio
async def test_rooms_endpoint(client, complete_job):
    r = await client.get(f"{BASE}/rooms/{complete_job}")
    assert r.status_code == 200
    body = r.json()
    assert body["storey_id"] is None
    rooms = {room["id"]: room for room in body["rooms"]}
    assert set(rooms) == {"R1", "R2"}
    assert rooms["R1"]["aperture_count"] == 2
    assert rooms["R1"]["area_m2"] == 24.5


@pytest.mark.asyncio
async def test_rooms_by_storey(client, complete_job):
    r = await client.get(f"{BASE}/rooms/{complete_job}/L1")
    assert r.status_code == 200
    body = r.json()
    assert body["storey_id"] == "L1"
    assert [room["id"] for room in body["rooms"]] == ["R2"]


@pytest.mark.asyncio
async def test_rooms_unknown_storey(client, complete_job):
    r = await client.get(f"{BASE}/rooms/{complete_job}/L99")
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "STOREY_NOT_FOUND"


@pytest.mark.asyncio
@pytest.mark.filterwarnings("ignore::UserWarning")
async def test_apertures_endpoint(client, complete_job):
    r = await client.get(f"{BASE}/apertures/{complete_job}")
    assert r.status_code == 200
    assert len(r.json()) == 3


@pytest.mark.asyncio
async def test_mep_endpoint(client, complete_job):
    r = await client.get(f"{BASE}/mep/{complete_job}")
    assert r.status_code == 200
    body = r.json()
    assert (body["electrical_count"], body["plumbing_count"]) == (1, 1)
    assert (body["mechanical_count"], body["fire_count"]) == (0, 1)
    assert {e["id"] for e in body["entities"]} == {"E1", "P1", "F1"}


@pytest.mark.asyncio
async def test_boq_endpoint(client, complete_job):
    r = await client.get(f"{BASE}/boq/{complete_job}")
    assert r.status_code == 200
    body = r.json()
    assert body["item_count"] == 2
    assert body["total_kes"] == 7_500.0
    assert body["items"][0]["nrm2_code"] == "2.1.1"


@pytest.mark.asyncio
async def test_boq_csv_export_headers(client, complete_job):
    r = await client.get(f"{BASE}/boq/{complete_job}/export")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/csv")
    assert (
        r.headers["content-disposition"]
        == f"attachment; filename=boq_{complete_job}.csv"
    )


@pytest.mark.asyncio
async def test_boq_csv_export_content(client, complete_job):
    r = await client.get(f"{BASE}/boq/{complete_job}/export")
    rows = list(csv.reader(io.StringIO(r.text)))
    assert rows[0] == [
        "nrm2_code", "description", "unit", "quantity", "rate_kes", "amount_kes",
    ]
    assert len(rows) == 3
    assert rows[1][:3] == ["2.1.1", "Concrete C25", "m3"]
    assert rows[2][1] == "Blockwork, 200mm"  # comma properly quoted


@pytest.mark.asyncio
async def test_structural_endpoint(client, complete_job):
    r = await client.get(f"{BASE}/structural/{complete_job}")
    assert r.status_code == 200
    body = r.json()
    assert body["member_count"] == 2
    assert body["node_count"] == 3
    assert body["analysis_ready"] is True
    assert body["max_deflection_mm"] == 8.2
    assert body["warnings"] == ["Column C3 slenderness near limit"]


@pytest.mark.asyncio
@pytest.mark.filterwarnings("ignore::UserWarning")
async def test_links_endpoint(client, complete_job):
    r = await client.get(f"{BASE}/links/{complete_job}")
    assert r.status_code == 200
    assert len(r.json()) == 1


@pytest.mark.asyncio
async def test_delete_job(client, store, js_module):
    job_id = (await client.post(f"{BASE}/upload", files=[_dxf()])).json()["job_id"]
    assert js_module.job_dir(job_id).exists()

    r = await client.delete(f"{BASE}/job/{job_id}")
    assert r.status_code == 200
    assert r.json() == {"deleted": True}
    assert not js_module.job_dir(job_id).exists()
    assert (await client.get(f"{BASE}/status/{job_id}")).status_code == 404


@pytest.mark.asyncio
async def test_delete_unknown_job(client):
    assert (await client.delete(f"{BASE}/job/nope")).status_code == 404


@pytest.mark.asyncio
async def test_jobs_list_admin(client, store):
    store.create("a" * 32, [])
    store.create("b" * 32, [])
    store.fail("b" * 32, "RuntimeError: x")
    r = await client.get(f"{BASE}/jobs")
    assert r.status_code == 200
    body = r.json()
    assert [j["job_id"] for j in body] == ["a" * 32, "b" * 32]
    assert [j["status"] for j in body] == ["queued", "failed"]


@pytest.mark.asyncio
async def test_jobs_list_requires_token_when_configured(client, monkeypatch):
    monkeypatch.setenv("FUNDI_PULSE_ADMIN_TOKEN", "s3cret")
    assert (await client.get(f"{BASE}/jobs")).status_code == 403
    bad = await client.get(f"{BASE}/jobs", headers={"X-Admin-Token": "wrong"})
    assert bad.status_code == 403
    ok = await client.get(f"{BASE}/jobs", headers={"X-Admin-Token": "s3cret"})
    assert ok.status_code == 200


# ==========================================================================
# BACKGROUND RUNNER (fake orchestrator)
# ==========================================================================
class FakeOrchestrator:
    def __init__(self, fail_at=None):
        self.fail_at = fail_at
        self.stages: list[str] = []

    def run_stage(self, step, file_paths, ctx):
        self.stages.append(step)
        if step == self.fail_at:
            raise RuntimeError(f"boom in {step}")

    def run(self, file_paths, ctx):
        return make_result()


@pytest.mark.asyncio
@pytest.mark.filterwarnings("ignore::UserWarning")
async def test_runner_success(store, runner_module, js_module, monkeypatch):
    orch = FakeOrchestrator()
    monkeypatch.setattr(runner_module, "_build_orchestrator", lambda cfg: orch)
    store.create(JOB_ID, ["/tmp/x.dxf"])

    seen: list[tuple[str, float]] = []
    original = store.progress

    def spy(job_id, step, pct):
        seen.append((step, pct))
        original(job_id, step, pct)

    monkeypatch.setattr(store, "progress", spy)

    await runner_module.run_pipeline(JOB_ID, ["/tmp/x.dxf"], store, MagicMock())

    job = store.get(JOB_ID)
    assert job.status.value == "complete"
    assert job.progress_pct == 100.0
    assert job.result is not None and job.completed_at is not None
    assert seen == list(runner_module.STEPS)
    assert orch.stages == [s for s, _ in runner_module.STEPS if s != "serializing"]

    out = js_module.job_dir(JOB_ID) / "result.json"
    assert out.exists()
    assert "rooms" in json.loads(out.read_text())


@pytest.mark.asyncio
async def test_runner_failure_records_traceback(store, runner_module, monkeypatch):
    monkeypatch.setattr(
        runner_module, "_build_orchestrator", lambda cfg: FakeOrchestrator(fail_at="mep")
    )
    store.create(JOB_ID, [])

    await runner_module.run_pipeline(JOB_ID, [], store, MagicMock())

    job = store.get(JOB_ID)
    assert job.status.value == "failed"
    assert "Traceback" in job.error and "boom in mep" in job.error
    assert job.current_step == "mep"


@pytest.mark.asyncio
async def test_runner_survives_job_deleted_mid_run(store, runner_module, monkeypatch):
    class DeletingOrch(FakeOrchestrator):
        def run_stage(self, step, file_paths, ctx):
            store.delete(JOB_ID)

    monkeypatch.setattr(runner_module, "_build_orchestrator", lambda cfg: DeletingOrch())
    store.create(JOB_ID, [])
    await runner_module.run_pipeline(JOB_ID, [], store, MagicMock())  # must not raise
    with pytest.raises(KeyError):
        store.get(JOB_ID)


# ==========================================================================
# JOB STORE
# ==========================================================================
def test_store_get_missing_raises_keyerror(store):
    with pytest.raises(KeyError):
        store.get("missing")


def test_store_lifecycle(store):
    job = store.create("j1", ["a.dxf"])
    assert job.status.value == "queued"
    store.progress("j1", "rooms", 45)
    assert store.get("j1").status.value == "processing"
    store.complete("j1", make_result())
    done = store.get("j1")
    assert done.status.value == "complete" and done.progress_pct == 100.0
    store.progress("j1", "late", 10)  # ignored after terminal state
    assert store.get("j1").current_step == "complete"
    assert store.delete("j1") is True
    assert store.delete("j1") is False


def test_store_purge_older_than(store):
    store.create("old", [])
    store.create("new", [])
    store._store["old"].created_at -= timedelta(hours=30)
    assert store.purge_older_than(24) == ["old"]
    assert [j.job_id for j in store.list_all()] == ["new"]


def test_store_thread_safety(store):
    for i in range(50):
        store.create(f"j{i}", [])

    def hammer(i):
        for pct in range(0, 101, 10):
            store.progress(f"j{i}", "step", pct)

    threads = [threading.Thread(target=hammer, args=(i,)) for i in range(50)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert all(j.progress_pct == 100 for j in store.list_all())
