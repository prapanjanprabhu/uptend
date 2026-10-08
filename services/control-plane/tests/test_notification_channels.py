"""Notification channels: settings validation, rules, the outbox and sending."""

import hashlib
import hmac
import json
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import select

from app.db.models.notification import Notification
from app.db.models.notification_channel import NotificationDelivery
from app.services import event_bus, incident_service, notification_service
from app.services.notification_service import ChannelConfigError
from tests.factories import make_application
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers


@pytest.fixture(autouse=True)
def _subscribed():
    notification_service.subscribe_to_events()
    yield
    event_bus.unsubscribe(notification_service.on_event)


def _channel(db_session, channel_type="webhook", name="ops", **config):
    defaults = {
        "webhook": {"url": "https://hooks.example.test/in/abc123"},
        "slack": {"url": "https://hooks.slack.test/services/T/B/XYZ1"},
        "teams": {"url": "https://teams.example.test/webhook/abc"},
        "email": {
            "host": "smtp.example.test",
            "port": 587,
            "from_addr": "healer@example.test",
            "to_addrs": ["ops@example.test"],
            "username": "u",
            "password": "p4ssw0rd",
        },
    }[channel_type]
    return notification_service.create_channel(
        db_session, name=name, channel_type=channel_type, config={**defaults, **config}
    )


def _rule(client, channel, pattern="incident.*", **extra):
    return client.post(
        "/notification-channels/rules",
        json={"channel_id": str(channel.id), "event_pattern": pattern, **extra},
        headers=csrf_headers(client),
    )


def _open_incident(db_session, severity="critical"):
    application = make_application(db_session)
    incident, _ = incident_service.open_incident(
        db_session, application, kind="instance_unhealthy", title="Down!", severity=severity
    )
    return application, incident


def _deliveries(db_session):
    return list(
        db_session.scalars(select(NotificationDelivery).order_by(NotificationDelivery.created_at))
    )


# --- settings validation ------------------------------------------------------------


@pytest.mark.parametrize(
    ("channel_type", "config"),
    [
        ("webhook", {"url": "ftp://x.example/hook"}),
        ("webhook", {"url": "not a url"}),
        ("webhook", {"url": "http://169.254.169.254/latest/meta-data"}),
        ("slack", {"url": "https://metadata.google.internal/x"}),
        ("email", {"host": "h", "from_addr": "nobody", "to_addrs": ["a@b.c"]}),
        ("email", {"host": "h", "from_addr": "a@b.c", "to_addrs": []}),
        ("email", {"host": "h", "from_addr": "a@b.c", "to_addrs": ["x@y.z\nBcc: evil@e.vil"]}),
        ("pager", {"url": "https://x.example"}),
    ],
)
def test_bad_channel_settings_are_rejected(channel_type, config):
    with pytest.raises(ChannelConfigError):
        notification_service.validate_config(channel_type, config)


def test_internal_addresses_are_allowed_for_webhooks():
    cleaned = notification_service.validate_config("webhook", {"url": "http://10.0.0.5:9000/hook"})
    assert cleaned["url"] == "http://10.0.0.5:9000/hook"


def test_the_api_never_returns_credentials(client, db_session):
    login_as(client, db_session, role="Administrator")
    created = client.post(
        "/notification-channels",
        json={
            "name": "mail",
            "channel_type": "email",
            "config": {
                "host": "smtp.example.test",
                "from_addr": "healer@example.test",
                "to_addrs": ["ops@example.test"],
                "username": "mailer",
                "password": "hunter2-very-secret",
            },
        },
        headers=csrf_headers(client),
    )
    assert created.status_code == 201
    assert "hunter2-very-secret" not in created.text
    assert created.json()["config"]["has_password"] is True
    assert "hunter2-very-secret" not in client.get("/notification-channels").text


def test_the_stored_settings_are_encrypted(db_session):
    channel = _channel(db_session, "email")
    assert "p4ssw0rd" not in channel.config_encrypted
    assert notification_service.load_config(channel)["password"] == "p4ssw0rd"


