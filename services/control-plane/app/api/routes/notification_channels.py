import uuid

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.db.models.notification_channel import (
    NotificationChannel,
    NotificationDelivery,
    NotificationRule,
)
from app.db.session import get_db
from app.schemas.notification_channels import (
    ChannelCreate,
    ChannelOut,
    ChannelTestOut,
    ChannelUpdate,
    DeliveryOut,
    EventCatalogOut,
    RuleCreate,
    RuleOut,
    RuleUpdate,
)
from app.services import audit_service, notification_service
from app.services.notification_service import ChannelConfigError

router = APIRouter(prefix="/notification-channels", tags=["notifications"])

EVENT_CATALOG = [
    {"event": "incident.opened", "meaning": "A service problem was detected."},
    {
        "event": "incident.escalated",
        "meaning": "Automatic recovery gave up or the problem got worse.",
    },
    {"event": "incident.resolved", "meaning": "A problem was fixed or closed."},
    {"event": "approval.requested", "meaning": "An action is waiting for someone to approve it."},
    {"event": "approval.decided", "meaning": "A request was approved or rejected."},
    {"event": "approval.expired", "meaning": "A request expired without a decision."},
    {"event": "job.failed", "meaning": "A scheduled job failed."},
    {"event": "job.succeeded", "meaning": "A scheduled job finished."},
    {"event": "report.digest", "meaning": "The scheduled operations summary."},
]


def _channel_out(channel: NotificationChannel) -> ChannelOut:
    return ChannelOut(
        id=channel.id,
        name=channel.name,
        channel_type=channel.channel_type,
        enabled=channel.enabled,
        config=notification_service.public_config(channel),
        last_status=channel.last_status,
        last_error=channel.last_error,
        last_sent_at=channel.last_sent_at,
        created_at=channel.created_at,
    )


def _get_channel(db: Session, channel_id: uuid.UUID) -> NotificationChannel:
    channel = db.get(NotificationChannel, channel_id)
    if channel is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="channel not found")
    return channel


@router.get("/events", response_model=EventCatalogOut)
def event_catalog(_user: CurrentUser = Depends(require_permission("view"))) -> EventCatalogOut:
    return EventCatalogOut(events=EVENT_CATALOG)


@router.get("", response_model=list[ChannelOut])
def list_channels(
    db: Session = Depends(get_db), _user: CurrentUser = Depends(require_permission("view"))
) -> list[ChannelOut]:
    rows = db.scalars(select(NotificationChannel).order_by(NotificationChannel.name)).all()
    return [_channel_out(c) for c in rows]


@router.post(
    "",
    response_model=ChannelOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(verify_csrf)],
)
def create_channel(
    payload: ChannelCreate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_notifications")),
) -> ChannelOut:
    try:
        channel = notification_service.create_channel(
            db,
            name=payload.name,
            channel_type=payload.channel_type,
            config=payload.config,
            enabled=payload.enabled,
        )
    except ChannelConfigError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    except IntegrityError as exc:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="a channel with that name already exists"
        ) from exc
    audit_service.record(
        db,
        actor_id=user.id,
        action="notification_channel.created",
        target_type="notification_channel",
        target_id=str(channel.id),
        detail={"name": channel.name, "type": channel.channel_type},
    )
    return _channel_out(channel)


@router.patch("/{channel_id}", response_model=ChannelOut, dependencies=[Depends(verify_csrf)])
def update_channel(
    channel_id: uuid.UUID,
    payload: ChannelUpdate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_notifications")),
) -> ChannelOut:
    channel = _get_channel(db, channel_id)
    try:
        notification_service.update_channel(
            db, channel, name=payload.name, config=payload.config, enabled=payload.enabled
        )
    except ChannelConfigError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=user.id,
        action="notification_channel.updated",
        target_type="notification_channel",
        target_id=str(channel.id),
        detail={"name": channel.name, "enabled": channel.enabled},
    )
    return _channel_out(channel)


