"""Make and check Uptend licence keys. This is the vendor's tool: customers
never need it, and without the private signing key it cannot issue a key any
installation accepts.

    python -m app.cli.license_tool keygen --out /safe/place/license-signing-key.pem
    python -m app.cli.license_tool issue --signing-key /safe/place/license-signing-key.pem \\
        --customer "Acme Ltd" --servers 10 --expires 2027-12-31
    python -m app.cli.license_tool inspect UPTEND1.xxxx.yyyy

`keygen` writes a new private signing key and prints its public key, which
belongs in PUBLIC_KEYS in app/domain/licensing.py. Keep the private key out of
the repository and backed up: whoever holds it can issue licences, and without
it no new key can be made that installations already shipped will accept.
"""

import argparse
import base64
import os
import secrets
import sys
from datetime import UTC, date, datetime
from pathlib import Path

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.domain import licensing


def _public_key_text(private_key: Ed25519PrivateKey) -> str:
    raw = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.Raw, format=serialization.PublicFormat.Raw
    )
    return base64.b64encode(raw).decode("ascii")


def keygen(out: Path) -> None:
    if out.exists():
        sys.exit(f"{out} already exists: refusing to overwrite a signing key")
    private_key = Ed25519PrivateKey.generate()
    pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    out.parent.mkdir(parents=True, exist_ok=True)
    # Created readable by its owner only (on systems that honour the mode).
    fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(pem)
    print(f"private signing key written to {out}: keep it secret and backed up")
    print(
        f"public key for PUBLIC_KEYS in app/domain/licensing.py:\n{_public_key_text(private_key)}"
    )


def _load_private_key(path: Path) -> Ed25519PrivateKey:
    key = serialization.load_pem_private_key(path.read_bytes(), password=None)
    if not isinstance(key, Ed25519PrivateKey):
        sys.exit(f"{path} is not an Ed25519 private key")
    return key


def issue(
    signing_key: Path, customer: str, servers: int, expires: date | None, edition: str
) -> None:
    if servers < 1:
        sys.exit("--servers must be at least 1")
    private_key = _load_private_key(signing_key)
    key = licensing.sign(
        private_key,
        license_id=f"lic_{secrets.token_hex(6)}",
        customer=customer,
        edition=edition,
        max_servers=servers,
        issued_on=datetime.now(UTC).date(),
        expires_on=expires,
    )
    if _public_key_text(private_key) not in licensing.PUBLIC_KEYS:
        print(
            "warning: this signing key's public key is not in PUBLIC_KEYS, so this build of "
            "Uptend will reject the key below",
            file=sys.stderr,
        )
    print(key)


def inspect(key: str) -> None:
    try:
        license = licensing.verify(key)
    except licensing.LicenseError as exc:
        sys.exit(f"invalid: {exc}")
    expired = license.expired(datetime.now(UTC).date())
    print(f"licence   {license.license_id}")
    print(f"customer  {license.customer}")
    print(f"edition   {license.edition}")
    print(f"servers   {license.max_servers}")
    print(f"issued    {license.issued_on.isoformat()}")
    expires = license.expires_on.isoformat() if license.expires_on else "never"
    print(f"expires   {expires}{' (EXPIRED)' if expired else ''}")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)

    keygen_cmd = commands.add_parser("keygen", help="create a new private signing key")
    keygen_cmd.add_argument("--out", type=Path, required=True)

    issue_cmd = commands.add_parser("issue", help="issue a licence key for a customer")
    issue_cmd.add_argument("--signing-key", type=Path, required=True)
    issue_cmd.add_argument("--customer", required=True)
    issue_cmd.add_argument("--servers", type=int, required=True)
    issue_cmd.add_argument(
        "--expires", type=date.fromisoformat, default=None, help="YYYY-MM-DD; omit for no expiry"
    )
    issue_cmd.add_argument("--edition", default="pro")

    inspect_cmd = commands.add_parser("inspect", help="check a licence key and show its contents")
    inspect_cmd.add_argument("key")

    args = parser.parse_args(argv)
    if args.command == "keygen":
        keygen(args.out)
    elif args.command == "issue":
        issue(args.signing_key, args.customer, args.servers, args.expires, args.edition)
    else:
        inspect(args.key)


if __name__ == "__main__":
    main()
