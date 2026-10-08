"""Incident records: the service, the HTTP API, and the self-healing hooks."""

import asyncio

import pytest
from sqlalchemy import select

from app.db.models.application import Instance
from app.db.models.enums import InstanceStatus
from app.db.models.incident import Incident, IncidentEvent
from app.services import event_bus, incident_service, self_healing_service
from app.services.incident_service import IncidentError
from tests.factories import make_application
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers
from tests.test_self_healing_service import (
    _failed,
    _gateway_mock,
    _setup,
    _succeeded,
)


def _events(session, incident):
    return [
        e.event_type
        for e in session.scalars(
            select(IncidentEvent)
            .where(IncidentEvent.incident_id == incident.id)
            .order_by(IncidentEvent.occurred_at, IncidentEvent.id)
        )
    ]


# --- service ---------------------------------------------------------------------


def test_open_incident_reuses_an_unresolved_one_for_the_same_instance(db_session):
    application = make_application(db_session)
    first, created_first = incident_service.open_incident(
        db_session, application, kind="instance_unhealthy", title="down"
    )
    second, created_second = incident_service.open_incident(
        db_session, application, kind="instance_unhealthy", title="down again"
    )
    assert created_first and not created_second
    assert first.id == second.id

    incident_service.resolve(db_session, first, "manual", message="fixed")
    third, created_third = incident_service.open_incident(
        db_session, application, kind="instance_unhealthy", title="down once more"
    )
    assert created_third and third.id != first.id


def test_escalate_never_lowers_severity_and_resolve_is_idempotent(db_session):
    application = make_application(db_session)
    incident, _ = incident_service.open_incident(
        db_session, application, kind="x", title="t", severity="warning"
    )
    incident_service.escalate(db_session, incident, "critical", "gave up")
    incident_service.escalate(db_session, incident, "info", "ignored")
    assert incident.severity == "critical"

    incident_service.resolve(db_session, incident, "gave_up", message="done")
    resolved_at = incident.resolved_at
    incident_service.resolve(db_session, incident, "manual", message="again")
    assert incident.resolved_at == resolved_at
    assert incident.resolution == "gave_up"


def test_acknowledging_a_resolved_incident_is_rejected(db_session):
    application = make_application(db_session)
    incident, _ = incident_service.open_incident(db_session, application, kind="x", title="t")
    incident_service.resolve(db_session, incident, "manual", message="ok")
    with pytest.raises(IncidentError):
        incident_service.acknowledge(db_session, incident, actor_id=None)


def test_events_are_announced_on_the_bus_and_a_broken_subscriber_is_ignored(db_session):
    seen = []

    def good(session, event, payload):
        seen.append((event, payload["severity"]))

    def broken(session, event, payload):
        raise RuntimeError("subscriber bug")

    event_bus.subscribe(broken)
    event_bus.subscribe(good)
    try:
        application = make_application(db_session)
        incident, _ = incident_service.open_incident(
            db_session, application, kind="x", title="t", severity="critical"
        )
        incident_service.resolve(db_session, incident, "manual", message="ok")
    finally:
        event_bus.unsubscribe(broken)
        event_bus.unsubscribe(good)
    assert seen == [("incident.opened", "critical"), ("incident.resolved", "critical")]


def test_a_successful_deploy_resolves_the_applications_open_incidents(db_session):
    application = make_application(db_session)
    other = make_application(db_session)
    mine, _ = incident_service.open_incident(db_session, application, kind="a", title="a")
    theirs, _ = incident_service.open_incident(db_session, other, kind="a", title="a")

    count = incident_service.resolve_open_for_application(
        db_session, application.id, "redeployed", "new release"
    )
    assert count == 1
    db_session.refresh(mine)
    db_session.refresh(theirs)
    assert mine.resolution == "redeployed" and theirs.status == "open"


# --- self-healing hooks ----------------------------------------------------------


def _drive(db_session, monkeypatch, application, instance, health_check, *, submit, health):
    async def fake_submit(*a, **k):
        return submit()

    monkeypatch.setattr(
        self_healing_service.command_service, "submit_command_and_wait", fake_submit
    )
    results = iter(health)
    monkeypatch.setattr(
        self_healing_service.health_check_service,
        "wait_until_healthy",
        lambda *a, **k: next(results),
    )
    asyncio.run(
        self_healing_service.handle_unhealthy_instance(
            db_session, application, instance, health_check
        )
    )