def test_updating_keeps_credentials_that_are_not_resent(client, db_session):
    channel = _channel(db_session, "email")
    login_as(client, db_session, role="Administrator")
    updated = client.patch(
        f"/notification-channels/{channel.id}",
        json={"config": {"port": 2525}},
        headers=csrf_headers(client),
    )
    assert updated.status_code == 200
    config = notification_service.load_config(channel)
    assert config["port"] == 2525 and config["password"] == "p4ssw0rd"


def test_only_administrators_manage_channels(client, db_session):
    login_as(client, db_session, role="Operator")
    response = client.post(
        "/notification-channels",
        json={"name": "x", "channel_type": "slack", "config": {"url": "https://h.example/x"}},
        headers=csrf_headers(client),
    )
    assert response.status_code == 403
    assert client.get("/notification-channels").status_code == 200


# --- rules and the outbox ------------------------------------------------------------


def test_a_matching_rule_queues_a_delivery_with_a_readable_message(client, db_session):
    channel = _channel(db_session)
    login_as(client, db_session, role="Administrator")
    assert _rule(client, channel).status_code == 201

    _open_incident(db_session)
    deliveries = _deliveries(db_session)
    assert len(deliveries) == 1
    assert deliveries[0].event == "incident.opened" and deliveries[0].status == "pending"
    assert "CRITICAL" in deliveries[0].subject and "Down!" in deliveries[0].subject
    assert "/incidents/" in deliveries[0].body


def test_severity_threshold_and_pattern_filter_events(client, db_session):
    channel = _channel(db_session)
    login_as(client, db_session, role="Administrator")
    _rule(client, channel, "incident.opened", min_severity="critical")

    _open_incident(db_session, severity="warning")
    assert _deliveries(db_session) == []
    _, incident = _open_incident(db_session, severity="critical")
    incident_service.resolve(db_session, incident, "manual", message="done")
    assert [d.event for d in _deliveries(db_session)] == ["incident.opened"]


def test_an_application_rule_only_matches_that_application(client, db_session):
    channel = _channel(db_session)
    login_as(client, db_session, role="Administrator")
    app_a, _ = _open_incident(db_session)
    db_session.expunge_all()
    _rule(client, channel, "incident.*", application_id=str(app_a.id))

    _open_incident(db_session)  # another application
    assert _deliveries(db_session) == []


def test_one_event_to_one_channel_is_queued_once_even_with_overlapping_rules(client, db_session):
    channel = _channel(db_session)
    login_as(client, db_session, role="Administrator")
    _rule(client, channel, "incident.*")
    _rule(client, channel, "*")
    _open_incident(db_session)
    assert len(_deliveries(db_session)) == 1


def test_disabled_channels_and_rules_are_skipped(client, db_session):
    channel = _channel(db_session)
    login_as(client, db_session, role="Administrator")
    rule = _rule(client, channel).json()
    client.patch(
        f"/notification-channels/rules/{rule['id']}",
        json={"enabled": False},
        headers=csrf_headers(client),
    )
    _open_incident(db_session)
    assert _deliveries(db_session) == []


def test_critical_events_also_leave_an_in_app_notice(db_session):
    _, incident = _open_incident(db_session)
    incident_service.escalate(db_session, incident, "critical", "gave up")
    notices = db_session.scalars(
        select(Notification).where(Notification.notification_type == "incident_critical")
    ).all()
    assert len(notices) == 1


# --- sending ---------------------------------------------------------------------------


def _queue(db_session, channel, event="incident.opened", **data):
    notification_service.enqueue(
        db_session, channel, event, {"title": "T", "severity": "critical", **data}
    )
    db_session.flush()


def test_a_webhook_delivery_is_sent_and_marked(db_session):
    channel = _channel(db_session)
    _queue(db_session, channel)
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((str(request.url), json.loads(request.content)))
        return httpx.Response(200)

    notification_service.process_pending(db_session, transport=httpx.MockTransport(handler))
    delivery = _deliveries(db_session)[0]
    assert delivery.status == "sent" and delivery.attempts == 1 and delivery.sent_at
    assert seen[0][0] == "https://hooks.example.test/in/abc123"
    assert "Down" in seen[0][1]["text"] or "T" in seen[0][1]["subject"]
    assert channel.last_status == "sent"


