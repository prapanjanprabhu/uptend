import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models.mixins import UUIDPrimaryKeyMixin

INCIDENT_OPEN = "open"
INCIDENT_ACKNOWLEDGED = "acknowledged"
INCIDENT_RESOLVED = "resolved"
INCIDENT_STATUSES = (INCIDENT_OPEN, INCIDENT_ACKNOWLEDGED, INCIDENT_RESOLVED)

SEVERITIES = ("info", "warning", "critical")


class Incident(UUIDPrimaryKeyMixin, Base):
    """One service problem from first symptom to verified recovery.

    Created by the self-healing loop (or by a failed deployment) and closed
    when the service is healthy again — automatically, or by a person for the
    cases the platform could not fix. Every step in between is an
    IncidentEvent, so the timeline answers "what happened and what was tried".
    """

    __tablename__ = "incidents"
    __table_args__ = (
        Index("ix_incidents_application_id_opened_at", "application_id", "opened_at"),
        Index("ix_incidents_status", "status"),
        # At most one unresolved incident per fingerprint (e.g. "instance:<id>"),
        # so a flapping instance extends its incident instead of opening a new
        # one on every health-check failure.
        Index(
            "uq_incidents_open_fingerprint",
            "fingerprint",
            unique=True,
            postgresql_where=text("status <> 'resolved'"),
        ),
    )

    application_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), nullable=False
    )
    instance_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("instances.id", ondelete="SET NULL"), nullable=True
    )
    server_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("servers.id", ondelete="SET NULL"), nullable=True
    )
    fingerprint: Mapped[str] = mapped_column(String(120), nullable=False)
    kind: Mapped[str] = mapped_column(String(50), nullable=False)
    severity: Mapped[str] = mapped_column(String(20), nullable=False, default="warning")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default=INCIDENT_OPEN)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)

    opened_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    # How it ended: auto_recovered | replaced | redeployed | manual | gave_up
    resolution: Mapped[str | None] = mapped_column(String(30), nullable=True)
    # True when the platform fixed it without a person.
    auto_recovered: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


class IncidentEvent(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "incident_events"
    __table_args__ = (
        Index("ix_incident_events_incident_id_occurred_at", "incident_id", "occurred_at"),
    )

    incident_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    occurred_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    event_type: Mapped[str] = mapped_column(String(40), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    detail: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
