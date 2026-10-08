"""Scheduled jobs — see docs/automation.md.

A background loop wakes every 30 seconds, finds enabled jobs whose time has
come, moves each job's `next_run_at` forward *before* running it (so a slow job
or a crash can never run twice), and records every run. Jobs that change an
application go through the same approval policies as a person's request: if a
policy requires approval, the job files an approval request ("waiting_approval")
instead of acting on its own.
"""

import asyncio
import gzip
import logging
import shutil
import subprocess
import uuid
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core import cron
from app.db.models.application import Application
from app.db.models.scheduled_job import JOB_TYPES, JobRun, ScheduledJob
from app.db.session import SessionLocal
from app.services import approval_service, event_bus, operations

logger = logging.getLogger(__name__)

POLL_SECONDS = 30.0
RUNS_KEPT_PER_JOB = 200
APPLICATION_JOBS = {"deploy", "release", "scale", "rolling_restart"}


class JobError(ValueError):
    """The job's settings are not usable."""


# --- parameters -------------------------------------------------------------------


class ScaleParams(BaseModel):
    desired_replicas: int = Field(ge=1, le=100)


class RollingRestartParams(BaseModel):
    pause_seconds: int = Field(default=30, ge=0, le=3600)


class BackupCheckParams(BaseModel):
    directory: str = Field(min_length=1, max_length=500)
    pattern: str = Field(default="*", min_length=1, max_length=100)
    max_age_hours: float = Field(default=26, gt=0, le=24 * 365)
    min_size_mb: float = Field(default=0.01, ge=0)
    # Also open the newest file to check it is readable: `pg_restore --list` for
    # custom-format dumps, a gzip integrity pass for .gz, the closing marker for .sql.
    verify_contents: bool = True
    pg_restore_path: str | None = Field(default=None, max_length=500)


class DigestParams(BaseModel):
    days: int = Field(default=7, ge=1, le=90)


class EmptyParams(BaseModel):
    pass


_PARAMS = {
    "deploy": EmptyParams,
    "release": EmptyParams,
    "scale": ScaleParams,
    "rolling_restart": RollingRestartParams,
    "backup_check": BackupCheckParams,
    "digest": DigestParams,
}


def validate_job(
    job_type: str, application_id: uuid.UUID | None, params: dict, cron_expr: str, tz: str
) -> dict:
    """Return the cleaned params, or raise JobError."""
    if job_type not in JOB_TYPES:
        raise JobError(f"unknown job type {job_type!r}")
    if job_type in APPLICATION_JOBS and application_id is None:
        raise JobError("this job type needs an application")
    if job_type not in APPLICATION_JOBS and application_id is not None:
        raise JobError("this job type does not belong to an application")
    try:
        cleaned = _PARAMS[job_type](**(params or {})).model_dump()
    except ValidationError as exc:
        raise JobError(exc.errors()[0]["msg"] + f" ({exc.errors()[0]['loc'][0]})") from exc
    try:
        cron.parse(cron_expr)
        cron.zone(tz)
    except cron.CronError as exc:
        raise JobError(str(exc)) from exc
    return cleaned


def compute_next_run(job: ScheduledJob, after: datetime | None = None) -> datetime:
    return cron.parse(job.cron).next_after(after or datetime.now(UTC), job.timezone)


# --- the checks -------------------------------------------------------------------


def run_backup_check(params: dict) -> tuple[bool, str, dict]:
    """Is there a recent, non-trivial, readable backup? Returns (ok, message, details)."""
    p = BackupCheckParams(**params)
    directory = Path(p.directory)
    if not directory.is_dir():
        return (
            False,
            f"The backup folder {p.directory} does not exist on the Control Plane host.",
            {},
        )
    files = [f for f in directory.glob(p.pattern) if f.is_file()]
    if not files:
        return False, f"No backup files matching {p.pattern!r} in {p.directory}.", {}
    newest = max(files, key=lambda f: f.stat().st_mtime)
    stat = newest.stat()
    age_hours = (datetime.now(UTC).timestamp() - stat.st_mtime) / 3600
    size_mb = stat.st_size / (1024 * 1024)
    details = {"file": newest.name, "age_hours": round(age_hours, 1), "size_mb": round(size_mb, 2)}

    if age_hours > p.max_age_hours:
        return (
            False,
            f"The newest backup ({newest.name}) is {age_hours:.1f} hours old; the limit is "
            f"{p.max_age_hours:g}.",
            details,
        )
    if size_mb < p.min_size_mb:
        return False, f"The newest backup ({newest.name}) is only {size_mb:.3f} MB.", details
    if p.verify_contents:
        problem = _verify_backup_file(newest, p.pg_restore_path)
        details["verified"] = problem is None
        if problem:
            return (
                False,
                f"The newest backup ({newest.name}) failed verification: {problem}",
                details,
            )
    return True, f"{newest.name} is {age_hours:.1f} hours old and {size_mb:.1f} MB.", details


def _verify_backup_file(path: Path, pg_restore_path: str | None) -> str | None:
    name = path.name.lower()
    try:
        if name.endswith((".dump", ".backup")):
            binary = pg_restore_path or shutil.which("pg_restore")
            if not binary:
                return None  # cannot list the contents here; size and age were still checked
            result = subprocess.run(  # noqa: S603 - fixed argv, admin-configured path
                [binary, "--list", str(path)], capture_output=True, text=True, timeout=120
            )
            if result.returncode != 0:
                return (result.stderr or "pg_restore could not read it").strip()[:300]
            return None
        if name.endswith(".gz"):
            with gzip.open(path, "rb") as stream:
                while stream.read(1024 * 1024):
                    pass
            return None
        if name.endswith(".sql"):
            with path.open("rb") as stream:
                stream.seek(max(0, path.stat().st_size - 4096))
                if b"PostgreSQL database dump complete" not in stream.read():
                    return "the dump does not end with the 'dump complete' marker"
            return None
    except (OSError, EOFError, gzip.BadGzipFile, subprocess.SubprocessError) as exc:
        return str(exc)[:300]
    return None


