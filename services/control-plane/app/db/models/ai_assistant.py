import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models.mixins import UUIDPrimaryKeyMixin

PROVIDERS = ("anthropic", "openai_compatible")


class AiSettings(Base):
    """The single AI-assistant configuration (row id is always 1)."""

    __tablename__ = "ai_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    provider: Mapped[str] = mapped_column(String(30), nullable=False, default="anthropic")
    base_url: Mapped[str | None] = mapped_column(String(500), nullable=True)
    model: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    api_key_encrypted: Mapped[str | None] = mapped_column(Text, nullable=True)
    # What may be sent to the model. Logs are the most sensitive part.
    include_logs: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    max_log_lines: Mapped[int] = mapped_column(Integer, nullable=False, default=150)
    updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class AiAnalysis(UUIDPrimaryKeyMixin, Base):
    """One explanation the assistant produced for an incident."""

    __tablename__ = "ai_analyses"
    __table_args__ = (Index("ix_ai_analyses_incident_id_created_at", "incident_id", "created_at"),)

    incident_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("incidents.id", ondelete="CASCADE"), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    provider: Mapped[str] = mapped_column(String(30), nullable=False)
    model: Mapped[str] = mapped_column(String(120), nullable=False)
    # {summary, likely_causes[], recommended_actions[]}, already validated.
    result: Mapped[dict] = mapped_column(JSONB, nullable=False)
    input_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(Integer, nullable=True)
    context_chars: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    included_logs: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
