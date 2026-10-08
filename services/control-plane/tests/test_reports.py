"""Operations reports: availability, incidents, deployments, capacity, cost, roll-ups."""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select

from app.db.models.application import Instance
from app.db.models.deployment import Deployment
from app.db.models.enums import DeploymentStatus, InstanceStatus
from app.db.models.health import HealthCheck, HealthCheckResult
from app.db.models.incident import Incident
from app.db.models.metrics import MetricsSnapshot
from app.db.models.rollups import HealthDaily, MetricsDaily
from app.services import incident_service, reports_service
from tests.factories import make_application, make_release, make_server
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


def _hours_ago(hours: float) -> datetime:
    return datetime.now(UTC) - timedelta(hours=hours)


def _instance(
    db_session, application, server, release=None, status=InstanceStatus.RUNNING, port=9000
):
    release = release or make_release(db_session, application=application)
    instance = Instance(
        application_id=application.id,
        server_id=server.id,
        release_id=release.id,
        port=port,
        status=status,
        service_name=f"svc-{uuid.uuid4().hex[:6]}",
    )
    db_session.add(instance)
    db_session.flush()
    return instance


def _health(db_session, application, instance, results):
    """results: list of (hours_ago, healthy, response_ms)."""
    check = db_session.scalars(
        select(HealthCheck).where(HealthCheck.application_id == application.id)
    ).first() or HealthCheck(application_id=application.id, path="/h/")
    db_session.add(check)
    db_session.flush()
    for hours, healthy, ms in results:
        db_session.add(
            HealthCheckResult(
                health_check_id=check.id,
                instance_id=instance.id,
                healthy=healthy,
                response_time_ms=ms,
                checked_at=_hours_ago(hours),
            )
        )
    db_session.flush()


# --- incidents ---------------------------------------------------------------------------


def test_incident_statistics(db_session):
    application = make_application(db_session)
    a, _ = incident_service.open_incident(
        db_session, application, kind="a", title="a", severity="critical"
    )
    b, _ = incident_service.open_incident(
        db_session, application, kind="b", title="b", severity="warning"
    )
    c, _ = incident_service.open_incident(db_session, application, kind="c", title="c")
    a.opened_at = _hours_ago(3)
    b.opened_at = _hours_ago(2)
    incident_service.resolve(db_session, a, "auto_recovered", message="ok")
    a.resolved_at = a.opened_at + timedelta(minutes=10)
    incident_service.resolve(db_session, b, "manual", message="ok", actor_id=None)
    b.resolved_at = b.opened_at + timedelta(minutes=30)
    db_session.flush()

    stats = reports_service.incident_stats(db_session, 30, application.id)
    assert stats["total"] == 3 and stats["open"] == 1 and stats["resolved"] == 2
    assert stats["by_severity"] == {"info": 0, "warning": 2, "critical": 1}
    assert stats["auto_recovered"] == 1 and stats["auto_recovery_rate_pct"] == 50.0
    assert stats["mttr_seconds"] == 20 * 60  # mean of 10 and 30 minutes
    assert stats["longest_seconds"] == 30 * 60
    assert c.status == "open"


def test_incident_statistics_with_nothing_to_report(db_session):
    stats = reports_service.incident_stats(db_session, 30, make_application(db_session).id)
    assert stats["total"] == 0 and stats["mttr_seconds"] is None
    assert stats["auto_recovery_rate_pct"] is None and stats["mtbf_seconds"] is None


# --- deployments --------------------------------------------------------------------------


def test_deployment_failure_rate(db_session):
    application = make_application(db_session)
    release = make_release(db_session, application=application)
    for status, kind in [
        (DeploymentStatus.SUCCEEDED, "deploy"),
        (DeploymentStatus.SUCCEEDED, "blue_green"),
        (DeploymentStatus.SUCCEEDED, "deploy"),
        (DeploymentStatus.FAILED, "deploy"),
        (DeploymentStatus.IN_PROGRESS, "scale"),
    ]:
        db_session.add(
            Deployment(
                application_id=application.id,
                release_id=release.id,
                status=status,
                instance_count=1,
                kind=kind,
            )
        )
    db_session.flush()
    stats = reports_service.deployment_stats(db_session, 30, application.id)
    assert stats["total"] == 5 and stats["succeeded"] == 3 and stats["failed"] == 1
    assert stats["failure_rate_pct"] == 25.0
    assert stats["by_kind"]["deploy"] == {"succeeded": 2, "failed": 1}


