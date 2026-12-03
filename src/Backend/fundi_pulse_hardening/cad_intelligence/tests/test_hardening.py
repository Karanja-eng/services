"""Security and reliability tests for the Pulse hardening layers."""

import io
import json
import logging
import secrets
import time
from datetime import datetime, timedelta, timezone

import jwt
import pytest
from fastapi import APIRouter, File, UploadFile
from fastapi.testclient import TestClient

from cad_intelligence.api.logging_config import JsonFormatter
from cad_intelligence.api.main import create_app
from cad_intelligence.api.middleware import file_validator
from cad_intelligence.api.middleware.rate_limiter import RateLimiter, limiter

BASE = "/api/cad-intelligence"
VALID_DXF = b"  0\r\nSECTION\r\n  2\r\nHEADER\r\n  0\r\nENDSEC\r\n  0\r\nEOF\r\n"


def make_router() -> APIRouter:
    router = APIRouter()

    @router.post("/upload")
    async def upload(file: UploadFile = File(...)):
        return {"filename": file.filename, "size": len(await file.read())}

    @router.get("/result/{job_id}")
    async def result(job_id: str):
        return {"job_id": job_id}

    return router


@pytest.fixture
def secrets_env(monkeypatch, tmp_path):
    values = {name: secrets.token_hex(32) for name in ("key_a", "key_b", "jwt", "internal")}
    monkeypatch.setenv("FUNDI_PULSE_API_KEYS", f"{values['key_a']},{values['key_b']}")
    monkeypatch.setenv("SECRET_KEY", values["jwt"])
    monkeypatch.setenv("INTERNAL_TOKEN", values["internal"])
    monkeypatch.setenv("PULSE_TMP_DIR", str(tmp_path))
    monkeypatch.setenv("PULSE_PIPELINE_MODULE", "json")  # any importable module
    monkeypatch.delenv("JWT_ALGORITHM", raising=False)
    limiter.reset()
    yield values
    limiter.reset()


@pytest.fixture
def client(secrets_env):
    with TestClient(create_app(router=make_router())) as test_client:
        yield test_client


def key(values, name="key_a"):
    return {"X-Fundi-Key": values[name]}


def upload(client, headers, content=VALID_DXF, name="plan.dxf"):
    return client.post(f"{BASE}/upload", headers=headers, files={"file": (name, io.BytesIO(content))})


def token(secret, **claims):
    claims.setdefault("exp", datetime.now(timezone.utc) + timedelta(minutes=5))
    return {"Authorization": f"Bearer {jwt.encode(claims, secret, algorithm='HS256')}"}


# --- auth ---

def test_no_auth_returns_401(client):
    response = client.get(f"{BASE}/result/abc")
    assert response.status_code == 401
    assert "WWW-Authenticate" in response.headers


def test_valid_api_key_passes(client, secrets_env):
    assert client.get(f"{BASE}/result/abc", headers=key(secrets_env)).status_code == 200


def test_invalid_api_key_returns_401(client):
    assert client.get(f"{BASE}/result/abc", headers={"X-Fundi-Key": "wrong"}).status_code == 401


def test_internal_token_bypasses_auth(client, secrets_env):
    headers = {"X-Internal-Token": secrets_env["internal"]}
    assert client.get(f"{BASE}/result/abc", headers=headers).status_code == 200


def test_valid_jwt_passes(client, secrets_env):
    headers = token(secrets_env["jwt"], sub="user-1")
    assert client.get(f"{BASE}/result/abc", headers=headers).status_code == 200


@pytest.mark.parametrize(
    "claims",
    [
        {"sub": "u", "exp": datetime(2000, 1, 1, tzinfo=timezone.utc)},
        {"sub": "u", "type": "refresh"},
        {},
    ],
)
def test_unacceptable_jwt_rejected(client, secrets_env, claims):
    headers = token(secrets_env["jwt"], **claims)
    assert client.get(f"{BASE}/result/abc", headers=headers).status_code == 401


def test_unset_secrets_never_match(client, monkeypatch):
    monkeypatch.setenv("INTERNAL_TOKEN", "")
    monkeypatch.setenv("FUNDI_PULSE_API_KEYS", "")
    headers = {"X-Internal-Token": "", "X-Fundi-Key": ""}
    assert client.get(f"{BASE}/result/abc", headers=headers).status_code == 401


def test_health_no_auth_required(client):
    assert client.get(f"{BASE}/health").status_code == 200


# --- rate limiting ---

def test_upload_rate_limit_exceeded_returns_429(client, secrets_env):
    for _ in range(10):
        assert upload(client, key(secrets_env)).status_code == 200
    assert upload(client, key(secrets_env)).status_code == 429


def test_retry_after_header_present(client, secrets_env):
    for _ in range(10):
        upload(client, key(secrets_env))
    assert 1 <= int(upload(client, key(secrets_env)).headers["Retry-After"]) <= 3600


