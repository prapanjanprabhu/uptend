"""Tamper-evident audit log — see docs/audit-integrity.md.

Every audit entry stores the SHA-256 of its own content together with the hash
of the entry before it (`prev_hash`), so the log is a hash chain. Changing,
deleting or inserting an entry anywhere in the past breaks every hash after it,
and `verify_chain` reports where.

This makes tampering *evident*, not impossible: someone with write access to
the database can still rewrite the whole chain consistently. To close that
gap, copy the head hash `GET /audit-log/verify` returns to somewhere the
database administrator cannot write (a printout, a ticket, another system) and
compare later.

The chain is maintained in a SQLAlchemy `before_flush` hook, so every code path
that adds an `AuditLog` — the audit service and the places that insert one
directly — is covered without each call site knowing about it. Writers are
serialized by a transaction-scoped PostgreSQL advisory lock, so two concurrent
requests cannot both extend the chain from the same predecessor.
"""

import hashlib
import json
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import event, inspect, select, text
from sqlalchemy.orm import Session

from app.db.models.audit import AuditLog

CHAIN_VERSION = 1
# Arbitrary, fixed 64-bit key for pg_advisory_xact_lock; only audit writers use it.
_ADVISORY_LOCK_KEY = 7_420_017_001
_BATCH = 1000


def _take_chain_lock(session: Session) -> None:
    """Serialise audit writers. The wait is bounded: a request that stalls while
    holding this lock (a dropped client, a stuck handler) must make later writers
    fail with an error after a few seconds rather than freeze every request that
    records an audit entry, sign-in included, for as long as the holder lives."""
    session.execute(text("SET LOCAL lock_timeout = '10s'"))
    session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _ADVISORY_LOCK_KEY})
    session.execute(text("SET LOCAL lock_timeout = 0"))


def compute_entry_hash(
    prev_hash: str | None,
    *,
    entry_id,
    actor_id,
    action: str,
    target_type: str,
    target_id: str,
    detail: dict | None,
    occurred_at: datetime,
) -> str:
    when = occurred_at if occurred_at.tzinfo else occurred_at.replace(tzinfo=UTC)
    payload = json.dumps(
        {
            "v": CHAIN_VERSION,
            "prev": prev_hash or "",
            "id": str(entry_id),
            "actor": str(actor_id) if actor_id else None,
            "action": action,
            "target_type": target_type,
            "target_id": target_id,
            "detail": detail,
            "at": when.astimezone(UTC).isoformat(),
        },
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def _hash_of(entry: AuditLog, prev_hash: str | None) -> str:
    return compute_entry_hash(
        prev_hash,
        entry_id=entry.id,
        actor_id=entry.actor_id,
        action=entry.action,
        target_type=entry.target_type,
        target_id=entry.target_id,
        detail=entry.detail,
        occurred_at=entry.occurred_at,
    )


def head_hash(session: Session) -> str | None:
    return session.scalar(
        select(AuditLog.entry_hash)
        .where(AuditLog.entry_hash.is_not(None))
        .order_by(AuditLog.seq.desc())
        .limit(1)
    )


def _chain_new_entries(session: Session, _flush_context, _instances) -> None:
    new_entries = [obj for obj in session.new if isinstance(obj, AuditLog) and not obj.entry_hash]
    if not new_entries:
        return
    # Held until this transaction ends, so the order in which writers take the
    # lock is the order their entries are appended to the chain.
    _take_chain_lock(session)
    previous = head_hash(session)
    for entry in sorted(new_entries, key=lambda e: inspect(e).insert_order or 0):
        if entry.id is None:
            entry.id = uuid.uuid4()
        entry.prev_hash = previous
        entry.entry_hash = _hash_of(entry, previous)
        previous = entry.entry_hash


event.listen(Session, "before_flush", _chain_new_entries)


# --- verification and repair ---------------------------------------------------------


@dataclass
class ChainReport:
    ok: bool
    checked: int
    head_hash: str | None
    problem: dict | None = None


def verify_chain(session: Session) -> ChainReport:
    """Walk the whole log in order and recompute every hash."""
    previous: str | None = None
    checked = 0
    last_seq = 0
    while True:
        batch = session.scalars(
            select(AuditLog).where(AuditLog.seq > last_seq).order_by(AuditLog.seq).limit(_BATCH)
        ).all()
        if not batch:
            break
        for entry in batch:
            expected = _hash_of(entry, previous)
            if entry.prev_hash != previous:
                return ChainReport(
                    False,
                    checked,
                    previous,
                    {
                        "seq": entry.seq,
                        "id": str(entry.id),
                        "reason": "an entry before this one was removed or changed",
                    },
                )
            if entry.entry_hash != expected:
                return ChainReport(
                    False,
                    checked,
                    previous,
                    {"seq": entry.seq, "id": str(entry.id), "reason": "this entry was modified"},
                )
            previous = entry.entry_hash
            checked += 1
            last_seq = entry.seq
            session.expunge(entry)
    return ChainReport(True, checked, previous)


def rechain_from(session: Session, from_seq: int | None) -> int:
    """Recompute the hashes of every entry at or after `from_seq`.

    Used right after an authorized deletion (the dashboard's delete feature),
    which would otherwise leave a hole the verifier reports as tampering. The
    deletion itself is written to the log afterwards, so it stays on record.
    """
    _take_chain_lock(session)
    previous = None
    if from_seq is not None:
        previous = session.scalar(
            select(AuditLog.entry_hash)
            .where(AuditLog.seq < from_seq)
            .order_by(AuditLog.seq.desc())
            .limit(1)
        )
    query = select(AuditLog).order_by(AuditLog.seq)
    if from_seq is not None:
        query = query.where(AuditLog.seq >= from_seq)
    count = 0
    for entry in session.scalars(query).all():
        entry.prev_hash = previous
        entry.entry_hash = _hash_of(entry, previous)
        previous = entry.entry_hash
        count += 1
    session.flush()
    return count