def test_a_signed_webhook_carries_a_verifiable_signature(db_session):
    channel = _channel(db_session, secret="shared-secret")
    _queue(db_session, channel)
    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["body"] = request.content
        captured["sig"] = request.headers["X-Healer-Signature"]
        return httpx.Response(204)

    notification_service.process_pending(db_session, transport=httpx.MockTransport(handler))
    expected = hmac.new(b"shared-secret", captured["body"], hashlib.sha256).hexdigest()
    assert captured["sig"] == f"sha256={expected}"


def test_slack_and_teams_get_a_text_message(db_session):
    for kind in ("slack", "teams"):
        channel = _channel(db_session, kind, name=kind)
        _queue(db_session, channel)
    bodies = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200)

    notification_service.process_pending(db_session, transport=httpx.MockTransport(handler))
    assert len(bodies) == 2 and all(set(b) == {"text"} for b in bodies)


def test_failures_retry_with_backoff_then_give_up(db_session):
    channel = _channel(db_session)
    _queue(db_session, channel)
    failing = httpx.MockTransport(lambda request: httpx.Response(500))

    for expected_attempts in (1, 2, 3, 4):
        notification_service.process_pending(db_session, transport=failing)
        delivery = _deliveries(db_session)[0]
        assert delivery.attempts == expected_attempts
        delivery.next_attempt_at = datetime.now(UTC) - timedelta(seconds=1)
        db_session.flush()
    assert delivery.status == "failed" and "HTTP 500" in delivery.error
    assert channel.last_status == "failed"
    # A failed delivery is not retried again.
    assert notification_service.process_pending(db_session, transport=failing) == 0


def test_a_delivery_is_not_attempted_before_its_retry_time(db_session):
    channel = _channel(db_session)
    _queue(db_session, channel)
    notification_service.process_pending(
        db_session, transport=httpx.MockTransport(lambda r: httpx.Response(500))
    )
    assert (
        notification_service.process_pending(
            db_session, transport=httpx.MockTransport(lambda r: httpx.Response(200))
        )
        == 0
    )


def test_email_is_sent_through_smtp(db_session, monkeypatch):
    channel = _channel(db_session, "email")
    _queue(db_session, channel)
    sent = {}

    class FakeSMTP:
        def __init__(self, host, port, timeout=None):
            sent["server"] = (host, port)

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def starttls(self, context=None):
            sent["tls"] = True

        def login(self, user, password):
            sent["login"] = (user, password)

        def send_message(self, message):
            sent["to"] = message["To"]
            sent["subject"] = message["Subject"]

    monkeypatch.setattr(notification_service.smtplib, "SMTP", FakeSMTP)
    notification_service.process_pending(db_session)
    assert sent["server"] == ("smtp.example.test", 587) and sent["tls"] is True
    assert sent["login"] == ("u", "p4ssw0rd") and sent["to"] == "ops@example.test"
    assert _deliveries(db_session)[0].status == "sent"


def test_the_test_button_reports_success_and_failure(client, db_session, monkeypatch):
    channel = _channel(db_session)
    login_as(client, db_session, role="Administrator")

    monkeypatch.setattr(notification_service, "send_now", lambda *a, **k: None)
    ok = client.post(f"/notification-channels/{channel.id}/test", headers=csrf_headers(client))
    assert ok.json() == {"ok": True, "error": None}

    def boom(*a, **k):
        raise RuntimeError("connection refused")

    monkeypatch.setattr(notification_service, "send_now", boom)
    failed = client.post(f"/notification-channels/{channel.id}/test", headers=csrf_headers(client))
    assert failed.json() == {"ok": False, "error": "connection refused"}
    assert client.get("/notification-channels").json()[0]["last_status"] == "failed"
