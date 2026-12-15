from sqlalchemy import String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class LicenseKey(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """The licence key activated on this installation: at most one row.

    The key is stored as pasted (whitespace removed) and checked again every
    time it is read, so a row edited by hand gives nothing. Who activated it
    is in the audit log."""

    __tablename__ = "license_keys"

    key: Mapped[str] = mapped_column(Text, nullable=False)
    license_id: Mapped[str] = mapped_column(String(64), nullable=False)
