from sqlalchemy import String
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.db.models.mixins import TimestampMixin, UUIDPrimaryKeyMixin


class Organisation(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    """A customer. Users, servers and applications with an organisation_id belong
    to it and are invisible to every other organisation. Rows with no
    organisation belong to the platform operator, who sees everything."""

    __tablename__ = "organisations"

    name: Mapped[str] = mapped_column(String(150), nullable=False)
    # Lower-cased name, so "Acme" and "acme" cannot both register.
    name_key: Mapped[str] = mapped_column(String(150), unique=True, nullable=False)