@router.delete(
    "/{channel_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(verify_csrf)]
)
def delete_channel(
    channel_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_notifications")),
) -> Response:
    channel = _get_channel(db, channel_id)
    audit_service.record(
        db,
        actor_id=user.id,
        action="notification_channel.deleted",
        target_type="notification_channel",
        target_id=str(channel.id),
        detail={"name": channel.name},
    )
    db.delete(channel)
    db.flush()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{channel_id}/test", response_model=ChannelTestOut, dependencies=[Depends(verify_csrf)]
)
def test_channel(
    channel_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_notifications")),
) -> ChannelTestOut:
    channel = _get_channel(db, channel_id)
    error = notification_service.send_test(db, channel)
    audit_service.record(
        db,
        actor_id=user.id,
        action="notification_channel.tested",
        target_type="notification_channel",
        target_id=str(channel.id),
        detail={"ok": error is None},
    )
    return ChannelTestOut(ok=error is None, error=error)


# --- rules --------------------------------------------------------------------------


def _rule_out(db: Session, rule: NotificationRule) -> RuleOut:
    channel = db.get(NotificationChannel, rule.channel_id)
    return RuleOut(
        id=rule.id,
        channel_id=rule.channel_id,
        channel_name=channel.name if channel else None,
        event_pattern=rule.event_pattern,
        min_severity=rule.min_severity,
        application_id=rule.application_id,
        enabled=rule.enabled,
    )


@router.get("/rules/all", response_model=list[RuleOut])
def list_rules(
    db: Session = Depends(get_db), _user: CurrentUser = Depends(require_permission("view"))
) -> list[RuleOut]:
    rules = db.scalars(select(NotificationRule).order_by(NotificationRule.created_at)).all()
    return [_rule_out(db, r) for r in rules]


@router.post(
    "/rules",
    response_model=RuleOut,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(verify_csrf)],
)
def create_rule(
    payload: RuleCreate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_notifications")),
) -> RuleOut:
    _get_channel(db, payload.channel_id)
    rule = NotificationRule(
        channel_id=payload.channel_id,
        event_pattern=payload.event_pattern.strip(),
        min_severity=payload.min_severity,
        application_id=payload.application_id,
        enabled=payload.enabled,
    )
    db.add(rule)
    db.flush()
    audit_service.record(
        db,
        actor_id=user.id,
        action="notification_rule.created",
        target_type="notification_rule",
        target_id=str(rule.id),
        detail={"pattern": rule.event_pattern, "channel_id": str(rule.channel_id)},
    )
    return _rule_out(db, rule)


@router.patch("/rules/{rule_id}", response_model=RuleOut, dependencies=[Depends(verify_csrf)])
def update_rule(
    rule_id: uuid.UUID,
    payload: RuleUpdate,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_notifications")),
) -> RuleOut:
    rule = db.get(NotificationRule, rule_id)
    if rule is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="rule not found")
    for field in ("event_pattern", "min_severity", "enabled"):
        value = getattr(payload, field)
        if value is not None:
            setattr(rule, field, value.strip() if isinstance(value, str) else value)
    db.flush()
    audit_service.record(
        db,
        actor_id=user.id,
        action="notification_rule.updated",
        target_type="notification_rule",
        target_id=str(rule.id),
    )
    return _rule_out(db, rule)


@router.delete(
    "/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(verify_csrf)]
)
def delete_rule(
    rule_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: CurrentUser = Depends(require_permission("manage_notifications")),
) -> Response:
    rule = db.get(NotificationRule, rule_id)
    if rule is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="rule not found")
    db.delete(rule)
    db.flush()
    audit_service.record(
        db,
        actor_id=user.id,
        action="notification_rule.deleted",
        target_type="notification_rule",
        target_id=str(rule_id),
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/deliveries/recent", response_model=list[DeliveryOut])
def recent_deliveries(
    limit: int = Query(default=50, ge=1, le=200),
    db: Session = Depends(get_db),
    _user: CurrentUser = Depends(require_permission("view")),
) -> list[DeliveryOut]:
    rows = db.scalars(
        select(NotificationDelivery).order_by(NotificationDelivery.created_at.desc()).limit(limit)
    ).all()
    names = {c.id: c.name for c in db.scalars(select(NotificationChannel)).all()}
    return [
        DeliveryOut(
            id=d.id,
            channel_id=d.channel_id,
            channel_name=names.get(d.channel_id),
            event=d.event,
            subject=d.subject,
            status=d.status,
            attempts=d.attempts,
            created_at=d.created_at,
            sent_at=d.sent_at,
            error=d.error,
        )
        for d in rows
    ]
