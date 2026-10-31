"""Multi-factor login — see docs/security.md.

TOTP codes from an authenticator app, plus single-use recovery codes for a lost
phone. A user enrols in two steps (setup → enable with a first valid code) so a
mistyped secret cannot lock them out. Wrong codes are counted; five in a row
lock the second factor for five minutes, which is what stops guessing a
6-digit code.
"""

import hashlib
import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy.orm import Session

from app.core import totp
from app.core.config import settings
from app.core.secret_crypto import decrypt_secret, encrypt_secret
from app.db.models.user import User

MAX_FAILED_ATTEMPTS = 5
LOCK_MINUTES = 5
RECOVERY_CODE_COUNT = 8


class MfaError(Exception):
    """Stable code in the message: not_enrolled | invalid_code | locked | already_enrolled."""


@dataclass
class SetupInfo:
    secret: str
    otpauth_uri: str


def required_roles() -> set[str]:
    return {r.strip() for r in settings.mfa_required_roles.split(",") if r.strip()}


def is_enabled(user: User) -> bool:
    return user.mfa_enabled_at is not None and user.mfa_secret_encrypted is not None


def setup_required(user: User, roles: set[str] | frozenset[str]) -> bool:
    """True when policy demands a second factor from this user and they have none."""
    if user.organisation_id is not None:
        # Customer accounts may turn two-step sign-in on, but are not forced to
        # before they can use the dashboard; the policy covers platform staff.
        return False
    return not is_enabled(user) and bool(required_roles() & set(roles))


def _hash_recovery(code: str) -> str:
    return hashlib.sha256(code.strip().replace("-", "").lower().encode()).hexdigest()


def _new_recovery_codes() -> list[str]:
    return [f"{secrets.token_hex(3)}-{secrets.token_hex(3)}" for _ in range(RECOVERY_CODE_COUNT)]


def begin_setup(session: Session, user: User) -> SetupInfo:
    if is_enabled(user):
        raise MfaError("already_enrolled")
    secret = totp.new_secret()
    user.mfa_secret_encrypted = encrypt_secret(secret)
    user.mfa_enabled_at = None
    user.mfa_last_step = None
    session.flush()
    return SetupInfo(secret, totp.provisioning_uri(secret, user.username, settings.mfa_issuer))


def enable(session: Session, user: User, code: str) -> list[str]:
    """Confirm enrolment with a first valid code; returns the recovery codes (shown once)."""
    if is_enabled(user):
        raise MfaError("already_enrolled")
    if user.mfa_secret_encrypted is None:
        raise MfaError("not_enrolled")
    step = totp.verify(decrypt_secret(user.mfa_secret_encrypted), code)
    if step is None:
        raise MfaError("invalid_code")
    codes = _new_recovery_codes()
    user.mfa_enabled_at = datetime.now(UTC)
    user.mfa_last_step = step
    user.mfa_recovery_hashes = [_hash_recovery(c) for c in codes]
    user.mfa_failed_attempts = 0
    user.mfa_locked_until = None
    session.flush()
    return codes


def verify_login(session: Session, user: User, code: str) -> str:
    """Check a TOTP or recovery code. Returns "totp" or "recovery"."""
    if not is_enabled(user):
        raise MfaError("not_enrolled")
    now = datetime.now(UTC)
    if user.mfa_locked_until is not None and user.mfa_locked_until > now:
        raise MfaError("locked")

    secret = decrypt_secret(user.mfa_secret_encrypted)
    step = totp.verify(secret, code, after_step=user.mfa_last_step)
    if step is not None:
        user.mfa_last_step = step
        user.mfa_failed_attempts = 0
        session.flush()
        return "totp"

    hashed = _hash_recovery(code)
    remaining = list(user.mfa_recovery_hashes or [])
    if hashed in remaining and len(code.strip()) >= 8:
        remaining.remove(hashed)
        user.mfa_recovery_hashes = remaining
        user.mfa_failed_attempts = 0
        session.flush()
        return "recovery"

    user.mfa_failed_attempts = (user.mfa_failed_attempts or 0) + 1
    if user.mfa_failed_attempts >= MAX_FAILED_ATTEMPTS:
        user.mfa_locked_until = now + timedelta(minutes=LOCK_MINUTES)
        user.mfa_failed_attempts = 0
    session.flush()
    raise MfaError("invalid_code")


def disable(session: Session, user: User) -> None:
    user.mfa_secret_encrypted = None
    user.mfa_enabled_at = None
    user.mfa_recovery_hashes = None
    user.mfa_last_step = None
    user.mfa_failed_attempts = 0
    user.mfa_locked_until = None
    session.flush()


def regenerate_recovery_codes(session: Session, user: User) -> list[str]:
    if not is_enabled(user):
        raise MfaError("not_enrolled")
    codes = _new_recovery_codes()
    user.mfa_recovery_hashes = [_hash_recovery(c) for c in codes]
    session.flush()
    return codes


def recovery_codes_remaining(user: User) -> int:
    return len(user.mfa_recovery_hashes or [])


def get_user(session: Session, user_id: uuid.UUID) -> User | None:
    return session.get(User, user_id)
