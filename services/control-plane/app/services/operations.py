"""The actions that change a running application — deploy, new release,
rollback, scale, restart and stop.

They live here, apart from the HTTP routes, because the same action can be
started from several places. Each function does the whole
job (lock, record, audit, kick off the background work) and raises
OperationError for any condition the caller should report as a conflict.

`spawn` starts the long-running part after the request returns; from a route it
is `background_tasks.add_task`.
"""

import uuid
from collections.abc import Callable
from typing import Any

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models.application import Application, Instance
from app.services import (
    application_service,
    audit_service,
    deployment_service,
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


class OperationError(Exception):
    def __init__(self, status_code: int, detail: str):
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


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
