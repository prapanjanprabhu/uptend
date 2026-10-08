"""Time-based one-time passwords (RFC 6238) with the standard parameters every
authenticator app understands: HMAC-SHA1, 30-second steps, 6 digits.

Implemented with the standard library so multi-factor login adds no new
dependency to the platform.
"""

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

STEP_SECONDS = 30
DIGITS = 6


def new_secret() -> str:
    """A 160-bit shared secret, base32 without padding (what authenticator apps expect)."""
    return base64.b32encode(secrets.token_bytes(20)).decode("ascii").rstrip("=")


def _key(secret: str) -> bytes:
    cleaned = secret.replace(" ", "").upper()
    return base64.b32decode(cleaned + "=" * (-len(cleaned) % 8))


def code_for_step(secret: str, step: int) -> str:
    digest = hmac.new(_key(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    value = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(value % 10**DIGITS).zfill(DIGITS)


def current_step(now: float | None = None) -> int:
    return int((time.time() if now is None else now) // STEP_SECONDS)


def verify(
    secret: str,
    code: str,
    *,
    now: float | None = None,
    window: int = 1,
    after_step: int | None = None,
) -> int | None:
    """Return the matching time step, or None.

    `window` accepts codes from that many steps either side (clock drift).
    `after_step` rejects any step at or before it, so a code that was already
    used cannot be replayed.
    """
    candidate = code.strip().replace(" ", "")
    if len(candidate) != DIGITS or not candidate.isdigit():
        return None
    base = current_step(now)
    matched: int | None = None
    for step in range(base - window, base + window + 1):
        if hmac.compare_digest(code_for_step(secret, step), candidate):
            if after_step is None or step > after_step:
                matched = step
    return matched


def provisioning_uri(secret: str, account: str, issuer: str) -> str:
    label = quote(f"{issuer}:{account}", safe="")
    return (
        f"otpauth://totp/{label}?secret={secret}&issuer={quote(issuer, safe='')}"
        f"&algorithm=SHA1&digits={DIGITS}&period={STEP_SECONDS}"
    )
