import uuid
from datetime import date

from sqlalchemy import BigInteger, Date, ForeignKey, Integer, Numeric
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class HealthDaily(Base):
    """One application's health-check totals for one UTC day (kept after the raw
    results are pruned)."""

    __tablename__ = "health_daily"

    application_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("applications.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    checks: Mapped[int] = mapped_column(Integer, nullable=False)
    healthy: Mapped[int] = mapped_column(Integer, nullable=False)
    response_ms_sum: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    response_ms_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class MetricsDaily(Base):
    """One server's CPU/memory/disk summary for one UTC day."""

    __tablename__ = "metrics_daily"

    server_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("servers.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    samples: Mapped[int] = mapped_column(Integer, nullable=False)
    cpu_avg: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False)
    cpu_max: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False)
    memory_avg: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False)
    memory_max: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False)
    disk_avg: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False)
    disk_max: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False)
