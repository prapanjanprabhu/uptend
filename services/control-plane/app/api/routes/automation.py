import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.core import cron
from app.db.models.application import Application
from app.db.models.scheduled_job import JobRun, ScheduledJob
from app.db.session import get_db
from app.schemas.automation import (
    CronPreviewOut,
    JobCreate,
    JobOut,
    JobRunOut,
    JobTypeOut,
    JobUpdate,
)
from app.services import audit_service, scheduler_service
from app.services.scheduler_service import JobError

router = APIRouter(prefix="/automation", tags=["automation"])

JOB_TYPES = [
    JobTypeOut(
        job_type="backup_check",
        label="Check backups",
        needs_application=False,
        description="Confirms a recent, readable backup exists and alerts if not.",
        params={
            "directory": "required, a folder on the Control Plane host",
            "pattern": "file name pattern, default *",
            "max_age_hours": "alert if the newest backup is older (default 26)",
            "min_size_mb": "alert if it is smaller (default 0.01)",
            "verify_contents": "open the file to check it (default true)",
        },
    ),
    JobTypeOut(
        job_type="digest",
        label="Operations digest",
        needs_application=False,
        description="Sends a summary of incidents, deployments and uptime to your channels.",
        params={"days": "period to summarise, default 7"},
    ),
    JobTypeOut(
        job_type="deploy",
        label="Deploy",
        needs_application=True,
        description="Deploys the application (waits for approval if a policy requires it).",
        params={},
    ),
    JobTypeOut(
        job_type="release",
        label="Blue-green release",
        needs_application=True,
        description="Builds and switches to a new release.",
        params={},
    ),
    JobTypeOut(
        job_type="scale",
        label="Scale",
        needs_application=True,
        description="Sets the number of running instances, e.g. fewer at night.",
        params={"desired_replicas": "required"},
    ),
    JobTypeOut(
        job_type="rolling_restart",
        label="Rolling restart",
        needs_application=True,
        description="Restarts every instance one at a time so the others keep serving.",
        params={"pause_seconds": "wait between instances, default 30"},
    ),
]


def _job_out(db: Session, job: ScheduledJob) -> JobOut:
    application = db.get(Application, job.application_id) if job.application_id else None
    return JobOut(
        id=job.id,
        name=job.name,
        job_type=job.job_type,
        application_id=job.application_id,
        application_name=application.name if application else None,
        params=job.params or {},
        cron=job.cron,
        timezone=job.timezone,
        enabled=job.enabled,
        next_run_at=job.next_run_at,
        upcoming=scheduler_service.upcoming(job) if job.enabled else [],
        last_run_at=job.last_run_at,
        last_status=job.last_status,
        last_message=job.last_message,
    )


def _get_job(db: Session, job_id: uuid.UUID) -> ScheduledJob:
    job = db.get(ScheduledJob, job_id)
    if job is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="job not found")
    return job


@router.get("/job-types", response_model=list[JobTypeOut])
def job_types(_user: CurrentUser = Depends(require_permission("view"))) -> list[JobTypeOut]:
    return JOB_TYPES


@router.get("/cron-preview", response_model=CronPreviewOut)
def cron_preview(
    expression: str = Query(min_length=1, max_length=100),
    timezone: str = Query(default="UTC", max_length=64),
    _user: CurrentUser = Depends(require_permission("view")),
) -> CronPreviewOut:
    try:
        runs = cron.next_runs(expression, datetime.now(UTC), timezone, 5)
    except cron.CronError as exc:
        return CronPreviewOut(valid=False, error=str(exc))
    return CronPreviewOut(valid=True, next_runs=runs)


@router.get("/jobs", response_model=list[JobOut])
def list_jobs(
    db: Session = Depends(get_db), _user: CurrentUser = Depends(require_permission("view"))
) -> list[JobOut]:
    jobs = db.scalars(select(ScheduledJob).order_by(ScheduledJob.name)).all()
    return [_job_out(db, j) for j in jobs]


