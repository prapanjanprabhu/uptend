import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.db import audit_chain
from app.db.models.audit import AuditLog
from app.db.models.user import User

DEFAULT_LIMIT = 100
MAX_LIMIT = 500


def record(
    session: Session,
    *,
    actor_id: uuid.UUID | None,
    action: str,
    target_type: str,
    target_id: str,
    detail: dict | None = None,
) -> AuditLog:
    """Write one audit log entry.

    `detail` must never contain a password, token, private key, or secret
    value — callers pass only non-sensitive context (e.g. a failure reason).
    """
    entry = AuditLog(
        actor_id=actor_id,
        action=action,
        target_type=target_type,
        target_id=target_id,
        detail=detail,
        occurred_at=datetime.now(UTC),
    )
    session.add(entry)
    session.flush()
    return entry


@dataclass
class AuditEntryView:
    id: uuid.UUID
    actor_id: uuid.UUID | None
    actor_username: str | None
    action: str
    target_type: str
    target_id: str
    detail: dict | None
    occurred_at: datetime


def list_entries(
    session: Session,
    *,
    action: str | None = None,
    target_type: str | None = None,
    limit: int | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> list[AuditEntryView]:
    limit = limit or DEFAULT_LIMIT
    if limit <= 0 or limit > MAX_LIMIT:
        limit = DEFAULT_LIMIT

    stmt = select(AuditLog, User.username).join(User, User.id == AuditLog.actor_id, isouter=True)
    if action:
        stmt = stmt.where(AuditLog.action == action)
    if target_type:
        stmt = stmt.where(AuditLog.target_type == target_type)
    if date_from:
        stmt = stmt.where(AuditLog.occurred_at >= date_from)
    if date_to:
        stmt = stmt.where(AuditLog.occurred_at <= date_to)
    stmt = stmt.order_by(AuditLog.occurred_at.desc()).limit(limit)

    return [
        AuditEntryView(
            id=entry.id,
            actor_id=entry.actor_id,
            actor_username=actor_username,
            action=entry.action,
            target_type=entry.target_type,
            target_id=entry.target_id,
            detail=entry.detail,
            occurred_at=entry.occurred_at,
        )
        for entry, actor_username in session.execute(stmt).all()
    ]


class AuditDeleteError(Exception):
    """The delete request was not a valid, unambiguous selection."""


def _selection(
    *,
    ids: list[uuid.UUID] | None,
    date_from: datetime | None,
    date_to: datetime | None,
    delete_all: bool,
    confirm: bool,
):
    """The WHERE clause for exactly one selection mode, or AuditDeleteError."""
    modes = sum([bool(ids), date_from is not None or date_to is not None, delete_all])
    if modes != 1:
        raise AuditDeleteError("choose exactly one of: specific entries, a date range, or all")
    if delete_all:
        if not confirm:
            raise AuditDeleteError("deleting everything needs confirm=true")
        return None
    if ids:
        return AuditLog.id.in_(ids)
    if date_from is not None and date_to is not None and date_to < date_from:
        raise AuditDeleteError("the end of the date range is before its start")
    conditions = []
    if date_from is not None:
        conditions.append(AuditLog.occurred_at >= date_from)
    if date_to is not None:
        conditions.append(AuditLog.occurred_at <= date_to)
    return conditions[0] if len(conditions) == 1 else conditions[0] & conditions[1]


def count_matching(session: Session, **selection) -> int:
    where = _selection(**selection)
    stmt = select(func.count()).select_from(AuditLog)
    if where is not None:
        stmt = stmt.where(where)
    return int(session.scalar(stmt) or 0)


def delete_matching(session: Session, **selection) -> int:
    where = _selection(**selection)
    seq_query = select(func.min(AuditLog.seq))
    stmt = delete(AuditLog)
    if where is not None:
        seq_query = seq_query.where(where)
        stmt = stmt.where(where)
    first_removed = session.scalar(seq_query)
    deleted = session.execute(stmt).rowcount or 0
    session.flush()
    if deleted:
        # Close the gap so verification does not read an authorized deletion as
        # tampering; the deletion itself is recorded right after, by the caller.
        audit_chain.rechain_from(session, first_removed)
    return int(deleted)


def delete_one(session: Session, entry_id: uuid.UUID) -> bool:
    return (
        delete_matching(
            session, ids=[entry_id], date_from=None, date_to=None, delete_all=False, confirm=False
        )
        > 0
    )
