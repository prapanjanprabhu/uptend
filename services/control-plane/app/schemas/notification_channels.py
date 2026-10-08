import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class ChannelOut(BaseModel):
    id: uuid.UUID
    name: str
    channel_type: str
    enabled: bool
    # Where it goes, with credentials removed.
    config: dict
    last_status: str | None
    last_error: str | None
    last_sent_at: datetime | None
    created_at: datetime


class ChannelCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    channel_type: str = Field(min_length=1, max_length=20)
    # email: host, port, security (starttls|ssl|none), username, password, from_addr, to_addrs[]
    # webhook: url, secret (optional, signs requests)
    # slack | teams: url
    config: dict
    enabled: bool = True


class ChannelUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    # Only the keys you send change; credentials you leave out are kept.
    config: dict | None = None
    enabled: bool | None = None


class ChannelTestOut(BaseModel):
    ok: bool
    error: str | None = None


class RuleOut(BaseModel):
    id: uuid.UUID
    channel_id: uuid.UUID
    channel_name: str | None
    event_pattern: str
    min_severity: str
    application_id: uuid.UUID | None
    enabled: bool


class RuleCreate(BaseModel):
    channel_id: uuid.UUID
    event_pattern: str = Field(min_length=1, max_length=100)
    min_severity: str = Field(default="info", pattern="^(info|warning|critical)$")
    application_id: uuid.UUID | None = None
    enabled: bool = True


class RuleUpdate(BaseModel):
    event_pattern: str | None = Field(default=None, min_length=1, max_length=100)
    min_severity: str | None = Field(default=None, pattern="^(info|warning|critical)$")
    enabled: bool | None = None


class DeliveryOut(BaseModel):
    id: uuid.UUID
    channel_id: uuid.UUID
    channel_name: str | None
    event: str
    subject: str
    status: str
    attempts: int
    created_at: datetime
    sent_at: datetime | None
    error: str | None


class EventCatalogOut(BaseModel):
    """The event names a rule can match, with what each means."""

    events: list[dict]
