"""Git sources: an encrypted access token per source, and the commit a
release was built from.

`sources.encrypted_token` holds the access token for a private repository,
Fernet-encrypted like secret_records.encrypted_value and kept out of the
application's config (which the API returns). `releases.source_commit` is
the commit the first server checked out, so every other server builds the
same code and a rebuilt release never picks up newer commits.

Revision ID: 0030
Revises: 0029
Create Date: 2026-12-14 18:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0030"
down_revision: str | None = "0029"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("sources", sa.Column("encrypted_token", sa.Text(), nullable=True))
    op.add_column("releases", sa.Column("source_commit", sa.String(length=64), nullable=True))


def downgrade() -> None:
    op.drop_column("releases", "source_commit")
    op.drop_column("sources", "encrypted_token")
