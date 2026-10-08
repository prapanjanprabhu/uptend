"""Tamper-evident audit log: a sequence number and a hash chain.

Existing entries are chained in the order they happened, so verification works
from the first day. See docs/audit-integrity.md.

Revision ID: 0017
Revises: 0016
Create Date: 2026-10-08 11:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0017"
down_revision: str | None = "0016"
branch_labels: Sequence[str] | None = None
depends_on: Sequence[str] | None = None

_BATCH = 500


def upgrade() -> None:
    op.add_column("audit_logs", sa.Column("seq", sa.BigInteger, nullable=True))
    op.add_column("audit_logs", sa.Column("prev_hash", sa.String(64), nullable=True))
    op.add_column("audit_logs", sa.Column("entry_hash", sa.String(64), nullable=True))

    # Order the existing history by when it happened.
    op.execute(
        """
        UPDATE audit_logs a SET seq = r.rn
        FROM (SELECT id, row_number() OVER (ORDER BY occurred_at, id) AS rn FROM audit_logs) r
        WHERE a.id = r.id
        """
    )
    op.execute("CREATE SEQUENCE audit_logs_seq_seq OWNED BY audit_logs.seq")
    op.execute(
        "SELECT setval('audit_logs_seq_seq', COALESCE((SELECT max(seq) FROM audit_logs), 0) + 1, false)"
    )
    op.execute("ALTER TABLE audit_logs ALTER COLUMN seq SET DEFAULT nextval('audit_logs_seq_seq')")
    op.alter_column("audit_logs", "seq", nullable=False)
    op.create_index("uq_audit_logs_seq", "audit_logs", ["seq"], unique=True)

    _backfill_chain()


def _backfill_chain() -> None:
    from app.db.audit_chain import compute_entry_hash

    connection = op.get_bind()
    previous: str | None = None
    last_seq = 0
    while True:
        rows = connection.execute(
            sa.text(
                "SELECT id, seq, actor_id, action, target_type, target_id, detail, occurred_at "
                "FROM audit_logs WHERE seq > :last ORDER BY seq LIMIT :n"
            ),
            {"last": last_seq, "n": _BATCH},
        ).all()
        if not rows:
            break
        for row in rows:
            entry_hash = compute_entry_hash(
                previous,
                entry_id=row.id,
                actor_id=row.actor_id,
                action=row.action,
                target_type=row.target_type,
                target_id=row.target_id,
                detail=row.detail,
                occurred_at=row.occurred_at,
            )
            connection.execute(
                sa.text("UPDATE audit_logs SET prev_hash = :p, entry_hash = :h WHERE id = :id"),
                {"p": previous, "h": entry_hash, "id": row.id},
            )
            previous = entry_hash
            last_seq = row.seq


def downgrade() -> None:
    op.drop_index("uq_audit_logs_seq", table_name="audit_logs")
    op.execute("ALTER TABLE audit_logs ALTER COLUMN seq DROP DEFAULT")
    op.execute("DROP SEQUENCE IF EXISTS audit_logs_seq_seq")
    op.drop_column("audit_logs", "entry_hash")
    op.drop_column("audit_logs", "prev_hash")
    op.drop_column("audit_logs", "seq")
