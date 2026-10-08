"""Recovery playbook settings on the health check: whether failed instances are
replaced, and whether giving up proposes a rollback.

Revision ID: 0020
Revises: 0019
Create Date: 2026-10-08 14:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "health_checks",
        sa.Column("replace_enabled", sa.Boolean, nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "health_checks",
        sa.Column("rollback_mode", sa.String(10), nullable=False, server_default="off"),
    )


def downgrade() -> None:
    op.drop_column("health_checks", "rollback_mode")
    op.drop_column("health_checks", "replace_enabled")
