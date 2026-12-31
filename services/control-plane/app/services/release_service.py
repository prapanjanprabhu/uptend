"""Blue-green release deploys and rollback — see docs/blue-green-deployment.md.

Reuses the Deployment/DeploymentStep/DeploymentLog tables (`kind`
`"blue_green"` or `"rollback"`). Unlike a plain scale-up (Phase 9), a
blue-green switch is all-or-nothing: every one of the new release's
instances must pass its health gate before *any* traffic moves — a single
failure aborts the whole switch, stops whatever new instances it started,
and leaves the currently active release exactly as it was. Nginx activation
is atomic too: the Gateway Manager's own `nginx -t`/restore-on-failure
(Phase 8) means a bad config for the new release can never replace the
working one, and this module additionally reverts `active_release_id` if
that happens so the database matches what's actually being routed.
"""

import asyncio
import uuid
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.application import Application, Instance, Release, Source
from app.db.models.deployment import Deployment
from app.db.models.enums import (
    AgentCommandType,
    AgentStatus,
    DeploymentStatus,
    InstanceStatus,
    ReleaseStatus,
)
from app.db.models.health import HealthCheck
from app.db.models.server import Server
from app.repositories.agent_repository import AgentRepository
from app.repositories.deployment_repository import DeploymentRepository
from app.repositories.instance_repository import InstanceRepository
from app.schemas.uptend_yaml import UptendYamlV1
from app.services import (
    application_service,
    command_service,
    gateway_service,
    health_check_service,
    lock_service,
    placement_service,
)
from app.services.deployment_service import (
    DeploymentSetupError,
    _allocate_instance,
    _build_start_instance_payload,
    _build_stop_instance_payload,
    ensure_release_artifact,
    transition_deployment,
)
from app.services.scale_service import _log, _persist_instance_command_outcome

MIGRATION_WARNING = (
    "This deploy runs migrations against the shared database while the previous "
    "release may still be briefly serving traffic. Follow expand/migrate/contract: "
    "this release should only ADD nullable columns, new tables, or backward-compatible "
    "changes — never remove or rename anything the previous release's code still reads. "
    "Remove old schema only in a LATER release, once no running instance depends on it. "
    "See docs/blue-green-deployment.md."
)

# The new release's instances are never routed to until every one of them is
# healthy, so a batch that gets aborted mid-way was never serving traffic —
# no drain wait is needed to stop them. The *old* release's instances, which
# genuinely were serving until the switch, get this same grace period
# Phase 9's scale-down uses.
DEFAULT_DRAIN_TIMEOUT_SECONDS = 15


class ReleaseSetupError(Exception):
    """A problem that prevents even starting a blue-green deploy/rollback —
    surfaced as a 4xx, never turned into a Deployment row that immediately
    fails.
    """


def _require_agent(session: Session, application: Application):
    if application.active_release_id is None:
        raise ReleaseSetupError(
            "application has no active release yet — deploy it first with "
            "POST /applications/{id}/deploy"
        )
    config = application_service.config_from_application(application)
    if (
        not placement_service.target_server_ids(config)
        or application.port_range_start is None
        or application.port_range_end is None
    ):
        raise ReleaseSetupError("application has no target server or port range configured")
    first_agent = None
    for server_id in placement_service.target_server_ids(config):
        agent = AgentRepository(session).get_by_server_id(server_id)
        if agent is None or agent.status != AgentStatus.CONNECTED:
            raise ReleaseSetupError(f"the Agent on target server {server_id} is not connected")
        reason = placement_service.agent_unsupported(agent, config, server_id)
        if reason:
            raise ReleaseSetupError(reason)
        if first_agent is None:
            first_agent = agent
    return first_agent


