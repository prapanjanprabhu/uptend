"""The actions that change a running application — deploy, new release,
rollback, scale, restart and stop.

They live here, apart from the HTTP routes, because the same action can be
started from several places: a person's request, an approval someone grants
later, a scheduled job, or a recovery playbook. Each function does the whole
job (lock, record, audit, kick off the background work) and raises
OperationError for any condition the caller should report as a conflict.

`spawn` starts the long-running part after the request returns. From a route it
is `background_tasks.add_task`; from a background loop use `spawn_in_loop`.
"""

import asyncio
import inspect
import uuid
from collections.abc import Callable
from typing import Any

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.application import Application, Instance
from app.db.models.enums import InstanceStatus
from app.db.session import SessionLocal
from app.services import (
    application_service,
    audit_service,
    deployment_service,
    event_bus,
    instance_service,
    lock_service,
    release_service,
    scale_service,
)
from app.services.deployment_service import DeploymentSetupError
from app.services.instance_service import InstanceActionError
from app.services.lock_service import OperationLockHeldError
from app.services.release_service import MIGRATION_WARNING, ReleaseSetupError
from app.services.scale_service import ScaleSetupError

Spawn = Callable[..., Any]

# Action names used by approval policies and API permission checks.
ACTIONS = ("deploy", "release", "rollback", "scale", "restart", "stop", "rolling_restart")


class OperationError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def spawn_in_loop(fn: Callable[..., Any], *args: Any) -> None:
    """Run `fn` after the caller returns, from code that has no request to hang
    a BackgroundTask on (a scheduler or recovery loop)."""
    if inspect.iscoroutinefunction(fn):
        asyncio.get_running_loop().create_task(fn(*args))
    else:
        asyncio.get_running_loop().create_task(asyncio.to_thread(fn, *args))


def _config(application: Application):
    try:
        return application_service.config_from_application(application)
    except ValidationError as exc:
        raise OperationError(
            500, f"stored config no longer matches the current schema: {exc}"
        ) from exc


def _lock(db: Session, application: Application, name: str) -> str:
    try:
        return lock_service.acquire(db, application.id, name)
    except OperationLockHeldError as exc:
        raise OperationError(409, str(exc)) from exc


def deploy(
    db: Session, application: Application, *, actor_id: uuid.UUID | None, spawn: Spawn
) -> dict:
    config = _config(application)
    lock_token = _lock(db, application, "deploy")
    try:
        deployment = deployment_service.start_deployment(db, application, config, actor_id=actor_id)
    except DeploymentSetupError as exc:
        lock_service.release(db, application.id, lock_token)
        raise OperationError(409, str(exc)) from exc

    instance = db.scalars(
        select(Instance).where(Instance.release_id == deployment.release_id)
    ).first()
    audit_service.record(
        db,
        actor_id=actor_id,
        action="application.deploy_triggered",
        target_type="application",
        target_id=str(application.id),
        detail={"deployment_id": str(deployment.id), "port": instance.port},
    )
    spawn(deployment_service.run_deployment, db, deployment.id, lock_token)
    return {
        "deployment_id": deployment.id,
        "release_id": deployment.release_id,
        "instance_id": instance.id,
        "port": instance.port,
        "service_name": instance.service_name,
    }


def new_release(
    db: Session, application: Application, *, actor_id: uuid.UUID | None, spawn: Spawn
) -> dict:
    config = _config(application)
    lock_token = _lock(db, application, "deploy")
    try:
        deployment = release_service.start_new_release(db, application, config, actor_id=actor_id)
    except ReleaseSetupError as exc:
        lock_service.release(db, application.id, lock_token)
        raise OperationError(409, str(exc)) from exc

    audit_service.record(
        db,
        actor_id=actor_id,
        action="application.release_triggered",
        target_type="application",
        target_id=str(application.id),
        detail={"deployment_id": str(deployment.id), "release_id": str(deployment.release_id)},
    )
    spawn(release_service.run_release_switch, db, deployment.id, lock_token)
    return {"deployment_id": deployment.id, "warnings": [MIGRATION_WARNING]}


def rollback(
    db: Session,
    application: Application,
    release_id: uuid.UUID,
    *,
    actor_id: uuid.UUID | None,
    spawn: Spawn,
) -> dict:
    lock_token = _lock(db, application, "deploy")
    try:
        deployment = release_service.start_rollback(db, application, release_id, actor_id=actor_id)
    except ReleaseSetupError as exc:
        lock_service.release(db, application.id, lock_token)
        raise OperationError(409, str(exc)) from exc

    audit_service.record(
        db,
        actor_id=actor_id,
        action="application.rollback_triggered",
        target_type="application",
        target_id=str(application.id),
        detail={"deployment_id": str(deployment.id), "release_id": str(release_id)},
    )
    spawn(release_service.run_release_switch, db, deployment.id, lock_token)
    return {"deployment_id": deployment.id, "warnings": []}


