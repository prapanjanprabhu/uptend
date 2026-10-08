"""Brute-force protection for the password step of sign-in.

Failures are counted per username (whether or not that user exists, so the
answer never reveals which usernames are real). After MAX_FAILURES wrong
passwords within WINDOW the username is locked for LOCK_FOR. A correct password
clears the count. This is in the database, so it survives restarts and is
shared by every worker.
"""

from datetime import UTC, datetime, timedelta

from sqlalchemy import Column, DateTime, Integer, String, delete
from sqlalchemy.orm import Session

from app.db.base import Base

MAX_FAILURES = 8
WINDOW = timedelta(minutes=15)
LOCK_FOR = timedelta(minutes=10)


class LoginThrottle(Base):
    __tablename__ = "login_throttle"

    username = Column(String(150), primary_key=True)
    failures = Column(Integer, nullable=False, default=0)
    window_started_at = Column(DateTime(timezone=True), nullable=False)
    locked_until = Column(DateTime(timezone=True), nullable=True)


class LoginLocked(Exception):
    def __init__(self, retry_after_seconds: int):
        super().__init__("too many failed sign-in attempts")
        self.retry_after_seconds = retry_after_seconds


def _now() -> datetime:
    return datetime.now(UTC)


def _key(username: str) -> str:
    return username.strip().lower()[:150]


def check(session: Session, username: str) -> None:
    """Raise LoginLocked if this username is currently locked."""
    row = session.get(LoginThrottle, _key(username))
    if row is not None and row.locked_until is not None and row.locked_until > _now():
        raise LoginLocked(int((row.locked_until - _now()).total_seconds()) + 1)


def record_failure(session: Session, username: str) -> bool:
    """Count a wrong password. Returns True if this failure locked the username."""
    key, now = _key(username), _now()
    row = session.get(LoginThrottle, key)
    if row is None:
        row = LoginThrottle(username=key, failures=0, window_started_at=now)
        session.add(row)
    if now - row.window_started_at > WINDOW or (row.locked_until and row.locked_until <= now):
        row.failures, row.window_started_at, row.locked_until = 0, now, None
    row.failures += 1
    locked = row.failures >= MAX_FAILURES
    if locked:
        row.locked_until = now + LOCK_FOR
        row.failures = 0
        row.window_started_at = now
    session.flush()
    return locked


def record_success(session: Session, username: str) -> None:
    session.execute(delete(LoginThrottle).where(LoginThrottle.username == _key(username)))


def prune(session: Session) -> int:
    cutoff = _now() - WINDOW
    result = session.execute(
        delete(LoginThrottle).where(
            LoginThrottle.window_started_at < cutoff,
            (LoginThrottle.locked_until.is_(None)) | (LoginThrottle.locked_until < _now()),
        )
    )
    return result.rowcount or 0