# --- availability and roll-ups --------------------------------------------------------------


def test_availability_from_recent_checks(db_session):
    application, server = make_application(db_session), make_server(db_session)
    instance = _instance(db_session, application, server)
    _health(
        db_session,
        application,
        instance,
        [(1, True, 100), (2, True, 200), (3, False, None), (4, True, 300)],
    )
    data = reports_service.availability(db_session, 7, application.id)[application.id]
    assert data["checks"] == 4 and data["healthy"] == 3
    assert data["availability_pct"] == 75.0 and data["avg_response_ms"] == 200


def test_rollup_keeps_history_after_raw_results_are_pruned(db_session):
    application, server = make_application(db_session), make_server(db_session)
    instance = _instance(db_session, application, server)
    # 20 days ago: 9 healthy, 1 not (older than the raw keep window).
    _health(db_session, application, instance, [(24 * 20 + i, i != 0, 50) for i in range(10)])

    reports_service.rollup(db_session)
    daily = db_session.scalars(
        select(HealthDaily).where(HealthDaily.application_id == application.id)
    ).all()
    assert sum(d.checks for d in daily) == 10 and sum(d.healthy for d in daily) == 9

    deleted = reports_service.prune_health_results(db_session)
    assert deleted == 10
    remaining = db_session.scalar(
        select(func.count())
        .select_from(HealthCheckResult)
        .where(HealthCheckResult.instance_id == instance.id)
    )
    assert remaining == 0
    data = reports_service.availability(db_session, 30, application.id)[application.id]
    assert data["checks"] == 10 and data["availability_pct"] == 90.0


def test_rollup_never_overwrites_an_existing_day_and_prune_needs_one(db_session):
    application, server = make_application(db_session), make_server(db_session)
    instance = _instance(db_session, application, server)
    _health(db_session, application, instance, [(24 * 30, True, 10)])
    # Pruning before any roll-up must not lose data.
    assert reports_service.prune_health_results(db_session) == 0
    reports_service.rollup(db_session)
    first = db_session.scalars(select(HealthDaily)).all()[0].checks
    _health(db_session, application, instance, [(24 * 30 + 1, True, 10)])
    reports_service.rollup(db_session)
    assert db_session.scalars(select(HealthDaily)).all()[0].checks == first


# --- capacity -----------------------------------------------------------------------------------


def test_capacity_trend_and_disk_forecast(db_session):
    server = make_server(db_session)
    # Disk climbing 2 points a day for 10 finished days.
    for age in range(10, 0, -1):
        day = (datetime.now(UTC) - timedelta(days=age)).date()
        db_session.add(
            MetricsDaily(
                server_id=server.id,
                day=day,
                samples=100,
                cpu_avg=20,
                cpu_max=40,
                memory_avg=50,
                memory_max=60,
                disk_avg=50 + 2 * (10 - age),
                disk_max=70,
            )
        )
    db_session.flush()
    report = next(
        r for r in reports_service.capacity(db_session, 30) if r["server_id"] == str(server.id)
    )
    assert report["disk_trend_per_day"] == 2.0
    assert report["disk_days_to_full"] == round((100 - report["latest"]["disk_avg"]) / 2)
    assert any("fill" in w for w in report["warnings"]) == (report["disk_days_to_full"] <= 60)


