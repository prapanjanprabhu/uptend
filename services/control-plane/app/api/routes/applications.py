import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.api.tenancy import guard_application, visible_to
from app.db.models.application import Application, Instance, Release
from app.db.models.enums import InstanceStatus, ServerOS
from app.db.models.server import Server
from app.db.session import get_db
from app.domain.app_validation import validate_application
from app.domain.uptend_yaml import UptendYamlParseError, parse_uptend_yaml
from app.repositories.application_repository import ApplicationRepository
from app.schemas.applications import (
    AnalyzeRequest,
    ApplicationOut,
    ParseErrorOut,
    ParseYamlRequest,
    ParseYamlResponse,
    SecretGenerateRequest,
    SecretKeyOut,
    SecretNamesRequest,
    SecretSetRequest,
    SourceTokenRequest,
    ValidationIssueOut,
    ValidationResponse,
)
from app.schemas.deployments import DeployTriggerResponse
from app.schemas.gateway import GatewaySyncResponse
from app.schemas.releases import ReleaseOut, ReleaseTriggerResponse, RollbackRequest
from app.schemas.scale import InstanceOut, ScaleTriggerRequest, ScaleTriggerResponse
from app.schemas.uptend_yaml import UptendYamlV1, git_origin, git_url_problem
from app.services import (
    analyze_service,
    application_service,
    audit_service,
    gateway_service,
    git_source_service,
    operations,
    scale_service,
    secret_service,
)
from app.services.operations import OperationError
from app.services.placement_service import target_server_ids

router = APIRouter(
    prefix="/applications", tags=["applications"], dependencies=[Depends(guard_application)]
)


def _application_or_404(db: Session, application_id: uuid.UUID):
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    return application


def _out(db: Session, application) -> ApplicationOut:
    with_token = git_source_service.applications_with_tokens(db, [application.id])
    return ApplicationOut.from_model(application, source_token_set=application.id in with_token)


def _check_target_servers(
    db: Session, config: UptendYamlV1, current_user: CurrentUser | None = None
) -> None:
    expected_os = (
        ServerOS.WINDOWS if config.adapter == "windows-waitress-service" else ServerOS.LINUX
    )
    for server_id in target_server_ids(config):
        server = db.get(Server, server_id)
        if server is None or server.os != expected_os:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"target server {server_id} does not exist or has the wrong OS",
            )
        if (
            current_user is not None
            and not current_user.is_platform
            and server.organisation_id != current_user.organisation_id
        ):
            # Same answer as a server that does not exist: never confirm that
            # another organisation's server id is real.
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"target server {server_id} does not exist or has the wrong OS",
            )


@router.post("/parse-yaml", response_model=ParseYamlResponse)
def parse_yaml(
    payload: ParseYamlRequest, _current_user: CurrentUser = Depends(require_permission("view"))
) -> ParseYamlResponse:
    """Parses (but never saves) a pasted/uploaded uptend.yaml — the
    dashboard wizard's "paste your uptend.yaml" step, and a quick way to
    check a file is well-formed before filling in the form manually.
    """
    try:
        config = parse_uptend_yaml(payload.yaml_text)
    except UptendYamlParseError as exc:
        return ParseYamlResponse(
            ok=False,
            errors=[ParseErrorOut(field=e["field"], message=e["message"]) for e in exc.errors],
        )
    return ParseYamlResponse(ok=True, config=config)


@router.get("", response_model=list[ApplicationOut])
def list_applications(
    db: Session = Depends(get_db), current_user: CurrentUser = Depends(require_permission("view"))
) -> list[ApplicationOut]:
    query = select(Application).order_by(Application.created_at).limit(500)
    if not current_user.is_platform:
        query = query.where(Application.organisation_id == current_user.organisation_id)
    applications = db.scalars(query).all()
    with_token = git_source_service.applications_with_tokens(db, [a.id for a in applications])
    return [ApplicationOut.from_model(a, source_token_set=a.id in with_token) for a in applications]