def start_new_release(
    session: Session, application: Application, config: UptendYamlV1, *, actor_id: uuid.UUID | None
) -> Deployment:
    """Builds and health-gates a brand-new release, then atomically switches
    Nginx to it and drains the previous one. Caller must hold the
    application's operation lock (acquired by the route before calling).
    """
    _require_agent(session, application)
    source = session.scalars(select(Source).where(Source.application_id == application.id)).first()
    if source is None:
        raise ReleaseSetupError("application has no source configured")

    release_version = datetime.now(UTC).strftime("%Y%m%d%H%M%S")
    release = Release(
        application_id=application.id,
        source_id=source.id,
        ref=release_version,
        status=ReleaseStatus.PENDING,
    )
    session.add(release)
    session.flush()

    deployment = Deployment(
        application_id=application.id,
        release_id=release.id,
        status=DeploymentStatus.PENDING,
        instance_count=application.desired_replicas,
        kind="blue_green",
        created_by=actor_id,
    )
    session.add(deployment)
    session.flush()
    transition_deployment(session, deployment, DeploymentStatus.IN_PROGRESS, actor_id=actor_id)
    session.commit()
    return deployment


def _is_built(
    release: Release, adapter: str, runtime: str | None = "python", hosting: str | None = None
) -> bool:
    """Whether the release's code is still on a server, ready to switch to,
    built for the runtime (and .NET hosting) the application uses now."""
    return any(
        placement_service.artifact_ready(artifact, adapter, runtime, hosting)
        for artifact in (release.server_artifacts or {}).values()
    ) or placement_service.artifact_ready(
        {
            "release_dir": release.release_dir,
            "venv_python": release.venv_python,
            "image_ref": release.image_ref,
        },
        adapter,
        runtime,
        hosting,
    )


def find_rollback_target(
    session: Session, application: Application, failing_release_id: uuid.UUID | None
) -> Release | None:
    """The newest earlier release that finished building and is still on disk,
    i.e. what a rollback would go back to; None when there is nothing safe to
    return to."""
    config = application_service.config_from_application(application)
    failing = session.get(Release, failing_release_id) if failing_release_id else None
    query = select(Release).where(
        Release.application_id == application.id, Release.status == ReleaseStatus.READY
    )
    if failing is not None:
        query = query.where(Release.id != failing.id, Release.created_at < failing.created_at)
    elif application.active_release_id is not None:
        query = query.where(Release.id != application.active_release_id)
    for candidate in session.scalars(query.order_by(Release.created_at.desc())).all():
        if _is_built(
            candidate,
            config.adapter,
            placement_service.native_runtime(config),
            placement_service.native_hosting(config),
        ):
            return candidate
    return None


def start_rollback(
    session: Session,
    application: Application,
    target_release_id: uuid.UUID,
    *,
    actor_id: uuid.UUID | None,
) -> Deployment:
    """Re-runs the same health-gated switch against a previously-successful
    release's already-built code (no deploy_release rebuild needed).
    """
    _require_agent(session, application)
    target = session.get(Release, target_release_id)
    if target is None or target.application_id != application.id:
        raise ReleaseSetupError("release not found for this application")
    if target.id == application.active_release_id:
        raise ReleaseSetupError("that release is already active")
    config = application_service.config_from_application(application)
    if target.status != ReleaseStatus.READY or not _is_built(
        target,
        config.adapter,
        placement_service.native_runtime(config),
        placement_service.native_hosting(config),
    ):
        raise ReleaseSetupError(
            "release is not available to roll back to "
            "(never finished building, or has since been pruned)"
        )

    deployment = Deployment(
        application_id=application.id,
        release_id=target.id,
        status=DeploymentStatus.PENDING,
        instance_count=application.desired_replicas,
        kind="rollback",
        created_by=actor_id,
    )
    session.add(deployment)
    session.flush()
    transition_deployment(session, deployment, DeploymentStatus.IN_PROGRESS, actor_id=actor_id)
    session.commit()
    return deployment


async def _build_release(
    session: Session,
    deployment: Deployment,
    application: Application,
    release: Release,
    config,
    agent,
    server_id: uuid.UUID | None = None,
) -> bool:
    was_ready = release.status == ReleaseStatus.READY
    if not was_ready:
        release.status = ReleaseStatus.BUILDING
        session.commit()
    ok = await ensure_release_artifact(
        session, deployment, application, release, config, agent, server_id or config.server_id
    )
    release.status = ReleaseStatus.READY if ok or was_ready else ReleaseStatus.FAILED
    session.commit()
    return ok


