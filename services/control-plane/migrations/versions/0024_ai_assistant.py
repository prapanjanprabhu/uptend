"""AI operations assistant: its settings and the analyses it produced.

Revision ID: 0024
Revises: 0023
Create Date: 2026-10-08 18:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0024"
down_revision: str | None = "0023"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "ai_settings",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column("enabled", sa.Boolean, nullable=False, server_default=sa.false()),
        sa.Column("provider", sa.String(30), nullable=False, server_default="anthropic"),
        sa.Column("base_url", sa.String(500), nullable=True),
        sa.Column("model", sa.String(120), nullable=False, server_default=""),
        sa.Column("api_key_encrypted", sa.Text, nullable=True),
        sa.Column("include_logs", sa.Boolean, nullable=False, server_default=sa.true()),
        sa.Column("max_log_lines", sa.Integer, nullable=False, server_default="150"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "updated_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
    )
    op.create_table(
        "ai_analyses",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "incident_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("incidents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column(
            "created_by",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("provider", sa.String(30), nullable=False),
        sa.Column("model", sa.String(120), nullable=False),
        sa.Column("result", postgresql.JSONB, nullable=False),
        sa.Column("input_tokens", sa.Integer, nullable=True),
        sa.Column("output_tokens", sa.Integer, nullable=True),
        sa.Column("context_chars", sa.Integer, nullable=False, server_default="0"),
        sa.Column("included_logs", sa.Boolean, nullable=False, server_default=sa.false()),
    )
    op.create_index(
        "ix_ai_analyses_incident_id_created_at", "ai_analyses", ["incident_id", "created_at"]
    )


def downgrade() -> None:
    op.drop_table("ai_analyses")
    op.drop_table("ai_settings")
