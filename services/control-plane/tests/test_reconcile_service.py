from app.db.models.application import Instance
from app.db.models.deployment import Deployment
from app.db.models.enums import DeploymentStatus, InstanceStatus, ReleaseStatus
from app.services import lock_service, reconcile_service
from tests.factories import make_application, make_release, make_server


def test_reconcile_fails_a_stuck_in_progress_deployment_and_releases_its_lock(db_session):
    application = make_application(db_session)
    release = make_release(db_session, application=application)
    deployment = Deployment(
        application_id=application.id,
        release_id=release.id,
        status=DeploymentStatus.IN_PROGRESS,
        instance_count=1,
    )
    db_session.add(deployment)
    db_session.flush()
    lock_service.acquire(db_session, application.id, "deploy")

    reconciled = reconcile_service.reconcile_stuck_deployments(db_session)

    assert reconciled == 1
    db_session.refresh(deployment)
    db_session.refresh(application)
    assert deployment.status == DeploymentStatus.FAILED
    assert deployment.failure_reason == reconcile_service.STUCK_DEPLOYMENT_REASON
    assert application.operation_lock is None


def test_reconcile_fails_pending_deployments_too(db_session):
    application = make_application(db_session)
    release = make_release(db_session, application=application)
    not_started = Deployment(
        application_id=application.id,
        release_id=release.id,
        status=DeploymentStatus.PENDING,
        instance_count=1,
    )
    db_session.add(not_started)
    db_session.flush()

    assert reconcile_service.reconcile_stuck_deployments(db_session) == 1
    db_session.refresh(not_started)
    assert not_started.status == DeploymentStatus.FAILED


def test_reconcile_fails_releases_left_unbuilt(db_session):
    application = make_application(db_session)
    building = make_release(
        db_session, application=application, ref="v3", status=ReleaseStatus.BUILDING
    )
    pending = make_release(
        db_session, application=application, ref="v2", status=ReleaseStatus.PENDING
    )
    ready = make_release(db_session, application=application, ref="v1", status=ReleaseStatus.READY)
    failed = make_release(
        db_session, application=application, ref="v0", status=ReleaseStatus.FAILED
    )

    # Also releases whose deployment a restart already failed before this
    # rule existed: nothing is building any of them now.
    assert reconcile_service.reconcile_stuck_releases(db_session) == 2

    for row in (building, pending, ready, failed):
        db_session.refresh(row)
    assert building.status == ReleaseStatus.FAILED
    assert pending.status == ReleaseStatus.FAILED
    assert ready.status == ReleaseStatus.READY
    assert failed.status == ReleaseStatus.FAILED


def test_reconcile_leaves_terminal_deployments_untouched(db_session):
    application = make_application(db_session)
    release = make_release(db_session, application=application)
    deployment = Deployment(
        application_id=application.id,
        release_id=release.id,
        status=DeploymentStatus.SUCCEEDED,
        instance_count=1,
    )
    db_session.add(deployment)
    db_session.flush()

    reconciled = reconcile_service.reconcile_stuck_deployments(db_session)

    assert reconciled == 0
    db_session.refresh(deployment)
    assert deployment.status == DeploymentStatus.SUCCEEDED


def test_reconcile_is_a_noop_when_nothing_is_stuck(db_session):
    assert reconcile_service.reconcile_stuck_deployments(db_session) == 0


def test_reconcile_fails_instances_stuck_in_a_transient_state(db_session):
    server = make_server(db_session)
    application = make_application(db_session, server_id=server.id)
    stuck_starting = Instance(
        application_id=application.id,
        server_id=server.id,
        port=9800,
        status=InstanceStatus.STARTING,
        service_name="Uptend-x-9800",
    )
    stuck_draining = Instance(
        application_id=application.id,
        server_id=server.id,
        port=9801,
        status=InstanceStatus.DRAINING,
        service_name="Uptend-x-9801",
    )
    running = Instance(
        application_id=application.id,
        server_id=server.id,
        port=9802,
        status=InstanceStatus.RUNNING,
        service_name="Uptend-x-9802",
    )
    # Created by a deploy that never got to start it; it holds port 9803.
    stuck_pending = Instance(
        application_id=application.id,
        server_id=server.id,
        port=9803,
        status=InstanceStatus.PENDING,
        service_name="Uptend-x-9803",
    )
    db_session.add_all([stuck_starting, stuck_draining, running, stuck_pending])
    db_session.flush()

    reconciled = reconcile_service.reconcile_stuck_instances(db_session)

    assert reconciled == 3
    db_session.refresh(stuck_pending)
    assert stuck_pending.status == InstanceStatus.FAILED
    db_session.refresh(stuck_starting)
    db_session.refresh(stuck_draining)
    db_session.refresh(running)
    assert stuck_starting.status == InstanceStatus.FAILED
    assert stuck_starting.failure_reason == reconcile_service.STUCK_INSTANCE_REASON
    assert stuck_draining.status == InstanceStatus.FAILED
    assert running.status == InstanceStatus.RUNNING  # untouched
