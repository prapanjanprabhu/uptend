"""Alerts to email, Slack, Teams or a webhook — see docs/automation.md.

Services announce events on `event_bus` ("incident.opened", "approval.requested",
"job.failed" ...). This module subscribes once at startup. For every enabled
rule that matches an event it writes a row to an outbox table in the same
transaction as the event, and a background loop sends those rows with retries.
Nothing here ever blocks the code that raised the event, and an event is never
lost because a channel was down at that moment.
"""

import asyncio
import fnmatch
import hashlib
import hmac
import ipaddress
import json
import logging
import smtplib
import ssl
import uuid
from datetime import UTC, datetime, timedelta
from email.message import EmailMessage
from typing import Literal
from urllib.parse import urlparse

import httpx
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.secret_crypto import decrypt_secret, encrypt_secret
from app.db.models.notification import Notification
from app.db.models.notification_channel import (
    CHANNEL_TYPES,
    DELIVERY_FAILED,
    DELIVERY_PENDING,
    DELIVERY_SENT,
    NotificationChannel,
    NotificationDelivery,
    NotificationRule,
)
from app.db.session import SessionLocal
from app.services import event_bus

logger = logging.getLogger(__name__)

SEVERITY_RANK = {"info": 0, "warning": 1, "critical": 2}
MAX_ATTEMPTS = 4
RETRY_DELAYS = [timedelta(seconds=30), timedelta(minutes=2), timedelta(minutes=10)]
DELIVERY_RETENTION_DAYS = 30
POLL_SECONDS = 10.0


class ChannelConfigError(ValueError):
    """The channel's settings are not usable (bad URL, missing field...)."""


# --- channel settings --------------------------------------------------------------


def _check_url(value: str) -> str:
    parsed = urlparse(value.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("must be a full http:// or https:// address")
    host = parsed.hostname.lower()
    if host in ("metadata.google.internal", "metadata"):
        raise ValueError("that address is not allowed")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return value.strip()
    # Cloud metadata services live on link-local addresses; nothing legitimate
    # for a notification lives there.
    if ip.is_link_local or ip.is_multicast or ip.is_unspecified:
        raise ValueError("that address is not allowed")
    return value.strip()


class WebhookConfig(BaseModel):
    url: str
    # If set, every request carries X-Healer-Signature: sha256=<hmac of the body>.
    secret: str | None = Field(default=None, max_length=200)

    @field_validator("url")
    @classmethod
    def _valid_url(cls, value: str) -> str:
        return _check_url(value)


class ChatConfig(BaseModel):
    """Slack and Teams incoming webhooks."""

    url: str

    @field_validator("url")
    @classmethod
    def _valid_url(cls, value: str) -> str:
        return _check_url(value)


class EmailConfig(BaseModel):
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=587, ge=1, le=65535)
    security: Literal["starttls", "ssl", "none"] = "starttls"
    username: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, max_length=500)
    from_addr: str = Field(min_length=3, max_length=255)
    to_addrs: list[str] = Field(min_length=1, max_length=50)

    @field_validator("from_addr")
    @classmethod
    def _from(cls, value: str) -> str:
        if "@" not in value or any(c in value for c in "\r\n"):
            raise ValueError("not a valid email address")
        return value.strip()

    @field_validator("to_addrs")
    @classmethod
    def _to(cls, value: list[str]) -> list[str]:
        cleaned = [v.strip() for v in value if v.strip()]
        if not cleaned or any("@" not in v or any(c in v for c in "\r\n") for v in cleaned):
            raise ValueError("every recipient must be a valid email address")
        return cleaned


def validate_config(channel_type: str, config: dict) -> dict:
    """Return the cleaned config for this channel type, or raise ChannelConfigError."""
    if channel_type not in CHANNEL_TYPES:
        raise ChannelConfigError(f"unknown channel type {channel_type!r}")
    model = {
        "webhook": WebhookConfig,
        "slack": ChatConfig,
        "teams": ChatConfig,
        "email": EmailConfig,
    }[channel_type]
    try:
        return model(**config).model_dump()
    except ValueError as exc:
        raise ChannelConfigError(str(exc)) from exc


