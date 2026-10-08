"""Scoped API tokens for automation — see docs/security.md.

A token acts as its owner but only for the permissions listed in its scopes, so
a CI job that only needs to deploy cannot also stop servers or read the audit
log. Tokens can expire and be revoked, and only their hash is stored.
"""

import secrets
import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import hash_token
from app.db.models.api_token import ApiToken
from app.db.models.user import User
from app.domain.permissions import KNOWN_PERMISSIONS, has_permission
from app.services import auth_service

TOKEN_PREFIX = "hlr_"
MAX_TOKENS_PER_USER = 25
# last_used_at is written at most this often, so a busy integration is not a write per request.
_TOUCH_INTERVAL = timedelta(minutes=1)


class TokenError(Exception):
    """Stable code in the message."""


def _now() -> datetime:
    return datetime.now(UTC)


def create_token(
    session: Session,
    user: User,
    *,
    name: str,
    scopes: list[str],
    expires_in_days: int | None,
) -> tuple[str, ApiToken]:
    """Returns (raw token, row). The raw token cannot be retrieved again."""
    owner_roles = set(auth_service.get_role_names(user))
    cleaned = sorted({s.strip() for s in scopes if s.strip()})
    if not cleaned:
        raise TokenError("no_scopes")
    for scope in cleaned:
        if scope not in KNOWN_PERMISSIONS:
            raise TokenError(f"unknown_scope:{scope}")
        if not has_permission(owner_roles, scope):
            raise TokenError(f"scope_not_allowed:{scope}")
    active = session.scalars(
        select(ApiToken).where(ApiToken.user_id == user.id, ApiToken.revoked_at.is_(None))
    ).all()
    if len(active) >= MAX_TOKENS_PER_USER:
        raise TokenError("too_many_tokens")

    raw = TOKEN_PREFIX + secrets.token_urlsafe(32)
    row = ApiToken(
        user_id=user.id,
        name=name.strip(),
        token_hash=hash_token(raw),
        prefix=raw[:10],
        scopes=cleaned,
        expires_at=_now() + timedelta(days=expires_in_days) if expires_in_days else None,
    )
    session.add(row)
    session.flush()
    return raw, row


def authenticate(session: Session, raw: str) -> tuple[User, ApiToken] | None:
    if not raw.startswith(TOKEN_PREFIX):
        return None
    row = session.scalars(select(ApiToken).where(ApiToken.token_hash == hash_token(raw))).first()
    if row is None or row.revoked_at is not None:
        return None
    now = _now()
    if row.expires_at is not None and row.expires_at <= now:
        return None
    user = session.get(User, row.user_id)
    if user is None or not user.is_active:
        return None
    if row.last_used_at is None or now - row.last_used_at > _TOUCH_INTERVAL:
        row.last_used_at = now
        session.flush()
    return user, row


def list_tokens(session: Session, *, user_id: uuid.UUID | None) -> list[ApiToken]:
    stmt = select(ApiToken).order_by(ApiToken.created_at.desc())
    if user_id is not None:
        stmt = stmt.where(ApiToken.user_id == user_id)
    return list(session.scalars(stmt).all())


def revoke(session: Session, token_id: uuid.UUID) -> ApiToken | None:
    row = session.get(ApiToken, token_id)
    if row is None:
        return None
    if row.revoked_at is None:
        row.revoked_at = _now()
        session.flush()
    return row
