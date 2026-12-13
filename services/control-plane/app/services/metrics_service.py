"""Read side for Phase 12's metrics: the dashboard's summary cards and
sparkline charts. Write side is agent_service.apply_heartbeat (unchanged);
retention/cleanup is metrics_retention.py.
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models.metrics import MetricsSnapshot

DEFAULT_HOURS = 6
MAX_HOURS = 24 * 7  # never exceed the retention window regardless of request
DEFAULT_LIMIT = 200
MAX_LIMIT = 2000


def _bounded(hours: int | None, limit: int | None) -> tuple[int, int]:
    hours = hours or DEFAULT_HOURS
    if hours <= 0 or hours > MAX_HOURS:
        hours = DEFAULT_HOURS
    limit = limit or DEFAULT_LIMIT
    if limit <= 0 or limit > MAX_LIMIT:
        limit = DEFAULT_LIMIT
    return hours, limit


def get_recent_metrics(
    session: Session,
    server_id: uuid.UUID,
    *,
    hours: int | None = None,
    limit: int | None = None,
) -> list[MetricsSnapshot]:
    hours, limit = _bounded(hours, limit)
    since = datetime.now(UTC) - timedelta(hours=hours)
    stmt = (
        select(MetricsSnapshot)
        .where(MetricsSnapshot.server_id == server_id, MetricsSnapshot.recorded_at >= since)
        .order_by(MetricsSnapshot.recorded_at.desc())
        .limit(limit)
    )
    rows = list(session.scalars(stmt).all())
    rows.reverse()  # oldest first, ready for a chart's x-axis
    return rows


def get_recent_metrics_for_servers(
    session: Session,
    server_ids: list[uuid.UUID],
    *,
    hours: int | None = None,
    limit: int | None = None,
) -> dict[uuid.UUID, list[MetricsSnapshot]]:
    """get_recent_metrics for many servers in one query: the newest `limit`
    snapshots per server, oldest first. Every requested server gets an
    entry, empty if it has reported nothing in the window."""
    hours, limit = _bounded(hours, limit)
    result: dict[uuid.UUID, list[MetricsSnapshot]] = {server_id: [] for server_id in server_ids}
    if not server_ids:
        return result

    since = datetime.now(UTC) - timedelta(hours=hours)
    rank = (
        func.row_number()
        .over(partition_by=MetricsSnapshot.server_id, order_by=MetricsSnapshot.recorded_at.desc())
        .label("rank")
    )
    recent = (
        select(MetricsSnapshot.id, rank)
        .where(MetricsSnapshot.server_id.in_(server_ids), MetricsSnapshot.recorded_at >= since)
        .subquery()
    )
    stmt = (
        select(MetricsSnapshot)
        .join(recent, recent.c.id == MetricsSnapshot.id)
        .where(recent.c.rank <= limit)
        .order_by(MetricsSnapshot.server_id, MetricsSnapshot.recorded_at)
    )
    for row in session.scalars(stmt).all():
        result[row.server_id].append(row)
    return result


def get_latest_metrics(session: Session, server_id: uuid.UUID) -> MetricsSnapshot | None:
    stmt = (
        select(MetricsSnapshot)
        .where(MetricsSnapshot.server_id == server_id)
        .order_by(MetricsSnapshot.recorded_at.desc())
    )
    return session.scalars(stmt).first()
