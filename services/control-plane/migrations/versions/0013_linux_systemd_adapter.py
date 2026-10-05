"""Adds the `linux-systemd` adapter: a native (no Docker) Linux adapter.

An application on a Linux server can now run as a systemd service straight
from a source folder/Git checkout with its own Python virtualenv — the Linux
counterpart of `windows-waitress-service` — instead of only as a Docker
container (`linux-docker`). This extends the existing `adapter_type`
PostgreSQL enum with the new member; no table changes are needed since an
application's adapter-specific settings live in its JSON config.

Revision ID: 0013
Revises: 0012
Create Date: 2026-09-30 12:00:00.000000

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None


def upgrade() -> None:
    # ALTER TYPE ... ADD VALUE cannot run inside a transaction block on older
    # PostgreSQL versions, so run it in an autocommit block. The SQLAlchemy
    # Enum stores the member NAME, hence LINUX_SYSTEMD (not "linux-systemd").
    with op.get_context().autocommit_block():
        op.execute("ALTER TYPE adapter_type ADD VALUE IF NOT EXISTS 'LINUX_SYSTEMD'")


def downgrade() -> None:
    # PostgreSQL cannot drop a single value from an enum type. Leaving the
    # extra value in place is harmless: nothing references it once the
    # application code that writes it is rolled back.
    pass
