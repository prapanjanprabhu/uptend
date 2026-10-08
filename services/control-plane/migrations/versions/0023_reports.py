"""Daily roll-ups for reports (health checks, server metrics) and server cost.

Raw health results and metrics snapshots are pruned after days; the daily
tables keep the history that uptime, capacity and trend reports need.

Revision ID: 0023
Revises: 0022
Create Date: 2026-10-08 17:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0023"
down_revision: str | None = "0022"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "health_daily",
        sa.Column(
            "application_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("applications.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("day", sa.Date, primary_key=True),
        sa.Column("checks", sa.Integer, nullable=False),
        sa.Column("healthy", sa.Integer, nullable=False),
        sa.Column("response_ms_sum", sa.BigInteger, nullable=False, server_default="0"),
        sa.Column("response_ms_count", sa.Integer, nullable=False, server_default="0"),
    )
    op.create_table(
        "metrics_daily",
        sa.Column(
            "server_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("servers.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("day", sa.Date, primary_key=True),
        sa.Column("samples", sa.Integer, nullable=False),
        sa.Column("cpu_avg", sa.Numeric(5, 2), nullable=False),
        sa.Column("cpu_max", sa.Numeric(5, 2), nullable=False),
        sa.Column("memory_avg", sa.Numeric(5, 2), nullable=False),
        sa.Column("memory_max", sa.Numeric(5, 2), nullable=False),
        sa.Column("disk_avg", sa.Numeric(5, 2), nullable=False),
        sa.Column("disk_max", sa.Numeric(5, 2), nullable=False),
    )
    op.add_column("servers", sa.Column("monthly_cost", sa.Numeric(12, 2), nullable=True))
    op.add_column(
        "servers", sa.Column("cost_currency", sa.String(3), nullable=False, server_default="USD")
    )


def downgrade() -> None:
    op.drop_column("servers", "cost_currency")
    op.drop_column("servers", "monthly_cost")
    op.drop_table("metrics_daily")
    op.drop_table("health_daily")