async def _stop_instances(
    session: Session, deployment: Deployment, agent, instances: list[Instance], config
) -> None:
    for instance in instances:
        instance_agent = AgentRepository(session).get_by_server_id(instance.server_id)
        if instance_agent is None:
            InstanceRepository(session).transition(instance, InstanceStatus.FAILED)
            session.commit()
            continue
        stop_command = await command_service.submit_command_and_wait(
            session,
            instance_agent,
            AgentCommandType.STOP_INSTANCE,
            _build_stop_instance_payload(instance, config),
            idempotency_key=f"abort-stop-instance:{instance.id}",
            ttl_seconds=60,
            wait_seconds=45.0,
        )
        stop_ok = _persist_instance_command_outcome(
            session, deployment, stop_command, port=instance.port
        )
        if not stop_ok and instance.status == InstanceStatus.RUNNING:
            InstanceRepository(session).transition(instance, InstanceStatus.DRAINING)
        InstanceRepository(session).transition(
            instance, InstanceStatus.STOPPED if stop_ok else InstanceStatus.FAILED
        )
        session.commit()


async def _start_and_health_gate(
    session: Session,
    deployment: Deployment,
    application: Application,
    release: Release,
    config,
    agent,
    *,
    server_id: uuid.UUID,
    port_start: int,
    port_end: int,
    count: int | None = None,
) -> list[Instance] | None:
    """Starts and health-verifies every new instance the switch needs.
    Returns None (having already stopped anything it started) the moment a
    single one fails — an all-or-nothing gate, never a partial cutover.
    """
    health_check = session.scalars(
        select(HealthCheck).where(HealthCheck.application_id == application.id)
    ).first()
    server = session.get(Server, server_id)
    started: list[Instance] = []

    for _ in range(deployment.instance_count if count is None else count):
        try:
            instance = _allocate_instance(
                session,
                application=application,
                release=release,
                server_id=server_id,
                port_start=port_start,
                port_end=port_end,
            )
        except DeploymentSetupError as exc:
            _log(session, deployment, "error", str(exc))
            await _stop_instances(session, deployment, agent, started, config)
            return None

        instance.deployment_id = deployment.id
        InstanceRepository(session).transition(instance, InstanceStatus.STARTING)
        session.commit()

        start_payload = _build_start_instance_payload(session, release, instance, config)
        start_command = await command_service.submit_command_and_wait(
            session,
            agent,
            AgentCommandType.START_INSTANCE,
            start_payload,
            idempotency_key=f"start-instance:{instance.id}",
            ttl_seconds=200,
            wait_seconds=180.0,
        )
        start_ok = _persist_instance_command_outcome(
            session, deployment, start_command, port=instance.port
        )
        if not start_ok:
            InstanceRepository(session).transition(instance, InstanceStatus.FAILED)
            session.commit()
            await _stop_instances(session, deployment, agent, started, config)
            return None

        healthy = True
        if health_check is not None and server is not None:
            healthy = await health_check_service.wait_until_healthy(
                session,
                health_check,
                instance.id,
                server=server,
                port=instance.port,
            )
        if not healthy:
            _log(
                session,
                deployment,
                "error",
                f"instance on port {instance.port} did not become healthy in time",
            )
            InstanceRepository(session).transition(instance, InstanceStatus.FAILED)
            session.commit()
            await _stop_instances(session, deployment, agent, started, config)
            return None

        InstanceRepository(session).transition(instance, InstanceStatus.RUNNING)
        session.commit()
        started.append(instance)

    return started


