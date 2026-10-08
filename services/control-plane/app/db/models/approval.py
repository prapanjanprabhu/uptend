import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models.mixins import UUIDPrimaryKeyMixin

APPROVAL_PENDING = "pending"
APPROVAL_APPROVED = "approved"  # approved and started
APPROVAL_REJECTED = "rejected"
APPROVAL_EXPIRED = "expired"
APPROVAL_CANCELLED = "cancelled"
APPROVAL_FAILED = "failed"  # approved, but the action could not be started


class ApprovalPolicy(UUIDPrimaryKeyMixin, Base):
    """Whether an action needs a second person's approval before it runs.

    `application_id` NULL is the default for every application; a row for one
    application overrides it.
    """

    __tablename__ = "approval_policies"
    __table_args__ = (
        Index(
            "uq_approval_policies_action_application",
            "action",
            text("COALESCE(application_id, '00000000-0000-0000-0000-000000000000'::uuid)"),
            unique=True,
        ),
    )

    action: Mapped[str] = mapped_column(String(30), nullable=False)
    application_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), nullable=True
    )
    required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    # Small teams may have one administrator; this lets them approve their own
    # request (still recorded) instead of being locked out.
    allow_self_approval: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    expires_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=120)


class ApprovalRequest(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "approval_requests"
    __table_args__ = (
        Index("ix_approval_requests_status_requested_at", "status", "requested_at"),
        Index("ix_approval_requests_application_id", "application_id"),
    )

    action: Mapped[str] = mapped_column(String(30), nullable=False)
    application_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), nullable=False
    )
    # What to run when approved (e.g. {"release_id": "..."} or {"instance_id": "..."}).
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    # user | self_healing | ai | schedule
    origin: Mapped[str] = mapped_column(String(20), nullable=False, default="user")
    reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default=APPROVAL_PENDING)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    requested_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    decided_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    decision_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    result: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    incident_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("incidents.id", ondelete="SET NULL"), nullable=True
    )