@router.post(
    "/jobs",
    response_model=JobOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(verify_csrf)],
)
def create_job(
    payload: JobCreate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_automation")),
) -> JobOut:
    if payload.application_id is not None and db.get(Application, payload.application_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    try:
        params = scheduler_service.validate_job(
            payload.job_type, payload.application_id, payload.params, payload.cron, payload.timezone
        )
    except JobError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    job = ScheduledJob(
        name=payload.name.strip(),
        job_type=payload.job_type,
        application_id=payload.application_id,
        params=params,
        cron=payload.cron.strip(),
        timezone=payload.timezone,
        enabled=payload.enabled,
        created_by=user.id,
    )
    job.next_run_at = scheduler_service.compute_next_run(job) if job.enabled else None
    db.add(job)
    db.flush()
    audit_service.record(
        db,
        actor_id=user.id,
        action="automation.job_created",
        target_type="scheduled_job",
        target_id=str(job.id),
        detail={"name": job.name, "type": job.job_type, "cron": job.cron},
    )
    return _job_out(db, job)


@router.patch("/jobs/{job_id}", response_model=JobOut, dependencies=[Depends(verify_csrf)])
def update_job(
    job_id: uuid.UUID,
    payload: JobUpdate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_automation")),
) -> JobOut:
    job = _get_job(db, job_id)
    new_params = payload.params if payload.params is not None else job.params
    new_cron = payload.cron.strip() if payload.cron is not None else job.cron
    new_tz = payload.timezone if payload.timezone is not None else job.timezone
    try:
        job.params = scheduler_service.validate_job(
            job.job_type, job.application_id, new_params, new_cron, new_tz
        )
    except JobError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    if payload.name is not None:
        job.name = payload.name.strip()
    schedule_changed = (new_cron, new_tz) != (job.cron, job.timezone)
    job.cron, job.timezone = new_cron, new_tz
    if payload.enabled is not None:
        job.enabled = payload.enabled
    if not job.enabled:
        job.next_run_at = None
    elif schedule_changed or job.next_run_at is None:
        job.next_run_at = scheduler_service.compute_next_run(job)
    db.flush()
    audit_service.record(
        db,
        actor_id=user.id,
        action="automation.job_updated",
        target_type="scheduled_job",
        target_id=str(job.id),
        detail={"name": job.name, "enabled": job.enabled, "cron": job.cron},
    )
    return _job_out(db, job)


@router.delete(
    "/jobs/{job_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(verify_csrf)]
)
def delete_job(
    job_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_automation")),
) -> Response:
    job = _get_job(db, job_id)
    audit_service.record(
        db,
        actor_id=user.id,
        action="automation.job_deleted",
        target_type="scheduled_job",
        target_id=str(job.id),
        detail={"name": job.name},
    )
    db.delete(job)
    db.flush()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/jobs/{job_id}/run", response_model=JobRunOut, dependencies=[Depends(verify_csrf)])
async def run_job_now(
    job_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_automation")),
) -> JobRunOut:
    """Run the job right now, outside its schedule."""
    job = _get_job(db, job_id)
    run = await scheduler_service.run_job_now(
        db, job, triggered_by=user.username, spawn=background_tasks.add_task
    )
    audit_service.record(
        db,
        actor_id=user.id,
        action="automation.job_run_now",
        target_type="scheduled_job",
        target_id=str(job.id),
        detail={"status": run.status},
    )
    return _run_out(run)


def _run_out(run: JobRun) -> JobRunOut:
    return JobRunOut(
        id=run.id,
        started_at=run.started_at,
        finished_at=run.finished_at,
        status=run.status,
        message=run.message,
        result=run.result,
        triggered_by=run.triggered_by,
    )


@router.get("/jobs/{job_id}/runs", response_model=list[JobRunOut])
def job_runs(
    job_id: uuid.UUID,
    limit: int = Query(default=30, ge=1, le=200),
    db: Session = Depends(get_db),
    _user: CurrentUser = Depends(require_permission("view")),
) -> list[JobRunOut]:
    _get_job(db, job_id)
    runs = db.scalars(
        select(JobRun)
        .where(JobRun.job_id == job_id)
        .order_by(JobRun.started_at.desc())
        .limit(limit)
    ).all()
    return [_run_out(r) for r in runs]