@router.get("/{application_id}", response_model=ApplicationOut)
def get_application(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> ApplicationOut:
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    return _out(db, application)


@router.post("", response_model=ApplicationOut, status_code=status.HTTP_201_CREATED)
def create_application(
    config: UptendYamlV1,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> ApplicationOut:
    _check_target_servers(db, config, current_user)
    try:
        application = application_service.create_application(
            db, config, organisation_id=current_user.organisation_id
        )
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="a domain hostname in this config is already in use"
        ) from exc

    audit_service.record(
        db,
        actor_id=current_user.id,
        action="application.create",
        target_type="application",
        target_id=str(application.id),
        detail={"name": application.name, "adapter": config.adapter},
    )
    return _out(db, application)


@router.patch("/{application_id}", response_model=ApplicationOut)
def update_application(
    application_id: uuid.UUID,
    config: UptendYamlV1,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> ApplicationOut:
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")

    _check_target_servers(db, config, current_user)
    targets = set(target_server_ids(config))
    active_on_removed = db.scalars(
        select(Instance).where(
            Instance.application_id == application.id,
            Instance.status.in_(
                (
                    InstanceStatus.RUNNING,
                    InstanceStatus.UNHEALTHY,
                    InstanceStatus.STARTING,
                    InstanceStatus.PENDING,
                    InstanceStatus.DRAINING,
                )
            ),
        )
    ).all()
    if any(instance.server_id not in targets for instance in active_on_removed):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            detail="stop or move the application's live instances before removing their server",
        )

    had_token = application.id in git_source_service.applications_with_tokens(db, [application.id])
    try:
        application_service.update_application(db, application, config)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="a domain hostname in this config is already in use"
        ) from exc

    audit_service.record(
        db,
        actor_id=current_user.id,
        action="application.update",
        target_type="application",
        target_id=str(application.id),
    )
    out = _out(db, application)
    if had_token and not out.source_token_set:
        audit_service.record(
            db,
            actor_id=current_user.id,
            action="application.source_token_cleared",
            target_type="application",
            target_id=str(application.id),
            detail={"reason": "the source moved to another host or is no longer Git"},
        )
    return out


@router.put("/{application_id}/source/token", status_code=status.HTTP_204_NO_CONTENT)
def set_source_token(
    application_id: uuid.UUID,
    payload: SourceTokenRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> None:
    """Stores the access token for the application's Git repository,
    encrypted. Write-only: it is never returned, only whether one is set
    (ApplicationOut.source_token_set)."""
    _application_or_404(db, application_id)
    try:
        git_source_service.set_token(db, application_id, payload.token)
    except git_source_service.GitSourceError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="application.source_token_set",
        target_type="application",
        target_id=str(application_id),
    )


@router.delete("/{application_id}/source/token", status_code=status.HTTP_204_NO_CONTENT)
def clear_source_token(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> None:
    _application_or_404(db, application_id)
    if git_source_service.clear_token(db, application_id):
        audit_service.record(
            db,
            actor_id=current_user.id,
            action="application.source_token_cleared",
            target_type="application",
            target_id=str(application_id),
        )


@router.post("/{application_id}/validate", response_model=ValidationResponse)
async def validate_application_endpoint(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> ValidationResponse:
    """Runs every check in docs/app-validation.md against the application's
    currently-saved config. Never deploys, migrates, or touches Nginx.
    """
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")

    try:
        config = application_service.config_from_application(application)
    except ValidationError as exc:
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"stored config no longer matches the current schema: {exc}",
        ) from exc

    issues = await validate_application(db, application, config)
    ok = not any(i.severity == "error" for i in issues)
    return ValidationResponse(
        ok=ok,
        issues=[
            ValidationIssueOut(field=i.field, severity=i.severity, message=i.message)
            for i in issues
        ],
    )


@router.post(
    "/{application_id}/deploy",
    response_model=DeployTriggerResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def deploy_application(
    application_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("deploy")),
    _csrf: None = Depends(verify_csrf),
):
    """Snapshots a release, runs it through venv/pip/check/migrate/
    collectstatic, and starts one Waitress instance on an automatically
    allocated port. Returns immediately (202) with the created ids — the
    actual Agent work continues in the background; poll
    `GET /deployments/{deployment_id}` for progress. See docs/app-deployment.md.
    """
    application = _application_or_404(db, application_id)
    try:
        result = operations.deploy(
            db, application, actor_id=current_user.id, spawn=background_tasks.add_task
        )
    except OperationError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    return DeployTriggerResponse(**result)


@router.post("/{application_id}/gateway/sync", response_model=GatewaySyncResponse)
async def sync_gateway_endpoint(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("deploy")),
    _csrf: None = Depends(verify_csrf),
) -> GatewaySyncResponse:
    """Re-renders and reloads this application's Nginx routing on the Gateway
    Manager from current Domain/Instance state, without running a new
    deployment. Useful after editing domain/certificate config, or to retry
    a routing sync that failed during a deploy. See docs/gateway-routing.md.
    """
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")

    result = await gateway_service.sync_gateway(db, application, actor_id=current_user.id)
    return GatewaySyncResponse(ok=result.ok, message=result.message)


