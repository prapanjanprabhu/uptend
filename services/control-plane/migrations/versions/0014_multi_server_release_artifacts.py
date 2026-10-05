"""Store each release's build output on every target server.

Revision ID: 0014
Revises: 0013
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("releases", sa.Column("server_artifacts", JSONB(), nullable=True))
    # Existing releases only have one build output. Preserve it under their
    # application's original target so rollback and scaling keep working.
    op.execute(
        """
        UPDATE releases AS r
        SET server_artifacts = jsonb_build_object(
            a.server_id::text,
            jsonb_build_object(
                'release_dir', r.release_dir,
                'venv_python', r.venv_python,
                'image_ref', r.image_ref
            )
        )
        FROM applications AS a
        WHERE r.application_id = a.id AND a.server_id IS NOT NULL
          AND (r.release_dir IS NOT NULL OR r.image_ref IS NOT NULL)
        """
    )


def downgrade() -> None:
    op.drop_column("releases", "server_artifacts")
