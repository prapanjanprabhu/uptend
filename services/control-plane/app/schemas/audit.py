import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class AuditLogEntryOut(BaseModel):
    id: uuid.UUID
    actor_id: uuid.UUID | None
    actor_username: str | None
    action: str
    target_type: str
    target_id: str
    detail: dict | None
    occurred_at: datetime


class AuditDeleteRequest(BaseModel):
    """Exactly one way to choose what to delete: specific `ids`, a date range
    (`date_from` and/or `date_to`, inclusive), or everything (`all` + `confirm`).
    """

    ids: list[uuid.UUID] | None = Field(default=None, min_length=1, max_length=5000)
    date_from: datetime | None = None
    date_to: datetime | None = None
    all: bool = False
    confirm: bool = False


class AuditCountOut(BaseModel):
    count: int


class AuditDeleteOut(BaseModel):
    deleted: int


class AuditVerifyOut(BaseModel):
    """Result of walking the audit hash chain. `head_hash` is worth copying
    somewhere the database administrator cannot write, to compare later."""

    ok: bool
    checked: int
    head_hash: str | None
    problem: dict | None = None