@router.post(
    "/{application_id}/scale",
    response_model=ScaleTriggerResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def scale_application(
    application_id: uuid.UUID,
    payload: ScaleTriggerRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("scale")),
    _csrf: None = Depends(verify_csrf),
):
    """Reconciles the running instance count to `desired_replicas` (within
    [min_replicas, max_replicas]): starts new, health-checked instances and
    adds them to the gateway, or safely drains and stops excess ones. Returns
    immediately (202) — poll `GET /deployments/{deployment_id}` for progress
    and `GET /applications/{id}/instances` for live per-instance state. See
    docs/scaling.md.
    """
    application = _application_or_404(db, application_id)
    try:
        result = operations.scale(
            db,
            application,
            payload.desired_replicas,
            actor_id=current_user.id,
            spawn=background_tasks.add_task,
        )
    except OperationError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    return ScaleTriggerResponse(**result)


@router.post(
    "/{application_id}/releases",
    response_model=ReleaseTriggerResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def deploy_new_release(
    application_id: uuid.UUID,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("deploy")),
    _csrf: None = Depends(verify_csrf),
):
    """Blue-green update: builds a brand-new release, starts and
    health-gates `desired_replicas` instances of it on freshly reserved
    ports, and only then atomically switches Nginx and drains the previous
    release — which keeps serving, untouched, until every new instance has
    proven healthy. Requires the application to already have a first
    successful deploy (`POST /applications/{id}/deploy`). See
    docs/blue-green-deployment.md.
    """
    application = _application_or_404(db, application_id)
    try:
        result = operations.new_release(
            db, application, actor_id=current_user.id, spawn=background_tasks.add_task
        )
    except OperationError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    return ReleaseTriggerResponse(**result)


@router.post(
    "/{application_id}/rollback",
    response_model=ReleaseTriggerResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def rollback_application(
    application_id: uuid.UUID,
    payload: RollbackRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("rollback")),
    _csrf: None = Depends(verify_csrf),
):
    """Restores a previous successful release through the same health-gated
    switch `POST /releases` uses — no rebuild, since the target release's
    code is already on disk from when it was originally deployed.
    """
    application = _application_or_404(db, application_id)
    try:
        result = operations.rollback(
            db,
            application,
            payload.release_id,
            actor_id=current_user.id,
            spawn=background_tasks.add_task,
        )
    except OperationError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    return ReleaseTriggerResponse(**result)


@router.get("/{application_id}/releases", response_model=list[ReleaseOut])
def list_releases(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> list[ReleaseOut]:
    """Every release this application has ever built (subject to
    `release_retention_count` pruning) — the dashboard's rollback picker.
    """
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    releases = db.scalars(
        select(Release)
        .where(Release.application_id == application_id)
        .order_by(Release.created_at.desc())
    ).all()
    return [
        ReleaseOut(
            id=r.id,
            ref=r.ref,
            status=r.status.value,
            is_active=(r.id == application.active_release_id),
            created_at=r.created_at,
            source_commit=r.source_commit,
        )
        for r in releases
    ]


@router.get("/{application_id}/instances", response_model=list[InstanceOut])
def list_instances(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> list[InstanceOut]:
    """The dashboard's instance table: every instance (any status), its
    port/server, release, and latest health-check result.
    """
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    return [InstanceOut(**vars(view)) for view in scale_service.list_instances(db, application_id)]


def _get_instance_or_404(
    db: Session, application_id: uuid.UUID, instance_id: uuid.UUID
) -> Instance:
    instance = db.scalars(
        select(Instance).where(
            Instance.id == instance_id, Instance.application_id == application_id
        )
    ).first()
    if instance is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="instance not found")
    return instance


@router.post(
    "/{application_id}/instances/{instance_id}/restart",
    response_model=InstanceOut,
)
async def restart_instance(
    application_id: uuid.UUID,
    instance_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("restart")),
    _csrf: None = Depends(verify_csrf),
):
    """A manual, single-instance restart — administrator troubleshooting,
    distinct from scaling or self-healing's automatic recovery. See
    app/services/instance_service.py.
    """
    application = _application_or_404(db, application_id)
    instance = _get_instance_or_404(db, application_id, instance_id)
    try:
        await operations.restart_instance(db, application, instance.id, actor_id=current_user.id)
    except OperationError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    view = next(v for v in scale_service.list_instances(db, application_id) if v.id == instance.id)
    return InstanceOut(**vars(view))


