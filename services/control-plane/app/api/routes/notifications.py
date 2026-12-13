import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, get_current_user, verify_csrf
from app.db.models.notification import Notification
from app.db.session import get_db
from app.schemas.notifications import NotificationOut, NotificationStatsOut

router = APIRouter(prefix="/notifications", tags=["notifications"])


def _visible_to[T: tuple[Any, ...]](query: Select[T], current_user: CurrentUser) -> Select[T]:
    """Limit a notifications query to the caller's own and broadcast rows,
    within their organisation unless they are platform staff."""
    query = query.where(
        or_(Notification.user_id == current_user.id, Notification.user_id.is_(None))
    )
    if not current_user.is_platform:
        query = query.where(Notification.organisation_id == current_user.organisation_id)
    return query


@router.get("", response_model=list[NotificationOut])
def list_notifications(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
) -> list[NotificationOut]:
    """Every notification addressed to this administrator, plus every
    unscoped (broadcast) one — e.g. self-healing giving up on an instance.
    Any authenticated user may read these (there's no separate "notify"
    permission — seeing your own alerts isn't a privileged action).
    """
    query = _visible_to(
        select(Notification).order_by(Notification.created_at.desc()).limit(100), current_user
    )
    notifications = db.scalars(query).all()
    return [
        NotificationOut(
            id=n.id,
            notification_type=n.notification_type,
            message=n.message,
            read_at=n.read_at,
            created_at=n.created_at,
        )
        for n in notifications
    ]


@router.get("/stats", response_model=NotificationStatsOut)
def notification_stats(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
) -> NotificationStatsOut:
    """Totals across every notification the caller can see, not just the
    newest 100 the list returns."""
    query = _visible_to(
        select(func.count(), func.count().filter(Notification.read_at.is_(None))).select_from(
            Notification
        ),
        current_user,
    )
    total, unread = db.execute(query).one()
    return NotificationStatsOut(total=total, unread=unread)


@router.post("/{notification_id}/read", status_code=status.HTTP_204_NO_CONTENT)
def mark_notification_read(
    notification_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_current_user),
    _csrf: None = Depends(verify_csrf),
) -> None:
    notification = db.get(Notification, notification_id)
    if (
        notification is None
        or (notification.user_id is not None and notification.user_id != current_user.id)
        or (
            not current_user.is_platform
            and notification.organisation_id != current_user.organisation_id
        )
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="notification not found")
    notification.read_at = datetime.now(UTC)
