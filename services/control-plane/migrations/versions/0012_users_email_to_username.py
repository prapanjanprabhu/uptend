"""Switches the platform's login identifier from email to username.

The dashboard's login form and every admin-account flow (the native
installer's bootstrap_admin CLI included) now ask for a username instead of
an email address — see app/db/models/user.py's User.username. This renames
the existing `users.email` column in place (preserving every row's existing
value, since a prior email address is still a perfectly valid string to log
in with going forward) rather than dropping and recreating it.

Revision ID: 0012
Revises: 0011
Create Date: 2026-09-29 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0012"
down_revision: str | None = "0011"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.alter_column(
        "users",
        "email",
        new_column_name="username",
        existing_type=sa.String(length=320),
        type_=sa.String(length=150),
    )
    op.execute("ALTER TABLE users RENAME CONSTRAINT users_email_key TO users_username_key")


def downgrade() -> None:
    op.execute("ALTER TABLE users RENAME CONSTRAINT users_username_key TO users_email_key")
    op.alter_column(
        "users",
        "username",
        new_column_name="email",
        existing_type=sa.String(length=150),
        type_=sa.String(length=320),
    )
