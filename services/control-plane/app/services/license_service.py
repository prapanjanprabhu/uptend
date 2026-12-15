"""The installation's licence: storing the key and enforcing its server limit.

The limit applies only when a server is added. Nothing already registered is
ever stopped or hidden, so an expired or removed licence cannot take a running
application down. See app/domain/licensing.py for the key format.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, func, select, text
from sqlalchemy.orm import Session

from app.db.models.enums import ServerStatus
from app.db.models.license import LicenseKey
from app.db.models.server import Server
from app.domain import licensing
from app.domain.licensing import LicenseError, LicenseStatus
from app.services import audit_service

# Serialises "count servers, then add one" so two requests at once cannot both
# take the last free place. Any fixed number works; this one spells "UPTL".
_SERVER_LIMIT_LOCK = 0x5550544C


class ServerLimitReached(Exception):
    """Adding a server would exceed what the licence allows."""


def _today():
    return datetime.now(UTC).date()


def stored_key(session: Session) -> str | None:
    row = session.scalars(
        select(LicenseKey).order_by(LicenseKey.created_at.desc()).limit(1)
    ).first()
    return row.key if row else None


def current_status(session: Session) -> LicenseStatus:
    return licensing.status_for(stored_key(session), _today())


def servers_in_use(session: Session) -> int:
    """Every registered server counts, in any organisation, until it is
    decommissioned."""
    return session.scalar(
        select(func.count()).select_from(Server).where(Server.status != ServerStatus.DECOMMISSIONED)
    )


def limit_message(status: LicenseStatus, used: int) -> str:
    fix = "An administrator can add a licence key with more servers under Settings → Licence."
    if status.state == "active":
        return (
            f"Your licence allows {status.max_servers} servers and {used} are registered. " f"{fix}"
        )
    reason = f"{status.problem[0].upper()}{status.problem[1:]}, so " if status.problem else ""
    return (
        f"{reason}the Community edition's limit of {status.max_servers} servers applies "
        f"and {used} are registered. {fix}"
    )


def ensure_can_add_server(session: Session) -> None:
    """Raises ServerLimitReached when every server the licence allows is in use.

    Takes a transaction-level lock first, held until the request commits, so
    the count stays true until the new server is saved."""
    session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": _SERVER_LIMIT_LOCK})
    status = current_status(session)
    used = servers_in_use(session)
    if used >= status.max_servers:
        raise ServerLimitReached(limit_message(status, used))


def activate(session: Session, key: str, *, actor_id: uuid.UUID | None) -> LicenseStatus:
    """Replaces the installation's licence with `key`. Raises LicenseError for
    a key that is forged, damaged or already expired."""
    license = licensing.verify(key)
    if license.expired(_today()):
        raise LicenseError(f"this licence expired on {license.expires_on.isoformat()}")

    session.execute(delete(LicenseKey))
    session.add(LicenseKey(key=licensing.normalise(key), license_id=license.license_id))
    audit_service.record(
        session,
        actor_id=actor_id,
        action="license.activate",
        target_type="license",
        target_id=license.license_id,
        detail={
            "customer": license.customer,
            "edition": license.edition,
            "max_servers": license.max_servers,
            "expires_on": license.expires_on.isoformat() if license.expires_on else None,
        },
    )
    session.flush()
    return current_status(session)


def remove(session: Session, *, actor_id: uuid.UUID | None) -> None:
    """Removes the licence; the installation falls back to the Community limit."""
    status = current_status(session)
    session.execute(delete(LicenseKey))
    if status.license is not None or status.state == "invalid":
        audit_service.record(
            session,
            actor_id=actor_id,
            action="license.remove",
            target_type="license",
            target_id=status.license.license_id if status.license else "unknown",
        )
    session.flush()
