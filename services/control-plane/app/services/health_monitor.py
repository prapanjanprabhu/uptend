"""The continuous health-check loop — see docs/self-healing.md.

Runs as a single asyncio background task inside the Control Plane process
(started from app.main's lifespan, gated by settings.health_monitor_enabled
so it never runs during tests). It must live in this same process: healing
sends Agent commands and waits for their result via command_service's
asyncio.Event coordination, which — like every other command in this V1 —
only works within the process holding the WebSocket connection.

Each tick:
- Health-checks (see health_check_service.check_instance for where the
  check runs) every RUNNING instance whose configured `interval_seconds` has
  elapsed since its last result, recording a HealthCheckResult every time.
  A run of `unhealthy_threshold` consecutive failures hands the instance to
  self_healing_service.
- Also re-visits every already-UNHEALTHY instance (no HTTP poll needed —
  it's already known down) so a healing attempt deferred by
  `restart_cooldown_seconds` gets retried once that cooldown has passed,
  rather than being stuck forever once it's no longer RUNNING and so
  invisible to the poll above.

Uses its own DB session per tick (SessionLocal, not a request-scoped
session) since this loop outlives any single request — the same pattern
Celery workers use.
"""

import asyncio
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.application import Application, Instance
from app.db.models.enums import InstanceStatus
from app.db.models.health import HealthCheck, HealthCheckResult
from app.db.models.server import Server
from app.db.session import SessionLocal
from app.services import health_check_service, lock_service, self_healing_service
from app.services.lock_service import OperationLockHeldError

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 5.0


async def run_forever() -> None:
    while True:
        try:
            await tick()
        except Exception:
            logger.exception("health monitor tick failed")
        await asyncio.sleep(POLL_INTERVAL_SECONDS)


async def tick() -> None:
    session = SessionLocal()
    try:
        health_checks = {hc.application_id: hc for hc in session.scalars(select(HealthCheck)).all()}
        for application_id, health_check in health_checks.items():
            application = session.get(Application, application_id)
            if application is None:
                continue

            running = session.scalars(
                select(Instance).where(
                    Instance.application_id == application.id,
                    Instance.status == InstanceStatus.RUNNING,
                )
            ).all()
            for instance in running:
                server = session.get(Server, instance.server_id)
                if server is None:
                    continue
                await _poll_and_maybe_heal(session, application, instance, health_check, server)

            if application.operation_lock is None:
                _fail_stranded(
                    session,
                    application.id,
                    None,
                    "stuck starting or restarting with no operation in progress",
                    older_than=datetime.now(UTC) - STRANDED_AFTER,
                )

            unhealthy = session.scalars(
                select(Instance).where(
                    Instance.application_id == application.id,
                    Instance.status == InstanceStatus.UNHEALTHY,
                )
            ).all()
            for instance in unhealthy:
                await _heal(session, application, instance, health_check)
    finally:
        session.close()


STRANDED_AFTER = timedelta(minutes=15)


def _fail_stranded(
    session: Session, application_id, only_ids: set | None, reason: str, older_than=None
) -> None:
    """Moves instances stuck in STARTING/RESTARTING to FAILED."""
    query = select(Instance).where(
        Instance.application_id == application_id,
        Instance.status.in_([InstanceStatus.STARTING, InstanceStatus.RESTARTING]),
    )
    if only_ids is not None:
        query = query.where(Instance.id.in_(only_ids))
    if older_than is not None:
        query = query.where(Instance.updated_at < older_than)
    try:
        for stuck in session.scalars(query).all():
            stuck.failure_reason = reason
            stuck.status = InstanceStatus.FAILED
        session.commit()
    except Exception:
        session.rollback()
        logger.exception("could not fail stranded instances")


async def _poll_and_maybe_heal(
    session: Session,
    application: Application,
    instance: Instance,
    health_check: HealthCheck,
    server: Server,
) -> None:
    last_result = session.scalars(
        select(HealthCheckResult)
        .where(HealthCheckResult.instance_id == instance.id)
        .order_by(HealthCheckResult.checked_at.desc())
    ).first()
    now = datetime.now(UTC)
    if last_result is not None:
        due_at = last_result.checked_at + timedelta(seconds=health_check.interval_seconds)
        if now < due_at:
            return

    outcome = await health_check_service.check_instance(
        session,
        server,
        instance.port,
        health_check.path or "/",
        health_check.timeout_seconds,
        health_check.expected_status,
        instance_id=instance.id,
    )
    if outcome is None:
        # The server's agent runs health checks itself and is offline: there
        # is nothing to record, and nothing healing could do until it is back.
        return
    healthy, detail, response_time_ms = outcome
    consecutive_failures = 0
    if not healthy:
        consecutive_failures = (
            (last_result.consecutive_failures + 1)
            if (last_result and not last_result.healthy)
            else 1
        )

    session.add(
        HealthCheckResult(
            health_check_id=health_check.id,
            instance_id=instance.id,
            healthy=healthy,
            detail=detail,
            consecutive_failures=consecutive_failures,
            response_time_ms=response_time_ms,
            checked_at=now,
        )
    )
    session.commit()

    if not healthy and consecutive_failures >= health_check.unhealthy_threshold:
        await _heal(session, application, instance, health_check)


async def _heal(
    session: Session, application: Application, instance: Instance, health_check: HealthCheck
) -> None:
    try:
        lock_token = lock_service.acquire(session, application.id, "heal")
    except OperationLockHeldError:
        return  # a deploy/scale is in progress — retry healing on a later tick
    try:
        await self_healing_service.handle_unhealthy_instance(
            session, application, instance, health_check
        )
    except Exception:
        # Never leave an instance stranded mid-heal: roll back the broken
        # transaction, then fail it so the monitor and the dashboard see a
        # terminal state instead of "restarting" forever.
        logger.exception("self-healing failed for instance %s", instance.id)
        session.rollback()
        _fail_stranded(session, application.id, {instance.id}, "self-healing was interrupted")
    finally:
        lock_service.release(session, application.id, lock_token)
