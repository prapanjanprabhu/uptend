"""Seed the Member role: the worker role inside a customer organisation.

Revision ID: 0028
Revises: 0027
Create Date: 2026-11-01 12:00:00.000000

"""

import uuid
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0028"
down_revision: str | None = "0027"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "INSERT INTO roles (id, name, created_at, updated_at) "
            "VALUES (:id, 'Member', now(), now()) ON CONFLICT (name) DO NOTHING"
        ),
        {"id": str(uuid.uuid4())},
    )


def downgrade() -> None:
    op.get_bind().execute(sa.text("DELETE FROM roles WHERE name = 'Member'"))