def load_config(channel: NotificationChannel) -> dict:
    return json.loads(decrypt_secret(channel.config_encrypted))


def public_config(channel: NotificationChannel) -> dict:
    """What the API may show: where it goes, never the credentials."""
    config = load_config(channel)
    if channel.channel_type == "email":
        return {
            "host": config["host"],
            "port": config["port"],
            "security": config["security"],
            "username": config.get("username"),
            "from_addr": config["from_addr"],
            "to_addrs": config["to_addrs"],
            "has_password": bool(config.get("password")),
        }
    parsed = urlparse(config["url"])
    shown = f"{parsed.scheme}://{parsed.netloc}/…{config['url'][-4:]}"
    result = {"url": shown}
    if channel.channel_type == "webhook":
        result["signed"] = bool(config.get("secret"))
    return result


def create_channel(
    session: Session, *, name: str, channel_type: str, config: dict, enabled: bool = True
) -> NotificationChannel:
    cleaned = validate_config(channel_type, config)
    channel = NotificationChannel(
        name=name.strip(),
        channel_type=channel_type,
        config_encrypted=encrypt_secret(json.dumps(cleaned)),
        enabled=enabled,
    )
    session.add(channel)
    session.flush()
    return channel


def update_channel(
    session: Session,
    channel: NotificationChannel,
    *,
    name: str | None,
    config: dict | None,
    enabled: bool | None,
) -> NotificationChannel:
    if name is not None:
        channel.name = name.strip()
    if enabled is not None:
        channel.enabled = enabled
    if config is not None:
        merged = {**load_config(channel), **{k: v for k, v in config.items() if v is not None}}
        channel.config_encrypted = encrypt_secret(
            json.dumps(validate_config(channel.channel_type, merged))
        )
    session.flush()
    return channel


# --- message text ------------------------------------------------------------------


def _link(path: str) -> str:
    return f"{settings.dashboard_origin.rstrip('/')}{path}"


def format_event(event: str, data: dict) -> tuple[str, str]:
    """(subject, body) for an event; plain text so it suits every channel."""
    app = data.get("application") or "an application"
    if event.startswith("incident."):
        severity = str(data.get("severity", "")).upper()
        verb = {
            "incident.opened": "Incident opened",
            "incident.escalated": "Incident escalated",
            "incident.resolved": "Incident resolved",
        }.get(event, event)
        subject = f"[{severity}] {verb}: {data.get('title', app)}"
        lines = [subject, f"Application: {app}", f"Status: {data.get('status', '')}"]
        if data.get("resolution"):
            lines.append(f"Resolution: {data['resolution']}")
        lines.append(_link(f"/incidents/{data.get('incident_id', '')}"))
        return subject, "\n".join(lines)
    if event == "approval.requested":
        subject = f"Approval needed: {data.get('summary', '')}"
        origin = data.get("origin")
        who = {"self_healing": "automatic recovery", "ai": "the AI assistant"}.get(origin, "a user")
        return subject, "\n".join(
            [subject, f"Requested by: {who}", _link(f"/approvals?id={data.get('approval_id', '')}")]
        )
    if event in ("approval.decided", "approval.expired"):
        subject = f"Approval {data.get('status', '')}: {data.get('summary', '')}"
        return subject, "\n".join([subject, _link(f"/approvals?id={data.get('approval_id', '')}")])
    if event.startswith("job."):
        subject = f"Scheduled job {data.get('status', 'update')}: {data.get('name', '')}"
        return subject, "\n".join([subject, str(data.get("message", ""))])
    if event == "report.digest":
        return str(data.get("subject", "Healer operations digest")), str(data.get("text", ""))
    if event == "test":
        return "Healer test notification", "This is a test message from Healer. Delivery works."
    return f"Healer: {event}", json.dumps(data, default=str)[:1500]


