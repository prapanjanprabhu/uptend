"""Import every model module so `Base.metadata` is fully populated before
Alembic autogenerate (or `Base.metadata.create_all`) runs.
"""

from app.db.models.agent import (  # noqa: F401
    Agent,
    AgentCommand,
    AgentCommandEvent,
    AgentConnection,
    AgentEvent,
)
from app.db.models.license import LicenseKey  # noqa: E402,F401
from app.db.models.organisation import Organisation  # noqa: E402,F401
