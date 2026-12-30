"""Give accounts whose username is an email address a plain username.

The first administrator was created with whatever UPTEND_BOOTSTRAP_ADMIN_USERNAME
said, often an email address, and the dashboard shows the username in its top
bar. Such an address moves to the email column and the part before the @ becomes
the username. Signing in with the address still works, because sign-in accepts
a username or an email address.

An account is left alone when it already has a different email address, or when
another account uses the address as its email: renaming it would stop the
address from signing in.

Revision ID: 0032
Revises: 0031
Create Date: 2026-12-30 21:30:00.000000

"""

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0032"
down_revision: str | None = "0031"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def _base_username(address: str) -> str:
    local = address.split("@", 1)[0]
    base = re.sub(r"[^a-z0-9._-]+", "-", local.lower()).strip("._-") or "admin"
    if len(base) < 3:
        base = f"{base}-user"
    return base[:140]


def upgrade() -> None:
    conn = op.get_bind()
    taken = {row[0] for row in conn.execute(sa.text("SELECT username FROM users"))}
    emails = {
        row[0]
        for row in conn.execute(sa.text("SELECT lower(email) FROM users WHERE email IS NOT NULL"))
    }
    rows = conn.execute(
        sa.text(
            "SELECT id, username, email FROM users WHERE username LIKE '%@%' ORDER BY created_at"
        )
    ).fetchall()
    for user_id, username, email in rows:
        address = username.strip().lower()
        if email is not None and email.lower() != address:
            continue
        if email is None and address in emails:
            continue
        base = _base_username(address)
        name, number = base, 2
        while name in taken:
            name, number = f"{base}-{number}", number + 1
        conn.execute(
            sa.text("UPDATE users SET username = :name, email = :email WHERE id = :id"),
            {"name": name, "email": address, "id": user_id},
        )
        taken.discard(username)
        taken.add(name)
        emails.add(address)


def downgrade() -> None:
    # Nothing to undo safely: afterwards it is no longer known which accounts
    # had their address as the username, and signing in with the address works
    # either way.
    pass