@router.post(
    "/{application_id}/instances/{instance_id}/stop",
    response_model=InstanceOut,
)
async def stop_instance(
    application_id: uuid.UUID,
    instance_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("stop")),
    _csrf: None = Depends(verify_csrf),
):
    """A manual, single-instance stop. Does not adjust
    `Application.desired_replicas` — use the scale control afterward to
    formally reduce capacity, or redeploy/rescale to restore it.
    """
    application = _application_or_404(db, application_id)
    instance = _get_instance_or_404(db, application_id, instance_id)
    try:
        await operations.stop_instance(db, application, instance.id, actor_id=current_user.id)
    except OperationError as exc:
        raise HTTPException(exc.status_code, detail=exc.detail) from exc
    view = next(v for v in scale_service.list_instances(db, application_id) if v.id == instance.id)
    return InstanceOut(**vars(view))


@router.post("/analyze")
async def analyze_application_folder(
    payload: AnalyzeRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> dict:
    """Asks the target server's Agent to inspect a project folder (or a
    checkout of a Git repository) and report the settings/WSGI modules,
    requirements file, Python interpreters and the environment variables the
    project reads. Read-only; never returns .env values — see
    app/services/analyze_service.py.
    """
    server = db.get(Server, payload.server_id)
    if server is None or (
        not current_user.is_platform and server.organisation_id != current_user.organisation_id
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="server not found")
    try:
        if payload.git is None:
            return await analyze_service.analyze_folder(db, server.id, payload.path)
        token = _analysis_token(db, payload, current_user)
        problem = git_url_problem(payload.git.location, has_token=bool(token))
        if problem:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=problem)
        return await analyze_service.analyze_git(db, server.id, payload.git, token)
    except analyze_service.AnalyzeError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


def _analysis_token(db: Session, payload: AnalyzeRequest, user: CurrentUser) -> str | None:
    """The token to read the repository with: the one typed into the form,
    or the application's stored one when the repository is on the same
    host it was saved for."""
    if payload.token and payload.token.strip():
        try:
            return git_source_service.check_token(payload.token)
        except git_source_service.GitSourceError as exc:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    if payload.application_id is None or payload.git is None:
        return None
    application = db.get(Application, payload.application_id)
    if application is None or not visible_to(user, application.organisation_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    source = git_source_service.source_of(db, application.id)
    if source is None or git_origin(source.location) != git_origin(payload.git.location):
        return None
    return git_source_service.token_for(db, application.id)


@router.post("/{application_id}/secrets/generate", status_code=status.HTTP_204_NO_CONTENT)
def generate_secret(
    application_id: uuid.UUID,
    payload: SecretGenerateRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> None:
    """Stores a freshly generated random value (e.g. a Django SECRET_KEY) as
    the secret `key`. The value is never returned — it goes straight into the
    encrypted secret store."""
    if ApplicationRepository(db).get(application_id) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    secret_service.set_secret(
        db, application_id, payload.key, analyze_service.generate_secret_value()
    )
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="application.secret_generated",
        target_type="application",
        target_id=str(application_id),
        detail={"key": payload.key},
    )


@router.post("/{application_id}/secrets/import-env")
async def import_env_secrets(
    application_id: uuid.UUID,
    payload: SecretNamesRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> dict:
    """Reads the chosen keys from the project's .env on the server (via its
    Agent) and stores them encrypted as this application's secrets. Values are
    never returned to the browser."""
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")
    try:
        imported, missing = await analyze_service.import_env_values(db, application, payload.keys)
    except analyze_service.AnalyzeError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="application.secrets_imported",
        target_type="application",
        target_id=str(application_id),
        detail={"keys": imported},
    )
    return {"imported": imported, "missing": missing}


@router.post("/{application_id}/secrets", status_code=status.HTTP_204_NO_CONTENT)
def set_secret(
    application_id: uuid.UUID,
    payload: SecretSetRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> None:
    application = ApplicationRepository(db).get(application_id)
    if application is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="application not found")

    secret_service.set_secret(db, application_id, payload.key, payload.value)
    # Never include the value — see app/services/secret_service.py.
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="application.secret_set",
        target_type="application",
        target_id=str(application_id),
        detail={"key": payload.key},
    )


@router.get("/{application_id}/secrets", response_model=list[SecretKeyOut])
def list_secrets(
    application_id: uuid.UUID,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> list[SecretKeyOut]:
    records = secret_service.list_secret_keys(db, application_id)
    return [
        SecretKeyOut(key=r.key, created_at=r.created_at, updated_at=r.updated_at) for r in records
    ]


@router.delete("/{application_id}/secrets/{key}", status_code=status.HTTP_204_NO_CONTENT)
def delete_secret(
    application_id: uuid.UUID,
    key: str,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_applications")),
    _csrf: None = Depends(verify_csrf),
) -> None:
    if not secret_service.delete_secret(db, application_id, key):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="secret not found")
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="application.secret_deleted",
        target_type="application",
        target_id=str(application_id),
        detail={"key": key},
    )
