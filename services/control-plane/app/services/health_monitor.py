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
- All of an application's instances are checked before any is healed. When
  most of them are failing together the cause is probably something they
  share (a slow database), which restarting can't fix, so healing is held
  and they stay in Nginx — see _shared_failure.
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
import uuid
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

# Applications whose healing is on hold, so administrators are notified once
# per incident. In memory only: a Control Plane restart during an incident
# notifies once more.
_held_applications: set[uuid.UUID] = set()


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

            running = _instances_with_status(session, application, InstanceStatus.RUNNING)
            latest: dict[uuid.UUID, HealthCheckResult] = {}
            to_heal = []
            for instance in running:
                server = session.get(Server, instance.server_id)
                if server is None:
                    continue
                result, is_new = await _poll(session, instance, health_check, server)
                if result is None:
                    continue
                latest[instance.id] = result
                if (
                    is_new
                    and not result.healthy
                    and result.consecutive_failures >= health_check.unhealthy_threshold
                ):
                    to_heal.append(instance)

            unhealthy = _instances_with_status(session, application, InstanceStatus.UNHEALTHY)
            hold = _shared_failure(session, application, latest, to_heal, unhealthy)

            for instance in to_heal:
                if hold and not _process_is_down(latest[instance.id]):
                    continue
                # Checking the other instances took time: someone may have
                # stopped this one meanwhile.
                session.refresh(instance)
                if instance.status == InstanceStatus.RUNNING:
                    await _heal(session, application, instance, health_check)

            if application.operation_lock is None:
                _fail_stranded(
                    session,
                    application.id,
                    None,
                    "stuck starting or restarting with no operation in progress",
                    older_than=datetime.now(UTC) - STRANDED_AFTER,
                )

            for instance in _instances_with_status(session, application, InstanceStatus.UNHEALTHY):
                if hold and not _process_is_down(_last_result(session, instance)):
                    continue
                await _heal(session, application, instance, health_check)
    finally:
        session.close()


def _instances_with_status(
    session: Session, application: Application, status: InstanceStatus
) -> list[Instance]:
    return list(
        session.scalars(
            select(Instance).where(
                Instance.application_id == application.id, Instance.status == status
            )
        ).all()
    )


def _last_result(session: Session, instance: Instance) -> HealthCheckResult | None:
    return session.scalars(
        select(HealthCheckResult)
        .where(HealthCheckResult.instance_id == instance.id)
        .order_by(HealthCheckResult.checked_at.desc())
    ).first()


def _process_is_down(result: HealthCheckResult | None) -> bool:
    """Nothing is listening on the instance's port. That is the instance's own
    problem and a restart can fix it, however many others are failing too.
    The wording covers Linux ("connection refused") and Windows ("actively
    refused", WinError 10061), from both the Agent and httpx.
    """
    detail = ((result.detail if result else None) or "").lower()
    return "refused" in detail or "10061" in detail


def _shared_failure(
    session: Session,
    application: Application,
    latest: dict[uuid.UUID, HealthCheckResult],
    to_heal: list[Instance],
    unhealthy: list[Instance],
) -> bool:
    """True while more than half of an application's instances, and at least
    two, are failing at once. An instance counts from its first failure, not
    from `unhealthy_threshold`, because instances are checked at slightly
    different moments and the first one to reach it would otherwise be
    restarted. One that gave no answer isn't counted at all.

    Needs a failing RUNNING instance: UNHEALTHY ones aren't polled, so on
    their own they could never show that the problem is over.
    """
    failing_running = sum(not result.healthy for result in latest.values())
    failing = failing_running + len(unhealthy)
    total = len(latest) + len(unhealthy)
    shared = failing_running > 0 and failing >= 2 and failing * 2 > total

    if shared:
        would_heal = [latest[instance.id] for instance in to_heal]
        if application.id not in _held_applications and any(
            not _process_is_down(result) for result in would_heal
        ):
            self_healing_service.record_healing_held(session, application, failing, total)
            _held_applications.add(application.id)
    elif latest and failing == 0:
        # Only a full recovery ends the incident, so one that hovers around
        # the limit doesn't notify again and again.
        _held_applications.discard(application.id)
    return shared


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


async def _poll(
    session: Session, instance: Instance, health_check: HealthCheck, server: Server
) -> tuple[HealthCheckResult | None, bool]:
    """Checks the instance if it is due. Returns its latest result and whether
    that result is new; (None, False) when the check got no answer.
    """
    last_result = _last_result(session, instance)
    now = datetime.now(UTC)
    if last_result is not None:
        due_at = last_result.checked_at + timedelta(seconds=health_check.interval_seconds)
        if now < due_at:
            return last_result, False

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
        # The server's agent runs health checks itself and is offline or not
        # answering: there is nothing to record, and nothing healing could do
        # until it is back.
        return None, False
    healthy, detail, response_time_ms = outcome
    consecutive_failures = 0
    if not healthy:
        consecutive_failures = (
            (last_result.consecutive_failures + 1)
            if (last_result and not last_result.healthy)
            else 1
        )

    result = HealthCheckResult(
        health_check_id=health_check.id,
        instance_id=instance.id,
        healthy=healthy,
        detail=detail,
        consecutive_failures=consecutive_failures,
        response_time_ms=response_time_ms,
        checked_at=now,
    )
    session.add(result)
    session.commit()
    return result, True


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
