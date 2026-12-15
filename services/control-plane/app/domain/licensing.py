"""Licence keys: how many servers this installation may manage.

A key is `UPTEND1.<payload>.<signature>`. The payload is base64url JSON and the
signature an Ed25519 signature over the encoded payload, made with the
vendor's private signing key. The control plane holds only the public keys
below, so it can check a key offline but can never make one.

Without a valid key the installation runs as the Community edition, limited
to FREE_SERVER_LIMIT servers. A licence only limits *adding* servers: servers
and applications already running are never stopped, not even when a licence
expires or is removed.

Keys are made with `python -m app.cli.license_tool` (see docs/licensing.md).
"""

import base64
import binascii
import json
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import (
    Ed25519PrivateKey,
    Ed25519PublicKey,
)

KEY_PREFIX = "UPTEND1"
PAYLOAD_VERSION = 1

COMMUNITY = "community"
FREE_SERVER_LIMIT = 3

# Raw 32-byte Ed25519 public keys, base64-encoded. More than one may be listed,
# so a new signing key can be introduced while keys signed with the old one
# keep working.
PUBLIC_KEYS: tuple[str, ...] = ("F8pFK/X0EVTJCXyLSumpl2zb3fN4gGgO1lF6VQOBI7k=",)


class LicenseError(ValueError):
    """The key is malformed, was changed, or was not signed by Uptend."""


@dataclass(frozen=True)
class License:
    license_id: str
    customer: str
    edition: str
    max_servers: int
    issued_on: date
    expires_on: date | None  # None: never expires

    def expired(self, today: date) -> bool:
        return self.expires_on is not None and today > self.expires_on


@dataclass(frozen=True)
class LicenseStatus:
    # community: no key; active: a valid key in force; expired / invalid: a key
    # is stored but gives nothing, so the Community limit applies.
    state: str
    edition: str
    max_servers: int
    license: License | None = None
    problem: str | None = None


def _b64encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64decode(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def normalise(key: str) -> str:
    """Keys get pasted from e-mails and PDFs: drop every space and line break."""
    return "".join(key.split())


def sign(
    private_key: Ed25519PrivateKey,
    *,
    license_id: str,
    customer: str,
    edition: str,
    max_servers: int,
    issued_on: date,
    expires_on: date | None,
) -> str:
    payload = {
        "v": PAYLOAD_VERSION,
        "id": license_id,
        "customer": customer,
        "edition": edition,
        "servers": max_servers,
        "issued": issued_on.isoformat(),
        "expires": expires_on.isoformat() if expires_on else None,
    }
    encoded = _b64encode(json.dumps(payload, separators=(",", ":"), sort_keys=True).encode())
    signature = private_key.sign(encoded.encode("ascii"))
    return f"{KEY_PREFIX}.{encoded}.{_b64encode(signature)}"


def verify(key: str, public_keys: Iterable[str] | None = None) -> License:
    """The licence a key carries. Raises LicenseError unless one of the public
    keys verifies its signature."""
    parts = normalise(key).split(".")
    if len(parts) != 3 or parts[0] != KEY_PREFIX:
        raise LicenseError("this is not an Uptend licence key")
    _, encoded, signature_text = parts
    try:
        message = encoded.encode("ascii")
        signature = _b64decode(signature_text)
    except (UnicodeEncodeError, binascii.Error, ValueError) as exc:
        raise LicenseError("this is not an Uptend licence key") from exc

    for public_key in PUBLIC_KEYS if public_keys is None else public_keys:
        try:
            Ed25519PublicKey.from_public_bytes(base64.b64decode(public_key)).verify(
                signature, message
            )
            break
        except InvalidSignature:
            continue
    else:
        raise LicenseError("this licence key was not issued by Uptend, or it has been changed")

    try:
        data = json.loads(_b64decode(encoded))
        if data.get("v") != PAYLOAD_VERSION:
            raise ValueError(f"unknown licence version {data.get('v')!r}")
        max_servers = int(data["servers"])
        if max_servers < 1:
            raise ValueError("a licence must allow at least one server")
        return License(
            license_id=str(data["id"]),
            customer=str(data["customer"]),
            edition=str(data["edition"]),
            max_servers=max_servers,
            issued_on=date.fromisoformat(data["issued"]),
            expires_on=date.fromisoformat(data["expires"]) if data.get("expires") else None,
        )
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise LicenseError("this licence key's contents could not be read") from exc


def status_for(key: str | None, today: date) -> LicenseStatus:
    """What a stored key (or none) entitles this installation to today."""
    if not key:
        return LicenseStatus(state=COMMUNITY, edition=COMMUNITY, max_servers=FREE_SERVER_LIMIT)
    try:
        license = verify(key)
    except LicenseError as exc:
        return LicenseStatus(
            state="invalid", edition=COMMUNITY, max_servers=FREE_SERVER_LIMIT, problem=str(exc)
        )
    if license.expired(today):
        return LicenseStatus(
            state="expired",
            edition=COMMUNITY,
            max_servers=FREE_SERVER_LIMIT,
            license=license,
            problem=f"the licence expired on {license.expires_on.isoformat()}",
        )
    # A paid licence never allows fewer servers than having no licence at all.
    return LicenseStatus(
        state="active",
        edition=license.edition,
        max_servers=max(license.max_servers, FREE_SERVER_LIMIT),
        license=license,
    )
