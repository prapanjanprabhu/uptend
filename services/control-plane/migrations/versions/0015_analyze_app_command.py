"""Adds the `analyze_app` agent command type.

The Agent can now inspect an application's source folder on its server
(manage.py, settings/WSGI modules, requirements, Python interpreters and the
environment variables the settings read) so the dashboard can fill in the
application form and offer the secrets it needs. This extends the existing
`agent_command_type` PostgreSQL enum; no table changes.

Revision ID: 0015
Revises: 0014
Create Date: 2026-10-06 15:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    # The SQLAlchemy Enum stores the member NAME, hence ANALYZE_APP.
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE agent_command_type ADD VALUE IF NOT EXISTS 'ANALYZE_APP'")


def downgrade() -> None:
    # PostgreSQL cannot drop a single enum value; leaving it is harmless.
    pass
