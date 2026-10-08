import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class IncidentOut(BaseModel):
    id: uuid.UUID
    application_id: uuid.UUID
    application_name: str | None
    instance_id: uuid.UUID | None
    kind: str
    severity: str
    status: str
    title: str
    summary: str | None
    opened_at: datetime
    acknowledged_at: datetime | None
    resolved_at: datetime | None
    resolution: str | None
    auto_recovered: bool
    duration_seconds: int


class IncidentEventOut(BaseModel):
    id: uuid.UUID
    occurred_at: datetime
    event_type: str
    message: str
    detail: dict | None
    actor_username: str | None = None


class IncidentDetailOut(IncidentOut):
    events: list[IncidentEventOut]


class IncidentListOut(BaseModel):
    items: list[IncidentOut]
    total: int


class IncidentResolveRequest(BaseModel):
    note: str = Field(min_length=1, max_length=2000)


class IncidentCommentRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
