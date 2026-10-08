"""Approvals: policies, the 202 "needs approval" response, deciding, and proposals."""

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.db.models.approval import ApprovalRequest
from app.db.models.audit import AuditLog
from app.services import approval_service, incident_service, operations
from tests.factories import make_application, make_release
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


@pytest.fixture()
def executed(monkeypatch):
    """Replace the real action runner with one that records what it was asked to run."""
    calls = []

    async def fake_execute(db, action, application, payload, *, actor_id, spawn):
        calls.append({"action": action, "payload": payload, "actor_id": actor_id})
        return {"started": action}

    monkeypatch.setattr(operations, "execute", fake_execute)
    return calls


def _require(client, action, **extra):
    return client.put(
        "/approvals/policies",
        json={"action": action, "required": True, **extra},
        headers=csrf_headers(client),
    )


# --- policies -----------------------------------------------------------------------


def test_only_an_administrator_can_set_a_policy(client, db_session):
    login_as(client, db_session, role="Operator")
    assert _require(client, "deploy").status_code == 403
    login_as(client, db_session, role="Administrator")
    saved = _require(client, "deploy")
    assert saved.status_code == 200 and saved.json()["required"] is True
    assert _require(client, "not-an-action").status_code == 422


def test_an_application_policy_overrides_the_default(client, db_session):
    app_a, app_b = make_application(db_session), make_application(db_session)
    login_as(client, db_session, role="Administrator")
    _require(client, "scale")
    client.put(
        "/approvals/policies",
        json={"action": "scale", "required": False, "application_id": str(app_b.id)},
        headers=csrf_headers(client),
    )
    assert approval_service.policy_for(db_session, "scale", app_a.id).required is True
    assert approval_service.policy_for(db_session, "scale", app_b.id).required is False
    assert approval_service.policy_for(db_session, "deploy", app_a.id) is None


def test_setting_a_policy_twice_updates_it_instead_of_duplicating(client, db_session):
    login_as(client, db_session, role="Administrator")
    first = _require(client, "stop").json()
    second = _require(client, "stop", expires_minutes=30).json()
    assert first["id"] == second["id"] and second["expires_minutes"] == 30


# --- the gate -----------------------------------------------------------------------


def test_a_covered_action_returns_202_and_runs_nothing(client, db_session, executed):
    application = make_application(db_session)
    login_as(client, db_session, role="Administrator")
    _require(client, "scale")

    operator = login_as(client, db_session, role="Operator")
    response = client.post(
        f"/applications/{application.id}/scale",
        json={"desired_replicas": 3},
        headers=csrf_headers(client),
    )
    assert response.status_code == 202
    body = response.json()
    assert body["approval_required"] is True and "Scale" in body["message"]

    request = db_session.get(ApprovalRequest, body["approval_id"])
    assert request.status == "pending" and request.requested_by == operator.id
    assert request.payload == {"desired_replicas": 3}
    assert executed == []


def test_an_uncovered_action_is_not_gated(client, db_session):
    application = make_application(db_session)
    login_as(client, db_session, role="Operator")
    response = client.post(
        f"/applications/{application.id}/scale",
        json={"desired_replicas": 2},
        headers=csrf_headers(client),
    )
    # Not an approval response: the normal path ran (and refused for its own reasons).
    assert "approval_required" not in response.json()


# --- deciding -----------------------------------------------------------------------


def _file_request(client, db_session, action="scale", payload=None):
    application = make_application(db_session)
    login_as(client, db_session, role="Administrator")
    _require(client, action)
    requester = login_as(client, db_session, role="Operator")
    request = approval_service.gate(
        db_session,
        action=action,
        application=application,
        requested_by=requester.id,
        payload=payload or {"desired_replicas": 2},
    )
    db_session.flush()
    return application, requester, request


