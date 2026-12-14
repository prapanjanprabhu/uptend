"""Adds the `check_health` agent command type.

The Agent can now run an application's health check on its own server and
report the result, so the Control Plane no longer has to reach an
application's port over the network. This extends the existing
`agent_command_type` PostgreSQL enum; no table changes.

Revision ID: 0029
Revises: 0028
Create Date: 2026-12-14 12:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    # The SQLAlchemy Enum stores the member NAME, hence CHECK_HEALTH.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE agent_command_type ADD VALUE IF NOT EXISTS 'CHECK_HEALTH'")


def downgrade() -> None:
    # PostgreSQL cannot drop a single enum value; leaving it is harmless.
    pass
