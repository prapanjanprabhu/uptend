"""Application health checks. Used two ways:

- Right after an instance starts (a deploy, a scale-up, a self-healing
  replacement or restart), to wait until it is healthy: `wait_until_healthy`.
- Continuously, by app/services/health_monitor.py's background loop, which
  checks every already-RUNNING instance at its configured cadence and hands
  a failing one to app/services/self_healing_service.py: `check_instance`.

Where a check runs: an Agent that reports the `check_health` feature runs
the HTTP GET on its own server, against 127.0.0.1:<port>, and sends back the
result. An application's port then never has to be reachable from the
Control Plane, which matters as soon as the Control Plane is hosted
somewhere other than the managed servers' own network. Agents built before
that command existed don't report the feature; for them the Control Plane
makes the request itself (`check_instance_once`), as it always did.
"""

import asyncio
import logging
import time
import uuid
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.agent import Agent, AgentCommand
from app.db.models.enums import AgentCommandStatus, AgentCommandType
from app.db.models.health import HealthCheck, HealthCheckResult
from app.db.models.server import Server
from app.services import command_service
from app.ws.connection_manager import connection_manager

logger = logging.getLogger(__name__)

CHECK_HEALTH_FEATURE = "check_health"

# How much longer than the check's own timeout to wait for the Agent's
# answer: the round trip plus the Agent picking the command up.
AGENT_ANSWER_GRACE_SECONDS = 10.0

# check_health commands are only the transport for a result that is stored
# as a HealthCheckResult, and the monitor sends one every few seconds for
# each instance, so they are deleted after this long.
HEALTH_CHECK_COMMANDS_KEPT_FOR = timedelta(hours=1)

HealthOutcome = tuple[bool, str, int | None]


def check_instance_once(
    host: str, port: int, path: str, timeout_seconds: float, expected_status: int | None = None
) -> HealthOutcome:
    """One HTTP GET made by the Control Plane itself (blocking: run it with
    `asyncio.to_thread`). Only used for agents without `check_health`.

    With no `expected_status` configured (the default, and all of Phase 9's
    behavior): any response at all, even a 4xx, proves the process is up
    and accepting connections — only a failed connection, a timeout, or a
    5xx counts as unhealthy. With `expected_status` set, the status code
    must match exactly. The Agent's check_health applies the same rules.
    """
    url = f"http://{host}:{port}{path}"
    start = time.monotonic()
    try:
        response = httpx.get(url, timeout=timeout_seconds)
    except httpx.HTTPError as exc:
        return False, str(exc), None
    elapsed_ms = int((time.monotonic() - start) * 1000)
    healthy = (
        response.status_code == expected_status
        if expected_status is not None
        else response.status_code < 500
    )
    return healthy, f"HTTP {response.status_code}", elapsed_ms


def agent_runs_health_checks(agent: Agent | None) -> bool:
    if agent is None:
        return False
    features = (agent.capabilities or {}).get("features") or []
    return CHECK_HEALTH_FEATURE in features


def _host_header(hostname: str, port: int) -> str | None:
    """The Host header the Control Plane's own request used to send, so an
    application's allowed-hosts setting sees no difference. None (the Agent
    then sends 127.0.0.1:<port>) for a hostname no Host header can carry.
    """
    if not hostname or any(ch.isspace() or ch in "/\\@" for ch in hostname):
        return None
    if ":" in hostname and not hostname.startswith("["):
        return f"[{hostname}]:{port}"
    return f"{hostname}:{port}"


def _int_or_none(value) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return int(value)