def test_an_automatic_restart_records_and_closes_an_incident(db_session, monkeypatch):
    application, instance, health_check = _setup(db_session)
    _gateway_mock(monkeypatch)
    _drive(
        db_session,
        monkeypatch,
        application,
        instance,
        health_check,
        submit=lambda: _succeeded({"ok": True}),
        health=[True],
    )

    incident = db_session.scalars(
        select(Incident).where(Incident.application_id == application.id)
    ).one()
    assert incident.status == "resolved"
    assert incident.resolution == "auto_recovered" and incident.auto_recovered is True
    assert _events(db_session, incident) == [
        "opened",
        "removed_from_routing",
        "restart_attempted",
        "resolved",
    ]


def test_a_replacement_keeps_one_incident_and_resolves_it_as_replaced(db_session, monkeypatch):
    application, instance, health_check = _setup(db_session)
    _gateway_mock(monkeypatch)
    _drive(
        db_session,
        monkeypatch,
        application,
        instance,
        health_check,
        submit=lambda: _succeeded({"ok": True}),
        health=[False, True],
    )

    incidents = db_session.scalars(
        select(Incident).where(Incident.application_id == application.id)
    ).all()
    assert len(incidents) == 1
    incident = incidents[0]
    replacement = (
        db_session.query(Instance)
        .filter(Instance.application_id == application.id, Instance.id != instance.id)
        .one()
    )
    assert incident.instance_id == replacement.id
    assert incident.resolution == "replaced"
    assert "replaced" in _events(db_session, incident)


def test_giving_up_leaves_a_critical_open_incident(db_session, monkeypatch):
    application, instance, health_check = _setup(db_session)
    _gateway_mock(monkeypatch)
    _drive(
        db_session,
        monkeypatch,
        application,
        instance,
        health_check,
        submit=lambda: _failed("boom"),
        health=[],
    )

    db_session.refresh(instance)
    incident = db_session.scalars(
        select(Incident).where(Incident.application_id == application.id)
    ).one()
    assert instance.status == InstanceStatus.FAILED
    assert incident.status == "open" and incident.severity == "critical"
    assert "escalated" in _events(db_session, incident)


# --- HTTP API --------------------------------------------------------------------


def _open(db_session):
    application = make_application(db_session)
    incident, _ = incident_service.open_incident(
        db_session, application, kind="instance_unhealthy", title="boom", severity="critical"
    )
    return application, incident


def test_viewers_can_read_but_not_change_incidents(client, db_session):
    _, incident = _open(db_session)
    login_as(client, db_session, role="Viewer")

    assert client.get("/incidents").json()["total"] == 1
    assert client.get(f"/incidents/{incident.id}").json()["events"][0]["event_type"] == "opened"
    response = client.post(f"/incidents/{incident.id}/acknowledge", headers=csrf_headers(client))
    assert response.status_code == 403


def test_an_operator_acknowledges_comments_and_resolves(client, db_session):
    _, incident = _open(db_session)
    operator = login_as(client, db_session, role="Operator")
    headers = csrf_headers(client)

    acked = client.post(f"/incidents/{incident.id}/acknowledge", headers=headers).json()
    assert acked["status"] == "acknowledged"

    commented = client.post(
        f"/incidents/{incident.id}/comments", json={"text": "looking now"}, headers=headers
    ).json()
    assert commented["events"][-1]["actor_username"] == operator.username

    resolved = client.post(
        f"/incidents/{incident.id}/resolve", json={"note": "restarted the service"}, headers=headers
    ).json()
    assert resolved["status"] == "resolved" and resolved["resolution"] == "manual"

    again = client.post(f"/incidents/{incident.id}/resolve", json={"note": "x"}, headers=headers)
    assert again.status_code == 409


def test_list_filters_by_status_and_application(client, db_session):
    application, open_one = _open(db_session)
    other_app, closed = _open(db_session)
    incident_service.resolve(db_session, closed, "manual", message="done")
    login_as(client, db_session, role="Viewer")

    active = client.get("/incidents", params={"status": "active"}).json()
    assert [i["id"] for i in active["items"]] == [str(open_one.id)]
    by_app = client.get("/incidents", params={"application_id": str(other_app.id)}).json()
    assert [i["id"] for i in by_app["items"]] == [str(closed.id)]
    assert client.get("/incidents", params={"status": "nonsense"}).status_code == 422
    assert client.get(f"/incidents/{open_one.id}").json()["application_name"] == application.name