# --- rules -> outbox ----------------------------------------------------------------


def _matches(rule: NotificationRule, event: str, data: dict) -> bool:
    if not rule.enabled or not fnmatch.fnmatchcase(event, rule.event_pattern):
        return False
    if rule.application_id is not None and data.get("application_id") != str(rule.application_id):
        return False
    severity = data.get("severity")
    if severity is not None and SEVERITY_RANK.get(severity, 0) < SEVERITY_RANK.get(
        rule.min_severity, 0
    ):
        return False
    return True


def enqueue(session: Session, channel: NotificationChannel, event: str, data: dict) -> None:
    subject, body = format_event(event, data)
    now = datetime.now(UTC)
    session.add(
        NotificationDelivery(
            channel_id=channel.id,
            event=event,
            subject=subject[:300],
            body=body,
            data=data,
            status=DELIVERY_PENDING,
            next_attempt_at=now,
            created_at=now,
        )
    )


def on_event(session: Session, event: str, data: dict) -> None:
    """Event-bus subscriber: queue a delivery for every matching rule, and leave
    an in-app notice for administrators on the events that need a person."""
    rules = session.scalars(
        select(NotificationRule).where(NotificationRule.enabled.is_(True))
    ).all()
    queued: set[uuid.UUID] = set()
    for rule in rules:
        if rule.channel_id in queued or not _matches(rule, event, data):
            continue
        channel = session.get(NotificationChannel, rule.channel_id)
        if channel is None or not channel.enabled:
            continue
        enqueue(session, channel, event, data)
        queued.add(rule.channel_id)

    notice = _in_app_notice(event, data)
    if notice is not None:
        session.add(Notification(user_id=None, notification_type=notice[0], message=notice[1]))
    if queued or notice is not None:
        session.flush()


def _in_app_notice(event: str, data: dict) -> tuple[str, str] | None:
    if event == "approval.requested":
        return "approval_requested", f"Approval needed: {data.get('summary', '')}"
    if event == "incident.escalated" and data.get("severity") == "critical":
        return "incident_critical", f"Critical incident: {data.get('title', '')}"
    if event == "job.failed":
        return "job_failed", f"Scheduled job failed: {data.get('name', '')}"
    return None


def subscribe_to_events() -> None:
    event_bus.subscribe(on_event)


# --- sending ------------------------------------------------------------------------


def _send_http(url: str, payload: dict, headers: dict, transport) -> None:
    with httpx.Client(timeout=15.0, transport=transport, follow_redirects=False) as client:
        response = client.post(url, json=payload, headers=headers)
    if response.status_code >= 300:
        raise RuntimeError(f"the channel answered HTTP {response.status_code}")


def _send_email(config: dict, subject: str, body: str) -> None:
    message = EmailMessage()
    message["Subject"] = subject.replace("\r", " ").replace("\n", " ")
    message["From"] = config["from_addr"]
    message["To"] = ", ".join(config["to_addrs"])
    message.set_content(body)
    context = ssl.create_default_context()
    if config["security"] == "ssl":
        server: smtplib.SMTP = smtplib.SMTP_SSL(
            config["host"], config["port"], timeout=20, context=context
        )
    else:
        server = smtplib.SMTP(config["host"], config["port"], timeout=20)
    with server:
        if config["security"] == "starttls":
            server.starttls(context=context)
        if config.get("username"):
            server.login(config["username"], config.get("password") or "")
        server.send_message(message)


