from app.db.models.deployment import Deployment
from app.db.models.enums import DeploymentStatus, ReleaseStatus
from tests.factories import make_application, make_release
from tests.support.auth import login_as


def test_list_deployments_includes_application_name_and_kind(client, db_session):
    login_as(client, db_session, role="Administrator", username="admin-dep-1")

    application = make_application(db_session, name="Deployments List Test")
    release = make_release(
        db_session, application=application, ref="v1", status=ReleaseStatus.READY
    )
    deployment = Deployment(
        application_id=application.id,
        release_id=release.id,
        status=DeploymentStatus.PENDING,
        instance_count=1,
        kind="deploy",
    )
    db_session.add(deployment)
    db_session.commit()

    listing = client.get("/deployments")
    assert listing.status_code == 200
    entries = [e for e in listing.json() if e["id"] == str(deployment.id)]
    assert len(entries) == 1
    entry = entries[0]
    assert entry["application_name"] == "Deployments List Test"
    assert entry["release_version"] == "v1"
    assert entry["kind"] == "deploy"
    assert entry["status"] == "pending"
    assert "created_at" in entry and "updated_at" in entry


def test_list_deployments_requires_view_permission(client, db_session):
    response = client.get("/deployments")
    assert response.status_code == 401


def test_deployment_stats_count_every_deployment_by_status(client, db_session):
    login_as(client, db_session, role="Administrator", username="admin-dep-stats")
    before = client.get("/deployments/stats").json()

    application = make_application(db_session, name="Deployment Stats Test")
    release = make_release(
        db_session, application=application, ref="v1", status=ReleaseStatus.READY
    )
    # More than the list's 200-row cap, so the totals must not come from the list.
    statuses = [DeploymentStatus.SUCCEEDED] * 199 + [
        DeploymentStatus.FAILED,
        DeploymentStatus.IN_PROGRESS,
    ]
    for deployment_status in statuses:
        db_session.add(
            Deployment(
                application_id=application.id,
                release_id=release.id,
                status=deployment_status,
                instance_count=1,
                kind="deploy",
            )
        )
    db_session.commit()

    response = client.get("/deployments/stats")
    assert response.status_code == 200
    after = response.json()
    assert after["total"] - before["total"] == 201
    assert after["by_status"]["succeeded"] - before["by_status"]["succeeded"] == 199
    assert after["by_status"]["failed"] - before["by_status"]["failed"] == 1
    assert after["by_status"]["in_progress"] - before["by_status"]["in_progress"] == 1
    assert set(after["by_status"]) == {s.value for s in DeploymentStatus}
    assert len(client.get("/deployments").json()) == 200


def test_deployment_stats_requires_view_permission(client):
    assert client.get("/deployments/stats").status_code == 401
