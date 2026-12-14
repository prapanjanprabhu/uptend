"""Control Plane restart recovery (Phase 15) — reconciles state a crashed
or restarted process left behind. Runs once at startup, before the app
accepts any request (see app/main.py's lifespan): nothing else could have
created a fresh IN_PROGRESS deployment by that point, so every one found
here was left behind by whatever process held it before this one started —
a deploy/scale/release switch that was running when the Control Plane
stopped can never be resumed (the in-memory command-completion state
command_service relies on is gone), so the safe, honest outcome is to mark
it failed rather than leave it "in progress" forever with nothing left
actually driving it, and to free the application's operation lock
immediately rather than wait for lock_service's own stale-lock timeout.
"""

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.application import Instance, Release
from app.db.models.deployment import Deployment, DeploymentLog
from app.db.models.enums import DeploymentStatus, InstanceStatus, ReleaseStatus
from app.db.session import SessionLocal
from app.repositories.instance_repository import InstanceRepository
from app.services import lock_service
from app.services.deployment_service import transition_deployment

logger = logging.getLogger(__name__)

STUCK_DEPLOYMENT_REASON = "control plane restarted while this operation was in progress"
STUCK_INSTANCE_REASON = "control plane restarted while this instance was mid-transition"

# A deployment is PENDING only until its background task starts it, then
# IN_PROGRESS until that task ends: after a restart neither has a task left.
_STUCK_DEPLOYMENT_STATUSES = (DeploymentStatus.PENDING, DeploymentStatus.IN_PROGRESS)
# A release is PENDING or BUILDING only while a deployment's background task
# builds it; after a restart that build's result is gone for good.
_UNFINISHED_RELEASE_STATUSES = (ReleaseStatus.PENDING, ReleaseStatus.BUILDING)
STUCK_RELEASE_REASON = "control plane restarted while this release was being built"

# States only ever set by a background task that is actively driving the
# instance toward its next state (STARTING -> RUNNING, RESTARTING ->
# RUNNING, DRAINING -> STOPPED — see app/domain/state_machines.py). If the
# process restarts, that task is gone and nothing will ever move the
# instance out of this state again; discovered as a genuine orphaned-state
# bug during Phase 15 (an instance stuck in STARTING for hours after a
# container restart interrupted self-healing's _replace mid-flight — see
# docs/release.md's Phase 15 notes) — health_monitor.tick() only ever polls
# RUNNING and UNHEALTHY instances, so a STARTING/RESTARTING/DRAINING
# instance was invisible to it forever, not just until the next tick.
# PENDING too: a deploy creates its instance PENDING, holding the port, and
# starts it once the release is built. Left PENDING by a restart it kept
# that port for good (the live-port index counts every status but STOPPED
# and FAILED), so the next deploy took the next port, and enough restarts
# would use up the range.
_TRANSIENT_INSTANCE_STATUSES = (
    InstanceStatus.PENDING,
    InstanceStatus.STARTING,
    InstanceStatus.RESTARTING,
    InstanceStatus.DRAINING,
)


def reconcile_on_startup() -> int:
    session = SessionLocal()
    try:
        return (
            reconcile_stuck_deployments(session)
            + reconcile_stuck_releases(session)
            + reconcile_stuck_instances(session)
        )
    finally:
        session.close()


def reconcile_stuck_deployments(session: Session) -> int:
    stuck = session.scalars(
        select(Deployment).where(Deployment.status.in_(_STUCK_DEPLOYMENT_STATUSES))
    ).all()
    for deployment in stuck:
        deployment.failure_reason = STUCK_DEPLOYMENT_REASON
        session.add(
            DeploymentLog(
                deployment_id=deployment.id, level="error", message=STUCK_DEPLOYMENT_REASON
            )
        )
        transition_deployment(session, deployment, DeploymentStatus.FAILED)
        # force_release, not release: this recovery path never acquired the
        # lock itself (it has no fencing token) — it's clearing a lock left
        # by a process that no longer exists after a Control Plane restart,
        # not releasing one it's currently holding.
        lock_service.force_release(session, deployment.application_id)
        logger.warning(
            "reconciled stuck deployment %s (application %s) after restart",
            deployment.id,
            deployment.application_id,
        )
    session.commit()
    return len(stuck)


def reconcile_stuck_releases(session: Session) -> int:
    """Fails every release left PENDING or BUILDING. Without this one stayed
    "building" for good after a restart, though nothing would ever build it."""
    stuck = session.scalars(
        select(Release).where(Release.status.in_(_UNFINISHED_RELEASE_STATUSES))
    ).all()
    for release in stuck:
        release.status = ReleaseStatus.FAILED
        logger.warning(
            "reconciled release %s (application %s): %s",
            release.ref,
            release.application_id,
            STUCK_RELEASE_REASON,
        )
    session.commit()
    return len(stuck)


def reconcile_stuck_instances(session: Session) -> int:
    stuck = session.scalars(
        select(Instance).where(Instance.status.in_(_TRANSIENT_INSTANCE_STATUSES))
    ).all()
    for instance in stuck:
        was = instance.status.value
        instance.failure_reason = STUCK_INSTANCE_REASON
        InstanceRepository(session).transition(instance, InstanceStatus.FAILED)
        logger.warning(
            "reconciled stuck instance %s (port %d, was %s) after restart",
            instance.id,
            instance.port,
            was,
        )
    session.commit()
    return len(stuck)
