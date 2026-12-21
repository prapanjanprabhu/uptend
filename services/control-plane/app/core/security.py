import base64
import hashlib
import hmac
import secrets
from datetime import UTC, datetime, timedelta

import bcrypt
import jwt

from app.core.config import settings

ACCESS_TOKEN_TYPE = "access"

# bcrypt only reads the first 72 bytes of its input. Hashing a longer password
# directly would make everything past byte 72 irrelevant, so anyone who knew the
# first 72 bytes could log in with any ending. New hashes therefore feed bcrypt a
# fixed-length digest of the whole password and carry a prefix saying so.
_BCRYPT_MAX_BYTES = 72
_PREHASH_SCHEME = "bcrypt-sha256$"
# Keys the digest so a leaked plain-SHA-256 password list cannot be replayed
# against these hashes. It is a domain label, not a secret.
_PREHASH_KEY = b"uptend-password-v1"


def _prehash(password: str) -> bytes:
    digest = hmac.new(_PREHASH_KEY, password.encode("utf-8"), hashlib.sha256).digest()
    return base64.b64encode(digest)  # 44 ASCII bytes: no NULs, under bcrypt's limit


def hash_password(password: str) -> str:
    hashed = bcrypt.hashpw(_prehash(password), bcrypt.gensalt()).decode("utf-8")
    return _PREHASH_SCHEME + hashed


def verify_password(password: str, password_hash: str) -> bool:
    if password_hash.startswith(_PREHASH_SCHEME):
        stored = password_hash[len(_PREHASH_SCHEME) :].encode("utf-8")
        return bcrypt.checkpw(_prehash(password), stored)
    # Legacy hash: bcrypt over the raw bytes, which only ever covered the first
    # 72. A longer password cannot be checked in full, so refuse it rather than
    # accept a matching prefix; the account needs a password reset.
    raw = password.encode("utf-8")
    if len(raw) > _BCRYPT_MAX_BYTES:
        return False
    return bcrypt.checkpw(raw, password_hash.encode("utf-8"))


def needs_rehash(password_hash: str) -> bool:
    """True for hashes made before the pre-hash scheme; upgrade them after a
    successful login."""
    return not password_hash.startswith(_PREHASH_SCHEME)


def hash_token(raw_token: str) -> str:
    """One-way hash for refresh tokens stored at rest — never store the raw token."""
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_token() -> str:
    return secrets.token_urlsafe(32)


def create_access_token(user_id: str, roles: list[str]) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": user_id,
        "roles": roles,
        "type": ACCESS_TOKEN_TYPE,
        "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_ttl_minutes),
    }
    return jwt.encode(payload, settings.control_plane_secret_key, algorithm="HS256")


def decode_access_token(token: str) -> dict:
    payload = jwt.decode(token, settings.control_plane_secret_key, algorithms=["HS256"])
    if payload.get("type") != ACCESS_TOKEN_TYPE:
        raise jwt.InvalidTokenError("unexpected token type")
    return payload


MFA_TOKEN_TYPE = "mfa"
MFA_TOKEN_MINUTES = 5


def create_mfa_token(user_id: str) -> str:
    """Short-lived proof that the password step succeeded, exchanged for a
    session once the second factor is verified. Grants nothing by itself."""
    now = datetime.now(UTC)
    payload = {
        "sub": user_id,
        "type": MFA_TOKEN_TYPE,
        "iat": now,
        "exp": now + timedelta(minutes=MFA_TOKEN_MINUTES),
    }
    return jwt.encode(payload, settings.control_plane_secret_key, algorithm="HS256")


def decode_mfa_token(token: str) -> dict:
    payload = jwt.decode(token, settings.control_plane_secret_key, algorithms=["HS256"])
    if payload.get("type") != MFA_TOKEN_TYPE:
        raise jwt.InvalidTokenError("unexpected token type")
    return payload