def test_capacity_uses_recent_raw_snapshots_too(db_session):
    server = make_server(db_session)
    for minutes in (5, 10, 15):
        db_session.add(
            MetricsSnapshot(
                server_id=server.id,
                cpu_percent=90,
                memory_percent=40,
                disk_percent=30,
                recorded_at=datetime.now(UTC) - timedelta(minutes=minutes),
            )
        )
    db_session.flush()
    report = next(
        r for r in reports_service.capacity(db_session, 7) if r["server_id"] == str(server.id)
    )
    assert report["latest"]["cpu_avg"] == 90.0
    assert any("CPU" in w for w in report["warnings"])


# --- cost ------------------------------------------------------------------------------------------  # noqa: E501


def test_server_cost_is_shared_by_running_instances(db_session):
    server = make_server(db_session)
    reports_service.set_server_cost(db_session, server, 300.0, "usd")
    erp, lms = make_application(db_session, name="ERP"), make_application(db_session, name="LMS")
    _instance(db_session, erp, server, port=9001)
    _instance(db_session, erp, server, port=9002)
    _instance(db_session, lms, server, port=9003)
    _instance(db_session, lms, server, port=9004, status=InstanceStatus.STOPPED)

    report = reports_service.costs(db_session)
    shares = {
        a["name"]: a["monthly_cost"] for a in report["applications"] if a["name"] in ("ERP", "LMS")
    }
    assert shares == {"ERP": 200.0, "LMS": 100.0}
    row = next(s for s in report["servers"] if s["server_id"] == str(server.id))
    assert row["currency"] == "USD" and row["running_instances"] == 3


def test_an_idle_server_is_flagged_and_servers_without_a_cost_are_ignored(db_session):
    idle, free = make_server(db_session), make_server(db_session)
    reports_service.set_server_cost(db_session, idle, 80.0, "USD")
    rows = {r["server_id"]: r for r in reports_service.costs(db_session)["servers"]}
    assert rows[str(idle.id)]["idle"] is True
    assert rows[str(free.id)]["monthly_cost"] is None and rows[str(free.id)]["idle"] is False


# --- summary, digest and the API ----------------------------------------------------------------------  # noqa: E501


def test_summary_and_digest_describe_the_period(db_session):
    application, server = make_application(db_session, name="Student ERP"), make_server(db_session)
    instance = _instance(db_session, application, server)
    _health(db_session, application, instance, [(1, True, 100), (2, False, None)])
    incident_service.open_incident(db_session, application, kind="x", title="down")

    data = reports_service.summary(db_session, 7)
    row = next(a for a in data["applications"] if a["name"] == "Student ERP")
    assert row["availability_pct"] == 50.0 and row["incidents"] == 1 and row["open_incidents"] == 1
    subject, text = reports_service.digest_text(db_session, 7)
    assert "7 days" in subject and "Student ERP" in text and "50.0%" in text


def test_report_endpoints_need_login_and_cost_needs_server_rights(client, db_session):
    server = make_server(db_session)
    assert client.get("/reports/summary").status_code == 401

    login_as(client, db_session, role="Viewer")
    assert client.get("/reports/summary", params={"days": 7}).status_code == 200
    assert client.get("/reports/capacity").status_code == 200
    assert client.get("/reports/costs").status_code == 200
    assert client.get("/reports/availability").status_code == 200
    assert client.get("/reports/summary", params={"days": 0}).status_code == 422
    denied = client.put(
        f"/reports/costs/servers/{server.id}",
        json={"monthly_cost": 10, "currency": "USD"},
        headers=csrf_headers(client),
    )
    assert denied.status_code == 403

    login_as(client, db_session, role="Administrator")
    saved = client.put(
        f"/reports/costs/servers/{server.id}",
        json={"monthly_cost": 125.5, "currency": "eur"},
        headers=csrf_headers(client),
    )
    assert saved.status_code == 200 and saved.json()["currency"] == "EUR"
    assert (
        client.put(
            f"/reports/costs/servers/{server.id}",
            json={"monthly_cost": -1, "currency": "USD"},
            headers=csrf_headers(client),
        ).status_code
        == 422
    )


def test_unused_import_guard():
    assert Incident is not None