def send_now(
    channel: NotificationChannel, subject: str, body: str, data: dict | None, *, transport=None
) -> None:
    """Send one message; raises on any failure."""
    config = load_config(channel)
    if channel.channel_type == "email":
        _send_email(config, subject, body)
    elif channel.channel_type in ("slack", "teams"):
        _send_http(config["url"], {"text": body}, {}, transport)
    else:
        payload = {"subject": subject, "text": body, "data": data or {}}
        headers = {}
        if config.get("secret"):
            raw = json.dumps(payload, separators=(",", ":"), sort_keys=True, default=str)
            digest = hmac.new(config["secret"].encode(), raw.encode(), hashlib.sha256).hexdigest()
            headers["X-Healer-Signature"] = f"sha256={digest}"
            headers["Content-Type"] = "application/json"
            with httpx.Client(timeout=15.0, transport=transport) as client:
                response = client.post(config["url"], content=raw, headers=headers)
            if response.status_code >= 300:
                raise RuntimeError(f"the channel answered HTTP {response.status_code}")
        else:
            _send_http(config["url"], payload, headers, transport)


def send_test(session: Session, channel: NotificationChannel, *, transport=None) -> str | None:
    """Send a test message right now. Returns None on success or the error text."""
    subject, body = format_event("test", {})
    try:
        send_now(channel, subject, body, {"event": "test"}, transport=transport)
    except Exception as exc:  # noqa: BLE001 - reported to the person pressing "test"
        _record_result(channel, error=str(exc)[:500])
        session.flush()
        return str(exc)[:500]
    _record_result(channel, error=None)
    session.flush()
    return None


def _record_result(channel: NotificationChannel, *, error: str | None) -> None:
    channel.last_status = "failed" if error else "sent"
    channel.last_error = error
    if not error:
        channel.last_sent_at = datetime.now(UTC)


def process_pending(session: Session, *, transport=None, limit: int = 50) -> int:
    """Send due deliveries. Returns how many were attempted."""
    now = datetime.now(UTC)
    due = session.scalars(
        select(NotificationDelivery)
        .where(
            NotificationDelivery.status == DELIVERY_PENDING,
            NotificationDelivery.next_attempt_at <= now,
        )
        .order_by(NotificationDelivery.created_at)
        .limit(limit)
        .with_for_update(skip_locked=True)
    ).all()
    for delivery in due:
        channel = session.get(NotificationChannel, delivery.channel_id)
        if channel is None or not channel.enabled:
            delivery.status = DELIVERY_FAILED
            delivery.error = "the channel was removed or turned off"
            continue
        delivery.attempts += 1
        try:
            send_now(channel, delivery.subject, delivery.body, delivery.data, transport=transport)
        except Exception as exc:  # noqa: BLE001 - recorded on the delivery and the channel
            message = str(exc)[:500]
            delivery.error = message
            _record_result(channel, error=message)
            if delivery.attempts >= MAX_ATTEMPTS:
                delivery.status = DELIVERY_FAILED
            else:
                delivery.next_attempt_at = (
                    now + RETRY_DELAYS[min(delivery.attempts - 1, len(RETRY_DELAYS) - 1)]
                )
        else:
            delivery.status = DELIVERY_SENT
            delivery.sent_at = now
            delivery.error = None
            _record_result(channel, error=None)
    session.flush()
    return len(due)


def prune_deliveries(session: Session) -> int:
    cutoff = datetime.now(UTC) - timedelta(days=DELIVERY_RETENTION_DAYS)
    result = session.execute(
        delete(NotificationDelivery).where(
            NotificationDelivery.created_at < cutoff,
            NotificationDelivery.status != DELIVERY_PENDING,
        )
    )
    return result.rowcount or 0


def _tick() -> None:
    session = SessionLocal()
    try:
        process_pending(session)
        session.commit()
    finally:
        session.close()


async def run_forever() -> None:
    last_prune = datetime.min.replace(tzinfo=UTC)
    while True:
        try:
            await asyncio.to_thread(_tick)
            if datetime.now(UTC) - last_prune > timedelta(hours=6):
                session = SessionLocal()
                try:
                    prune_deliveries(session)
                    session.commit()
                finally:
                    session.close()
                last_prune = datetime.now(UTC)
        except Exception:
            logger.exception("notification sender tick failed")
        await asyncio.sleep(POLL_SECONDS)
