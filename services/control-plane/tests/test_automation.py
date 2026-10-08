"""Scheduled jobs: validation, the API, due-job running, approvals and backup checks."""

import asyncio
import gzip
import os
import time
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select

from app.db.models.approval import ApprovalRequest
from app.db.models.scheduled_job import JobRun, ScheduledJob
from app.services import approval_service, event_bus, operations, scheduler_service
from app.services.scheduler_service import JobError
from tests.factories import make_application
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


@pytest.fixture()
def events():
    seen = []

    def handler(session, event, payload):
        seen.append((event, payload))

    event_bus.subscribe(handler)
    yield seen
    event_bus.unsubscribe(handler)


@pytest.fixture()
def executed(monkeypatch):
    calls = []

    async def fake_execute(db, action, application, payload, *, actor_id, spawn):
        calls.append((action, payload))
        return {"started": action}

    monkeypatch.setattr(operations, "execute", fake_execute)
    return calls


def _job(db_session, **overrides) -> ScheduledJob:
    application = overrides.pop("application", None)
    job = ScheduledJob(
        name="nightly",
        job_type="scale",
        application_id=application.id if application else None,
        params={"desired_replicas": 1},
        cron="0 2 * * *",
        timezone="UTC",
        enabled=True,
    )
    for key, value in overrides.items():
        setattr(job, key, value)
    job.next_run_at = overrides.get("next_run_at", scheduler_service.compute_next_run(job))
    db_session.add(job)
    db_session.flush()
    return job


def _run(db_session, job):
    async def go():
        return await scheduler_service.run_job_now(
            db_session, job, triggered_by="test", spawn=lambda *a: None
        )

    return asyncio.run(go())


# --- validation ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("job_type", "has_app", "params", "cron", "tz"),
    [
        ("nonsense", True, {}, "0 2 * * *", "UTC"),
        ("deploy", False, {}, "0 2 * * *", "UTC"),
        ("backup_check", True, {"directory": "/x"}, "0 2 * * *", "UTC"),
        ("scale", True, {}, "0 2 * * *", "UTC"),
        ("scale", True, {"desired_replicas": 0}, "0 2 * * *", "UTC"),
        ("deploy", True, {}, "not a cron", "UTC"),
        ("deploy", True, {}, "0 2 * * *", "Mars/Olympus"),
        ("backup_check", False, {}, "0 2 * * *", "UTC"),
    ],
)
def test_bad_jobs_are_rejected(db_session, job_type, has_app, params, cron, tz):
    application_id = make_application(db_session).id if has_app else None
    with pytest.raises(JobError):
        scheduler_service.validate_job(job_type, application_id, params, cron, tz)


# --- API -----------------------------------------------------------------------------