def test_different_identities_have_separate_limits(client, secrets_env):
    for _ in range(11):
        upload(client, key(secrets_env))
    assert upload(client, key(secrets_env, "key_b")).status_code == 200


def test_window_slides():
    now = [datetime(2026, 1, 1, tzinfo=timezone.utc)]
    local = RateLimiter(clock=lambda: now[0])
    assert local.check("a", "x", 2, 60) is None
    now[0] += timedelta(seconds=30)
    assert local.check("a", "x", 2, 60) is None
    assert local.check("a", "x", 2, 60) == 30
    now[0] += timedelta(seconds=30)
    assert local.check("a", "x", 2, 60) is None
    assert local.check("a", "x", 2, 60) == 30


# --- file validation ---

def test_valid_dxf_magic_bytes_accepted(client, secrets_env):
    response = upload(client, key(secrets_env))
    assert response.status_code == 200
    assert response.json()["size"] == len(VALID_DXF)  # file was rewound


def test_invalid_magic_bytes_rejected(client, secrets_env):
    assert upload(client, key(secrets_env), b"MZ\x90\x00not a drawing").status_code == 415


@pytest.mark.parametrize("magic", [b"AC1032", b"AC1027", b"AC1024"])
def test_dwg_magic_bytes_accepted(client, secrets_env, magic):
    assert upload(client, key(secrets_env), magic + b"\x00" * 64, "plan.dwg").status_code == 200


def test_path_traversal_filename_sanitized(client, secrets_env):
    assert file_validator.sanitize_filename("../../etc/my plan;.dxf") == "my_plan.dxf"
    assert upload(client, key(secrets_env), name="../../evil.dxf").status_code == 400


def test_long_filename_truncated():
    name = file_validator.sanitize_filename("a" * 300 + ".dxf")
    assert len(name) == 100 and name.endswith(".dxf")


def test_sanitized_name_reaches_endpoint(client, secrets_env):
    assert upload(client, key(secrets_env), name="floor plan (1).dxf").json()["filename"] == "floor_plan_1.dxf"


def test_oversized_file_rejected(client, secrets_env, monkeypatch):
    monkeypatch.setattr(file_validator, "MAX_FILE_BYTES", 16)
    assert upload(client, key(secrets_env)).status_code == 413


@pytest.mark.parametrize("chunked", [False, True])
def test_oversized_body_rejected_before_auth(secrets_env, monkeypatch, chunked):
    monkeypatch.setenv("PULSE_MAX_REQUEST_BYTES", "100")
    body = b'--b\r\nContent-Disposition: form-data; name="file"; filename="a.dxf"\r\n\r\n' + b"x" * 500 + b"\r\n--b--\r\n"
    content = iter([body[:80], body[80:]]) if chunked else body
    with TestClient(create_app(router=make_router())) as test_client:
        response = test_client.post(
            f"{BASE}/upload", content=content, headers={"Content-Type": "multipart/form-data; boundary=b"}
        )
    assert response.status_code == 413


# --- health ---

def test_health_returns_ok(client):
    body = client.get(f"{BASE}/health").json()
    assert body["status"] == "ok"
    assert body["uptime_seconds"] >= 0


def test_health_includes_active_jobs_count(client, tmp_path):
    (tmp_path / "job-1").mkdir()
    (tmp_path / "job-2").mkdir()
    checks = client.get(f"{BASE}/health").json()["checks"]
    assert checks["active_jobs"] == 2
    assert checks["oldest_job_age_minutes"] is not None


def test_health_down_when_pipeline_missing(client, monkeypatch):
    monkeypatch.setenv("PULSE_PIPELINE_MODULE", "no_such_module_xyz")
    response = client.get(f"{BASE}/health")
    assert response.status_code == 503
    assert response.json()["status"] == "down"


# --- logging and lifecycle ---

def test_request_log_is_structured_json(client, secrets_env):
    records = []

    class Capture(logging.Handler):
        def emit(self, record):
            records.append(json.loads(JsonFormatter().format(record)))

    handler = Capture()
    logging.getLogger("fundi_pulse").addHandler(handler)
    try:
        client.get(f"{BASE}/result/job-42", headers=token(secrets_env["jwt"], sub="user-7"))
    finally:
        logging.getLogger("fundi_pulse").removeHandler(handler)
    entry = records[-1]
    assert (entry["level"], entry["job_id"], entry["user_id"], entry["status_code"]) == ("INFO", "job-42", "user-7", 200)


def test_shutdown_purges_only_old_jobs(secrets_env, tmp_path):
    import os

    old, new = tmp_path / "old", tmp_path / "new"
    old.mkdir()
    new.mkdir()
    past = time.time() - 48 * 3600
    os.utime(old, (past, past))
    with TestClient(create_app(router=make_router())):
        pass
    assert not old.exists() and new.exists()