async def _drain_old_release(
    session: Session,
    deployment: Deployment,
    application: Application,
    agent,
    old_release_id: uuid.UUID,
    config,
) -> None:
    old_instances = session.scalars(
        select(Instance).where(
            Instance.release_id == old_release_id, Instance.status == InstanceStatus.RUNNING
        )
    ).all()
    if not old_instances:
        return

    for instance in old_instances:
        InstanceRepository(session).transition(instance, InstanceStatus.DRAINING)
    session.commit()

    # The gateway already reflects only the new release by the time this is
    # called, so these are already excluded from the upstream — this wait
    # just lets requests already in flight on existing connections finish.
    await asyncio.sleep(DEFAULT_DRAIN_TIMEOUT_SECONDS)

    for instance in old_instances:
        instance_agent = AgentRepository(session).get_by_server_id(instance.server_id)
        if instance_agent is None:
            InstanceRepository(session).transition(instance, InstanceStatus.FAILED)
            session.commit()
            continue
        stop_command = await command_service.submit_command_and_wait(
            session,
            instance_agent,
            AgentCommandType.STOP_INSTANCE,
            _build_stop_instance_payload(instance, config),
            idempotency_key=f"stop-instance:{instance.id}",
            ttl_seconds=60,
            wait_seconds=45.0,
        )
        stop_ok = _persist_instance_command_outcome(
            session, deployment, stop_command, port=instance.port
        )
        InstanceRepository(session).transition(
            instance, InstanceStatus.STOPPED if stop_ok else InstanceStatus.FAILED
        )
        session.commit()


async def _prune_old_releases(
    session: Session, application: Application, deployment: Deployment, agent, config: UptendYamlV1
) -> None:
    keep = max(application.release_retention_count, 1)
    releases = session.scalars(
        select(Release)
        .where(Release.application_id == application.id, Release.status == ReleaseStatus.READY)
        .order_by(Release.created_at.desc())
    ).all()
    for release in releases[keep:]:
        if release.id == application.active_release_id:
            continue  # defensive — should never happen, the active one is always the newest
        built_tag = f"uptend-{application.slug}:{release.ref}"
        artifacts = release.server_artifacts or (
            {str(application.server_id): {"image_ref": release.image_ref}}
            if application.server_id
            else {}
        )
        if config.adapter == "linux-docker" and any(
            artifact.get("image_ref") == built_tag for artifact in artifacts.values()
        ):
            # Refuse to delete a tag another retained release still records.
            shared = session.scalars(
                select(Release).where(Release.id != release.id, Release.image_ref == built_tag)
            ).first()
            if shared is not None:
                _log(
                    session,
                    deployment,
                    "warning",
                    f"kept image {built_tag}: another release uses it",
                )
                continue
            cleanup_ok = True
            for server_key, artifact in artifacts.items():
                if artifact.get("image_ref") != built_tag:
                    continue
                target_agent = AgentRepository(session).get_by_server_id(uuid.UUID(server_key))
                if target_agent is None or target_agent.status != AgentStatus.CONNECTED:
                    cleanup_ok = False
                    break
                try:
                    command = await command_service.submit_command_and_wait(
                        session,
                        target_agent,
                        AgentCommandType.DEPLOY_RELEASE,
                        {
                            "operation": "cleanup_image",
                            "adapter": "linux-docker",
                            "app_slug": application.slug,
                            "release_version": release.ref,
                        },
                        idempotency_key=f"cleanup-image:{release.id}:{server_key}:{uuid.uuid4()}",
                        ttl_seconds=120,
                        wait_seconds=90.0,
                    )
                    if command.status.value != "succeeded" or not (command.result or {}).get("ok"):
                        cleanup_ok = False
                        break
                    # A later host can still fail cleanup. Record the tag
                    # already removed here so rollback never assumes it is
                    # present on this server.
                    artifacts = {**artifacts, server_key: {**artifact, "image_ref": None}}
                    release.server_artifacts = artifacts
                    if str(application.server_id) == server_key:
                        release.image_ref = None
                    session.commit()
                except Exception:
                    cleanup_ok = False
                    break
            if not cleanup_ok:
                _log(session, deployment, "warning", f"kept image {built_tag}: cleanup failed")
                continue
        # Pulled digest references may be shared by other apps; leave their
        # cached image in Docker while pruning the release record.
        session.delete(release)
    session.commit()