def test_only_administrators_manage_jobs(client, db_session):
    login_as(client, db_session, role="Operator")
    response = client.post(
        "/automation/jobs",
        json={"name": "x", "job_type": "digest", "cron": "0 8 * * mon"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 403
    assert client.get("/automation/jobs").status_code == 200
    assert {t["job_type"] for t in client.get("/automation/job-types").json()} >= {
        "scale",
        "digest",
    }


def test_create_update_run_and_delete_a_job(client, db_session, executed):
    application = make_application(db_session)
    login_as(client, db_session, role="Administrator")
    headers = csrf_headers(client)

    created = client.post(
        "/automation/jobs",
        json={
            "name": "Night scale-down",
            "job_type": "scale",
            "application_id": str(application.id),
            "params": {"desired_replicas": 1},
            "cron": "0 22 * * *",
            "timezone": "Asia/Kolkata",
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    job = created.json()
    assert job["next_run_at"] and len(job["upcoming"]) == 3

    bad = client.patch(f"/automation/jobs/{job['id']}", json={"cron": "oops"}, headers=headers)
    assert bad.status_code == 422

    paused = client.patch(f"/automation/jobs/{job['id']}", json={"enabled": False}, headers=headers)
    assert paused.json()["enabled"] is False and paused.json()["next_run_at"] is None

    run = client.post(f"/automation/jobs/{job['id']}/run", headers=headers).json()
    assert run["status"] == "started" and run["triggered_by"]
    assert executed == [("scale", {"desired_replicas": 1})]
    assert len(client.get(f"/automation/jobs/{job['id']}/runs").json()) == 1

    assert client.delete(f"/automation/jobs/{job['id']}", headers=headers).status_code == 204
    assert client.get(f"/automation/jobs/{job['id']}/runs").status_code == 404


def test_cron_preview_reports_errors_without_failing(client, db_session):
    login_as(client, db_session, role="Viewer")
    good = client.get("/automation/cron-preview", params={"expression": "*/30 * * * *"}).json()
    assert good["valid"] and len(good["next_runs"]) == 5
    bad = client.get("/automation/cron-preview", params={"expression": "99 * * * *"}).json()
    assert bad["valid"] is False and "minute" in bad["error"]


# --- running due jobs ------------------------------------------------------------------


def test_due_jobs_run_once_and_move_to_their_next_slot(db_session, executed):
    application = make_application(db_session)
    past = datetime.now(UTC) - timedelta(minutes=1)
    job = _job(db_session, application=application, next_run_at=past)

    ran = asyncio.run(scheduler_service.run_due_jobs(db_session, spawn=lambda *a: None))
    assert ran == 1 and len(executed) == 1
    db_session.refresh(job)
    assert job.next_run_at > datetime.now(UTC)
    assert job.last_status == "started"

    again = asyncio.run(scheduler_service.run_due_jobs(db_session, spawn=lambda *a: None))
    assert again == 0 and len(executed) == 1


def test_disabled_and_future_jobs_do_not_run(db_session, executed):
    application = make_application(db_session)
    _job(
        db_session,
        application=application,
        enabled=False,
        next_run_at=datetime.now(UTC) - timedelta(minutes=5),
    )
    _job(db_session, application=application, next_run_at=datetime.now(UTC) + timedelta(hours=1))
    assert asyncio.run(scheduler_service.run_due_jobs(db_session, spawn=lambda *a: None)) == 0
    assert executed == []


def test_a_policy_turns_a_scheduled_action_into_an_approval_request(db_session, executed):
    application = make_application(db_session)
    approval_service.set_policy(
        db_session,
        action="scale",
        application_id=None,
        required=True,
        allow_self_approval=False,
        expires_minutes=60,
    )
    job = _job(db_session, application=application)
    run = _run(db_session, job)

    assert run.status == "waiting_approval" and executed == []
    request = db_session.scalars(select(ApprovalRequest)).one()
    assert request.origin == "schedule" and request.payload == {"desired_replicas": 1}
    assert "nightly" in request.reason


def test_a_failing_action_is_recorded_and_announced(db_session, monkeypatch, events):
    application = make_application(db_session)

    async def boom(*args, **kwargs):
        raise operations.OperationError(409, "another deploy is running")

    monkeypatch.setattr(operations, "execute", boom)
    run = _run(db_session, _job(db_session, application=application))
    assert run.status == "failed" and "another deploy" in run.message
    assert ("job.failed", {"name": "nightly", "status": "failed", "message": run.message}) in events


def test_an_unexpected_error_never_escapes_the_scheduler(db_session, monkeypatch):
    application = make_application(db_session)

    async def crash(*args, **kwargs):
        raise RuntimeError("kaboom")

    monkeypatch.setattr(operations, "execute", crash)
    run = _run(db_session, _job(db_session, application=application))
    assert run.status == "failed" and "kaboom" in run.message


def test_run_history_is_trimmed(db_session, executed, monkeypatch):
    monkeypatch.setattr(scheduler_service, "RUNS_KEPT_PER_JOB", 3)
    job = _job(db_session, application=make_application(db_session))
    for _ in range(6):
        _run(db_session, job)
    assert len(db_session.scalars(select(JobRun).where(JobRun.job_id == job.id)).all()) == 3


# --- backup check ----------------------------------------------------------------------


def _check(tmp_path, **params):
    return scheduler_service.run_backup_check({"directory": str(tmp_path), **params})


def test_a_recent_backup_passes(tmp_path):
    (tmp_path / "healer-2026.sql").write_bytes(
        b"x" * 5000 + b"-- PostgreSQL database dump complete\n"
    )
    ok, message, details = _check(tmp_path, min_size_mb=0.001)
    assert ok and details["file"] == "healer-2026.sql" and "hours old" in message


def test_an_old_backup_fails(tmp_path):
    f = tmp_path / "old.sql"
    f.write_bytes(b"x" * 5000)
    old = time.time() - 60 * 3600
    os.utime(f, (old, old))
    ok, message, _ = _check(tmp_path, min_size_mb=0.001, verify_contents=False)
    assert not ok and "hours old" in message


def test_a_missing_folder_or_no_files_fails(tmp_path):
    assert not scheduler_service.run_backup_check({"directory": str(tmp_path / "nope")})[0]
    ok, message, _ = _check(tmp_path, pattern="*.dump")
    assert not ok and "No backup files" in message


def test_a_tiny_backup_fails(tmp_path):
    (tmp_path / "empty.sql").write_bytes(b"")
    ok, message, _ = _check(tmp_path, min_size_mb=0.5, verify_contents=False)
    assert not ok and "MB" in message


def test_a_truncated_sql_dump_and_a_corrupt_gzip_fail_verification(tmp_path):
    (tmp_path / "cut.sql").write_bytes(b"x" * 5000)
    ok, message, _ = _check(tmp_path, min_size_mb=0.001)
    assert not ok and "dump complete" in message

    bad = tmp_path / "bad.sql.gz"
    good = gzip.compress(b"some data" * 2000)
    bad.write_bytes(good[: len(good) // 2])
    (tmp_path / "cut.sql").unlink()
    ok, message, _ = _check(tmp_path, min_size_mb=0, pattern="*.gz")
    assert not ok and "failed verification" in message


def test_a_valid_gzip_passes_verification(tmp_path):
    (tmp_path / "ok.sql.gz").write_bytes(gzip.compress(b"data" * 5000))
    assert _check(tmp_path, min_size_mb=0, pattern="*.gz")[0] is True


def test_a_failed_backup_check_announces_job_failed(db_session, events, tmp_path):
    job = _job(
        db_session,
        job_type="backup_check",
        application_id=None,
        params={"directory": str(tmp_path / "missing")},
    )
    run = _run(db_session, job)
    assert run.status == "failed"
    assert any(event == "job.failed" for event, _ in events)


# --- digest ------------------------------------------------------------------------------


def test_a_digest_job_announces_the_summary(db_session, events):
    job = _job(db_session, job_type="digest", application_id=None, params={"days": 7})
    run = _run(db_session, job)
    assert run.status == "ok"
    digest = [payload for event, payload in events if event == "report.digest"]
    assert digest and "last 7 days" in digest[0]["text"]