async def check_instance(
    session: Session,
    server: Server,
    port: int,
    path: str,
    timeout_seconds: float,
    expected_status: int | None = None,
    *,
    instance_id: uuid.UUID | None = None,
) -> HealthOutcome | None:
    """One health check, run wherever it should run (see the module
    docstring). Returns None when there is no answer: the server's Agent runs
    checks itself but isn't connected, or didn't reply in time. That says
    something about the Agent, not the application, so the instance can be
    called neither healthy nor unhealthy.
    """
    agent = session.scalars(select(Agent).where(Agent.server_id == server.id)).first()
    if not agent_runs_health_checks(agent):
        return await asyncio.to_thread(
            check_instance_once, server.hostname, port, path, timeout_seconds, expected_status
        )
    if not connection_manager.is_connected(agent.id):
        return None

    command = await command_service.submit_command_and_wait(
        session,
        agent,
        AgentCommandType.CHECK_HEALTH,
        {
            "port": port,
            "path": path,
            "timeout_seconds": timeout_seconds,
            "expected_status": expected_status,
            "host_header": _host_header(server.hostname, port),
        },
        idempotency_key=f"check-health:{uuid.uuid4()}",
        correlation_id=instance_id,
        ttl_seconds=int(timeout_seconds + AGENT_ANSWER_GRACE_SECONDS + 30),
        wait_seconds=timeout_seconds + AGENT_ANSWER_GRACE_SECONDS,
    )
    if command.status == AgentCommandStatus.SUCCEEDED and isinstance(command.result, dict):
        result = command.result
        return (
            result.get("healthy") is True,
            str(result.get("detail") or ""),
            _int_or_none(result.get("response_time_ms")),
        )
    if command.status == AgentCommandStatus.FAILED:
        reason = command.error or command.status.value
        return False, f"the agent could not run the health check: {reason}", None
    logger.warning("agent %s did not answer a health check for port %d in time", agent.id, port)
    return None


async def wait_until_healthy(
    session: Session,
    health_check: HealthCheck,
    instance_id: uuid.UUID,
    *,
    server: Server,
    port: int,
) -> bool:
    """Checks at the configured cadence until `healthy_threshold` consecutive
    successes (returns True) or `unhealthy_threshold` consecutive failures
    (returns False) — the same thresholds a continuous poller would use,
    just run once. Every attempt is recorded as a HealthCheckResult so the
    instance table's "health"/"response time" columns have real data from
    the moment an instance starts. An Agent that isn't connected or doesn't
    answer counts as a failed attempt here: the instance can't be shown to be
    healthy.
    """
    consecutive_successes = 0
    consecutive_failures = 0
    max_attempts = health_check.healthy_threshold + health_check.unhealthy_threshold
    for _ in range(max_attempts):
        outcome = await check_instance(
            session,
            server,
            port,
            health_check.path or "/",
            health_check.timeout_seconds,
            health_check.expected_status,
            instance_id=instance_id,
        )
        if outcome is None:
            outcome = (False, "the server's agent is not connected or did not answer", None)
        healthy, detail, response_time_ms = outcome
        if healthy:
            consecutive_successes += 1
            consecutive_failures = 0
        else:
            consecutive_failures += 1
            consecutive_successes = 0

        session.add(
            HealthCheckResult(
                health_check_id=health_check.id,
                instance_id=instance_id,
                healthy=healthy,
                detail=detail,
                consecutive_failures=consecutive_failures,
                response_time_ms=response_time_ms,
                checked_at=datetime.now(UTC),
            )
        )
        session.commit()

        if consecutive_successes >= health_check.healthy_threshold:
            return True
        if consecutive_failures >= health_check.unhealthy_threshold:
            return False
        await asyncio.sleep(health_check.interval_seconds)
    return False


def prune_health_check_commands(session: Session, now: datetime | None = None) -> int:
    """Deletes check_health commands older than HEALTH_CHECK_COMMANDS_KEPT_FOR
    (their events go with them: the foreign key cascades). The results they
    carried are already stored as HealthCheckResult rows.
    """
    cutoff = (now or datetime.now(UTC)) - HEALTH_CHECK_COMMANDS_KEPT_FOR
    return (
        session.query(AgentCommand)
        .filter(
            AgentCommand.command_type == AgentCommandType.CHECK_HEALTH,
            AgentCommand.created_at < cutoff,
        )
        .delete(synchronize_session=False)
    )