def scale(
    db: Session,
    application: Application,
    desired_replicas: int,
    *,
    actor_id: uuid.UUID | None,
    spawn: Spawn,
) -> dict:
    lock_token = _lock(db, application, "scale")
    try:
        deployment = scale_service.start_scale(db, application, desired_replicas, actor_id=actor_id)
    except ScaleSetupError as exc:
        lock_service.release(db, application.id, lock_token)
        raise OperationError(409, str(exc)) from exc

    audit_service.record(
        db,
        actor_id=actor_id,
        action="application.scale_triggered",
        target_type="application",
        target_id=str(application.id),
        detail={"deployment_id": str(deployment.id), "desired_replicas": desired_replicas},
    )
    spawn(scale_service.run_scale, db, deployment.id, lock_token)
    return {"deployment_id": deployment.id, "desired_replicas": desired_replicas}


def _instance(db: Session, application: Application, instance_id: uuid.UUID) -> Instance:
    instance = db.get(Instance, instance_id)
    if instance is None or instance.application_id != application.id:
        raise OperationError(404, "instance not found")
    return instance


async def restart_instance(
    db: Session, application: Application, instance_id: uuid.UUID, *, actor_id: uuid.UUID | None
) -> Instance:
    instance = _instance(db, application, instance_id)
    try:
        await instance_service.restart_instance(db, application, instance)
    except InstanceActionError as exc:
        raise OperationError(409, str(exc)) from exc
    audit_service.record(
        db,
        actor_id=actor_id,
        action="instance.restart",
        target_type="instance",
        target_id=str(instance.id),
        detail={"port": instance.port},
    )
    return instance


async def stop_instance(
    db: Session, application: Application, instance_id: uuid.UUID, *, actor_id: uuid.UUID | None
) -> Instance:
    instance = _instance(db, application, instance_id)
    try:
        await instance_service.stop_instance(db, application, instance)
    except InstanceActionError as exc:
        raise OperationError(409, str(exc)) from exc
    audit_service.record(
        db,
        actor_id=actor_id,
        action="instance.stop",
        target_type="instance",
        target_id=str(instance.id),
        detail={"port": instance.port},
    )
    return instance


async def _rolling_restart_task(application_id: uuid.UUID, pause_seconds: int, label: str) -> None:
    """Restart the running instances one at a time, waiting between them so the
    others keep serving. Uses its own session: it outlives whoever started it."""
    session = SessionLocal()
    try:
        application = session.get(Application, application_id)
        if application is None:
            return
        ids = [
            i.id
            for i in session.scalars(
                select(Instance).where(
                    Instance.application_id == application_id,
                    Instance.status == InstanceStatus.RUNNING,
                )
            ).all()
        ]
        for position, instance_id in enumerate(ids):
            try:
                await restart_instance(session, application, instance_id, actor_id=None)
                session.commit()
            except OperationError as exc:
                session.rollback()
                event_bus.emit(
                    session,
                    "job.failed",
                    {
                        "name": label,
                        "status": "failed",
                        "message": f"Stopped after {position} of {len(ids)} instances: "
                        f"{exc.detail}",
                    },
                )
                session.commit()
                return
            if position < len(ids) - 1 and pause_seconds:
                await asyncio.sleep(pause_seconds)
    finally:
        session.close()


def rolling_restart(
    db: Session, application: Application, pause_seconds: int, *, spawn: Spawn
) -> dict:
    """Start restarting every running instance, one at a time."""
    running = db.scalars(
        select(Instance).where(
            Instance.application_id == application.id, Instance.status == InstanceStatus.RUNNING
        )
    ).all()
    if not running:
        raise OperationError(409, "there are no running instances to restart")
    spawn(
        _rolling_restart_task,
        application.id,
        pause_seconds,
        f"Rolling restart of {application.name}",
    )
    return {"instances": len(running), "pause_seconds": pause_seconds}


async def execute(
    db: Session,
    action: str,
    application: Application,
    payload: dict,
    *,
    actor_id: uuid.UUID | None,
    spawn: Spawn,
) -> dict:
    """Run an approved action from its stored payload. Returns a small JSON-safe
    result describing what was started."""
    if action == "deploy":
        result = deploy(db, application, actor_id=actor_id, spawn=spawn)
    elif action == "release":
        result = new_release(db, application, actor_id=actor_id, spawn=spawn)
    elif action == "rollback":
        result = rollback(
            db, application, uuid.UUID(payload["release_id"]), actor_id=actor_id, spawn=spawn
        )
    elif action == "scale":
        result = scale(
            db, application, int(payload["desired_replicas"]), actor_id=actor_id, spawn=spawn
        )
    elif action == "rolling_restart":
        result = rolling_restart(
            db, application, int(payload.get("pause_seconds", 30)), spawn=spawn
        )
    elif action == "restart":
        instance = await restart_instance(
            db, application, uuid.UUID(payload["instance_id"]), actor_id=actor_id
        )
        result = {"instance_id": instance.id}
    elif action == "stop":
        instance = await stop_instance(
            db, application, uuid.UUID(payload["instance_id"]), actor_id=actor_id
        )
        result = {"instance_id": instance.id}
    else:
        raise OperationError(422, f"unknown action {action!r}")
    return {k: (str(v) if isinstance(v, uuid.UUID) else v) for k, v in result.items()}
