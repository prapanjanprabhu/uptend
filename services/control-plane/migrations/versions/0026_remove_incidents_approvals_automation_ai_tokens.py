"""Remove incidents, approvals, automation (notification channels and scheduled
jobs), the AI assistant and API tokens.

Revision ID: 0026
Revises: 0025
Create Date: 2026-10-14 12:00:00.000000

Drops the tables those features created, plus the health-check `rollback_mode`
column that only existed to file a rollback approval request. Two-step sign-in
columns on `users` are untouched. The data is deleted, so there is no downgrade.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None

# Children first, so no foreign key points at a table that is already gone.
_DROPPED_TABLES = (
    "ai_analyses",
    "ai_settings",
    "approval_requests",
    "approval_policies",
    "incident_events",
    "incidents",
    "job_runs",
    "scheduled_jobs",
    "notification_deliveries",
    "notification_rules",
    "notification_channels",
    "api_tokens",
)


def upgrade() -> None:
    for table in _DROPPED_TABLES:
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
    op.execute("ALTER TABLE health_checks DROP COLUMN IF EXISTS rollback_mode")


def downgrade() -> None:
    raise NotImplementedError("the removed features' data cannot be restored")
