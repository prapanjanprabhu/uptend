"""Customer organisations: tenant ownership of users, servers, applications,
audit entries and notifications, plus a sign-in email address.

Existing rows keep organisation_id NULL, which means "platform": the operator
still sees all of it.

Revision ID: 0027
Revises: 0026
Create Date: 2026-11-01 10:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None

_TENANT_TABLES = ("users", "servers", "applications", "audit_logs", "notifications")


def upgrade() -> None:
    op.create_table(
        "organisations",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column("name", sa.String(150), nullable=False),
        sa.Column("name_key", sa.String(150), nullable=False, unique=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    for table in _TENANT_TABLES:
        op.add_column(
            table,
            sa.Column(
                "organisation_id",
                postgresql.UUID(as_uuid=True),
                sa.ForeignKey("organisations.id"),
                nullable=True,
            ),
        )
        op.create_index(f"ix_{table}_organisation_id", table, ["organisation_id"])
    op.add_column("users", sa.Column("email", sa.String(254), nullable=True))
    op.create_unique_constraint("uq_users_email", "users", ["email"])


def downgrade() -> None:
    op.drop_constraint("uq_users_email", "users", type_="unique")
    op.drop_column("users", "email")
    for table in reversed(_TENANT_TABLES):
        op.drop_index(f"ix_{table}_organisation_id", table_name=table)
        op.drop_column(table, "organisation_id")
    op.drop_table("organisations")