def test_a_different_administrator_approves_and_the_action_runs(client, db_session, executed):
    _, requester, request = _file_request(client, db_session)
    approver = login_as(client, db_session, role="Administrator")

    response = client.post(
        f"/approvals/{request.id}/approve", json={"note": "ok"}, headers=csrf_headers(client)
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "approved" and body["decided_by_username"] == approver.username
    assert body["result"] == {"started": "scale"}
    # It runs as the person who asked, with the approver recorded on the request.
    assert executed == [
        {"action": "scale", "payload": {"desired_replicas": 2}, "actor_id": requester.id}
    ]


def test_an_operator_cannot_approve(client, db_session, executed):
    _, _, request = _file_request(client, db_session)
    login_as(client, db_session, role="Operator")
    response = client.post(
        f"/approvals/{request.id}/approve", json={}, headers=csrf_headers(client)
    )
    assert response.status_code == 403 and executed == []


def test_you_cannot_approve_your_own_request_unless_the_policy_allows_it(
    client, db_session, executed
):
    application = make_application(db_session)
    admin = login_as(client, db_session, role="Administrator")
    _require(client, "restart")
    request = approval_service.gate(
        db_session,
        action="restart",
        application=application,
        requested_by=admin.id,
        payload={"instance_id": "00000000-0000-0000-0000-000000000001"},
    )
    db_session.flush()

    blocked = client.post(f"/approvals/{request.id}/approve", json={}, headers=csrf_headers(client))
    assert blocked.status_code == 403 and "own request" in blocked.json()["detail"]

    _require(client, "restart", allow_self_approval=True)
    allowed = client.post(f"/approvals/{request.id}/approve", json={}, headers=csrf_headers(client))
    assert allowed.status_code == 200 and len(executed) == 1


def test_a_request_can_only_be_decided_once(client, db_session, executed):
    _, _, request = _file_request(client, db_session)
    login_as(client, db_session, role="Administrator")
    headers = csrf_headers(client)
    assert (
        client.post(f"/approvals/{request.id}/approve", json={}, headers=headers).status_code == 200
    )
    again = client.post(f"/approvals/{request.id}/approve", json={}, headers=headers)
    assert again.status_code == 409
    assert (
        client.post(f"/approvals/{request.id}/reject", json={}, headers=headers).status_code == 409
    )
    assert len(executed) == 1


def test_rejecting_records_the_reason_and_runs_nothing(client, db_session, executed):
    _, _, request = _file_request(client, db_session)
    login_as(client, db_session, role="Administrator")
    rejected = client.post(
        f"/approvals/{request.id}/reject", json={"note": "not today"}, headers=csrf_headers(client)
    ).json()
    assert rejected["status"] == "rejected" and rejected["decision_note"] == "not today"
    assert executed == []


def test_an_expired_request_cannot_be_approved(client, db_session, executed):
    _, _, request = _file_request(client, db_session)
    request.expires_at = request.requested_at - timedelta(minutes=1)
    db_session.flush()
    login_as(client, db_session, role="Administrator")
    response = client.post(
        f"/approvals/{request.id}/approve", json={}, headers=csrf_headers(client)
    )
    assert response.status_code == 409 and "expired" in response.json()["detail"]
    db_session.refresh(request)
    assert request.status == "expired" and executed == []


def test_the_requester_can_cancel_but_nobody_else(client, db_session):
    _, requester, request = _file_request(client, db_session)
    other = login_as(client, db_session, role="Operator")
    assert other.id != requester.id
    assert (
        client.post(f"/approvals/{request.id}/cancel", headers=csrf_headers(client)).status_code
        == 409
    )

    # log back in as the requester
    from tests.factories import DEFAULT_TEST_PASSWORD

    client.cookies.clear()
    client.post(
        "/auth/login", json={"username": requester.username, "password": DEFAULT_TEST_PASSWORD}
    )
    cancelled = client.post(f"/approvals/{request.id}/cancel", headers=csrf_headers(client))
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"


def test_a_failed_start_is_recorded_not_lost(client, db_session, monkeypatch):
    _, _, request = _file_request(client, db_session)

    async def refuse(*args, **kwargs):
        raise operations.OperationError(409, "another deploy is running")

    monkeypatch.setattr(operations, "execute", refuse)
    login_as(client, db_session, role="Administrator")
    body = client.post(
        f"/approvals/{request.id}/approve", json={}, headers=csrf_headers(client)
    ).json()
    assert body["status"] == "failed" and body["result"] == {"error": "another deploy is running"}


def test_every_step_is_audited(client, db_session, executed):
    _, _, request = _file_request(client, db_session)
    login_as(client, db_session, role="Administrator")
    client.post(f"/approvals/{request.id}/approve", json={}, headers=csrf_headers(client))
    actions = set(
        db_session.scalars(select(AuditLog.action).where(AuditLog.target_id == str(request.id)))
    )
    assert {"approval.requested", "approval.approved"} <= actions


# --- listing and counts ---------------------------------------------------------------


def test_listing_and_pending_count(client, db_session):
    _, _, request = _file_request(client, db_session)
    login_as(client, db_session, role="Viewer")
    assert client.get("/approvals/pending-count").json()["count"] >= 1
    listed = client.get("/approvals", params={"status": "pending"}).json()
    assert str(request.id) in [item["id"] for item in listed["items"]]
    assert client.get("/approvals", params={"status": "bogus"}).status_code == 422
    assert client.get(f"/approvals/{request.id}").json()["summary"].startswith("Scale")


# --- proposals from automation --------------------------------------------------------


def test_a_proposal_always_waits_for_a_person_and_is_logged_on_the_incident(
    client, db_session, executed
):
    application = make_application(db_session)
    release = make_release(db_session, application=application)
    incident, _ = incident_service.open_incident(
        db_session, application, kind="instance_unhealthy", title="boom", severity="critical"
    )
    request = approval_service.propose(
        db_session,
        action="rollback",
        application=application,
        payload={"release_id": str(release.id)},
        origin="self_healing",
        reason="Recovery failed; the previous release was healthy",
        incident_id=incident.id,
    )
    db_session.flush()
    assert request.status == "pending" and request.requested_by is None

    login_as(client, db_session, role="Administrator")
    approved = client.post(
        f"/approvals/{request.id}/approve", json={}, headers=csrf_headers(client)
    )
    assert approved.status_code == 200
    assert executed[0]["action"] == "rollback"

    events = [e.event_type for e in incident_service.get_with_events(db_session, incident.id)[1]]
    assert "approval_requested" in events and "approval_approved" in events
