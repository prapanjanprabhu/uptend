import uuid
from datetime import datetime

from pydantic import BaseModel, Field


class ApprovalOut(BaseModel):
    id: uuid.UUID
    action: str
    application_id: uuid.UUID
    application_name: str | None
    summary: str
    payload: dict
    origin: str
    reason: str | None
    status: str
    requested_by_username: str | None
    requested_at: datetime
    expires_at: datetime
    decided_by_username: str | None
    decided_at: datetime | None
    decision_note: str | None
    result: dict | None
    incident_id: uuid.UUID | None


class ApprovalListOut(BaseModel):
    items: list[ApprovalOut]
    total: int


class ApprovalDecisionRequest(BaseModel):
    note: str | None = Field(default=None, max_length=2000)


class ApprovalPendingResponse(BaseModel):
    """Returned (HTTP 202) instead of the usual result when the action needs
    approval first: nothing has run yet."""

    approval_required: bool = True
    approval_id: uuid.UUID
    message: str


class ApprovalPolicyOut(BaseModel):
    id: uuid.UUID
    action: str
    application_id: uuid.UUID | None
    required: bool
    allow_self_approval: bool
    expires_minutes: int


class ApprovalPolicyRequest(BaseModel):
    action: str = Field(min_length=1, max_length=30)
    application_id: uuid.UUID | None = None
    required: bool = True
    allow_self_approval: bool = False
    expires_minutes: int = Field(default=120, ge=5, le=10080)


class PendingCountOut(BaseModel):
    count: int