async def _fail(
    session: Session,
    deployment: Deployment,
    reason: str,
    *,
    agent=None,
    cleanup_release: Release | None = None,
    cleanup_instances: list[Instance] | None = None,
    config=None,
) -> None:
    if cleanup_instances and agent is not None:
        await _stop_instances(session, deployment, agent, cleanup_instances, config)
    if cleanup_release is not None and cleanup_release.status != ReleaseStatus.READY:
        cleanup_release.status = ReleaseStatus.FAILED
    deployment.failure_reason = reason
    _log(session, deployment, "error", reason)
    transition_deployment(session, deployment, DeploymentStatus.FAILED)
    session.commit()


async def run_release_switch(
    session: Session, deployment_id: uuid.UUID, lock_token: datetime
) -> None:
    """The blue-green/rollback pipeline. Runs as a FastAPI BackgroundTask —
    see `start_new_release`/`start_rollback`. Always releases the
    application's operation lock on the way out, whatever the outcome.
    """
    deployment = DeploymentRepository(session).get(deployment_id)
    if deployment is None:
        return
    try:
        application = session.get(Application, deployment.application_id)
        release = session.get(Release, deployment.release_id)
        if application is None or release is None:
            return
        config = application_service.config_from_application(application)
        targets = placement_service.target_server_ids(config)
        if (
            not targets
            or application.port_range_start is None
            or application.port_range_end is None
        ):
            await _fail(session, deployment, "application is missing its server or port range")
            return
        port_range_start = application.port_range_start
        port_range_end = application.port_range_end

        agents = {}
        for server_id in targets:
            agent = AgentRepository(session).get_by_server_id(server_id)
            if agent is None or agent.status != AgentStatus.CONNECTED:
                await _fail(session, deployment, f"the Agent on server {server_id} disconnected")
                return
            agents[server_id] = agent

        # Build on each host before starting any new instance. For rollback,
        # an old release may need to be materialized on a newly added host.
        for server_id in targets[: min(deployment.instance_count, len(targets))]:
            if not await _build_release(
                session, deployment, application, release, config, agents[server_id], server_id
            ):
                await _fail(session, deployment, "release build failed", cleanup_release=release)
                return

        new_instances = []
        for slot in range(deployment.instance_count):
            server_id = targets[slot % len(targets)]
            started = await _start_and_health_gate(
                session,
                deployment,
                application,
                release,
                config,
                agents[server_id],
                server_id=server_id,
                port_start=port_range_start,
                port_end=port_range_end,
                count=1,
            )
            if started is None:
                await _fail(
                    session,
                    deployment,
                    "one or more new instances failed to start or become healthy",
                    agent=agents[targets[0]],
                    cleanup_release=release,
                    cleanup_instances=new_instances,
                    config=config,
                )
                return
            new_instances.extend(started)

        old_release_id = application.active_release_id
        application.active_release_id = release.id
        session.commit()

        if config.domain is not None:
            result = await gateway_service.sync_gateway(
                session, application, actor_id=deployment.created_by
            )
            if not result.ok:
                # The Gateway Manager already restored the previous working
                # Nginx config on its own (Phase 8) — keep the database in
                # sync with what's actually being routed.
                application.active_release_id = old_release_id
                session.commit()
                await _fail(
                    session,
                    deployment,
                    f"gateway rejected the new release, traffic was not switched: {result.message}",
                    agent=agents[targets[0]],
                    cleanup_release=release,
                    cleanup_instances=new_instances,
                    config=config,
                )
                return

        if old_release_id is not None:
            await _drain_old_release(
                session, deployment, application, agents[targets[0]], old_release_id, config
            )

        await _prune_old_releases(session, application, deployment, agents[targets[0]], config)
        transition_deployment(session, deployment, DeploymentStatus.SUCCEEDED)
        session.commit()
    finally:
        lock_service.release(session, deployment.application_id, lock_token)
