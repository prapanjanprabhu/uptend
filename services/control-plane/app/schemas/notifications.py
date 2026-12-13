import uuid
from datetime import datetime

from pydantic import BaseModel


class NotificationOut(BaseModel):
    id: uuid.UUID
    notification_type: str
    message: str
    read_at: datetime | None
    created_at: datetime


class NotificationStatsOut(BaseModel):
    """Counts over every notification the caller can see. The list endpoint
    returns only the newest 100, so totals must come from here."""

    total: int
    unread: int