# --- running ----------------------------------------------------------------------


async def execute_job(
    session: Session, job: ScheduledJob, *, spawn: operations.Spawn
) -> tuple[str, str, dict | None]:
    """Run one job. Returns (status, message, result); never raises."""
    try:
        return await _execute(session, job, spawn)
    except operations.OperationError as exc:
        return "failed", exc.detail, None
    except Exception as exc:  # noqa: BLE001 - a job must never take the scheduler down
        logger.exception("scheduled job %s failed", job.id)
        return "failed", f"Unexpected error: {exc}"[:500], None


async def _execute(session: Session, job: ScheduledJob, spawn: operations.Spawn):
    if job.job_type == "backup_check":
        ok, message, details = await asyncio.to_thread(run_backup_check, job.params)
        return ("ok" if ok else "failed"), message, details

    if job.job_type == "digest":
        from app.services import reports_service

        days = int(job.params.get("days", 7))
        subject, text = reports_service.digest_text(session, days)
        event_bus.emit(
            session, "report.digest", {"subject": subject, "text": text, "name": job.name}
        )
        return "ok", "Digest sent to the matching notification channels.", {"days": days}

    application = session.get(Application, job.application_id) if job.application_id else None
    if application is None:
        return "failed", "The application no longer exists.", None

    action = job.job_type
    payload = {"desired_replicas": job.params["desired_replicas"]} if action == "scale" else {}
    if action == "rolling_restart":
        payload = {"pause_seconds": job.params.get("pause_seconds", 30)}

    policy = approval_service.policy_for(session, action, application.id)
    if policy is not None and policy.required:
        request = approval_service.create_request(
            session,
            action=action,
            application=application,
            payload=payload,
            origin="schedule",
            reason=f"Scheduled job “{job.name}”",
            requested_by=job.created_by,
            expires_minutes=policy.expires_minutes,
        )
        return (
            "waiting_approval",
            f"Waiting for approval: {approval_service.describe(session, request)}",
            {"approval_id": str(request.id)},
        )

    result = await operations.execute(
        session, action, application, payload, actor_id=job.created_by, spawn=spawn
    )
    return "started", f"{action.replace('_', ' ').capitalize()} started.", result


def _record_run(
    session: Session,
    job: ScheduledJob,
    started: datetime,
    status: str,
    message: str,
    result: dict | None,
    triggered_by: str,
) -> JobRun:
    run = JobRun(
        job_id=job.id,
        started_at=started,
        finished_at=datetime.now(UTC),
        status=status,
        message=message,
        result=result,
        triggered_by=triggered_by,
    )
    session.add(run)
    job.last_run_at = started
    job.last_status = status
    job.last_message = message
    session.flush()
    if status == "failed":
        event_bus.emit(
            session, "job.failed", {"name": job.name, "status": "failed", "message": message}
        )
    _prune_runs(session, job.id)
    return run


def _prune_runs(session: Session, job_id: uuid.UUID) -> None:
    old = session.scalars(
        select(JobRun.id)
        .where(JobRun.job_id == job_id)
        .order_by(JobRun.started_at.desc())
        .offset(RUNS_KEPT_PER_JOB)
    ).all()
    if old:
        session.query(JobRun).filter(JobRun.id.in_(old)).delete(synchronize_session=False)


async def run_job_now(
    session: Session, job: ScheduledJob, *, triggered_by: str, spawn: operations.Spawn
) -> JobRun:
    started = datetime.now(UTC)
    status, message, result = await execute_job(session, job, spawn=spawn)
    return _record_run(session, job, started, status, message, result, triggered_by)


def due_jobs(session: Session, now: datetime | None = None) -> list[ScheduledJob]:
    return list(
        session.scalars(
            select(ScheduledJob)
            .where(
                ScheduledJob.enabled.is_(True),
                ScheduledJob.next_run_at.is_not(None),
                ScheduledJob.next_run_at <= (now or datetime.now(UTC)),
            )
            .order_by(ScheduledJob.next_run_at)
            .with_for_update(skip_locked=True)
        ).all()
    )


async def run_due_jobs(session: Session, *, spawn: operations.Spawn) -> int:
    ran = 0
    for job in due_jobs(session):
        # Advance first: whatever happens next, this slot is never run twice.
        try:
            job.next_run_at = compute_next_run(job)
        except cron.CronError:
            job.enabled = False
            job.last_status = "failed"
            job.last_message = "The schedule can no longer be calculated; the job was turned off."
            session.commit()
            continue
        session.commit()
        await run_job_now(session, job, triggered_by="schedule", spawn=spawn)
        session.commit()
        ran += 1
    return ran


async def run_forever() -> None:
    while True:
        session = SessionLocal()
        try:
            await run_due_jobs(session, spawn=operations.spawn_in_loop)
        except Exception:
            logger.exception("scheduler tick failed")
            session.rollback()
        finally:
            session.close()
        await asyncio.sleep(POLL_SECONDS)


def upcoming(job: ScheduledJob, count: int = 3) -> list[datetime]:
    try:
        return cron.next_runs(job.cron, datetime.now(UTC), job.timezone, count)
    except cron.CronError:
        return []
