"""Import every model module so `Base.metadata` is fully populated before
Alembic autogenerate (or `Base.metadata.create_all`) runs.
"""

from app.db.models.agent import Agent, AgentCommand, AgentCommandEvent, AgentConnection, AgentEvent
from app.db.models.ai_assistant import AiAnalysis, AiSettings
from app.db.models.api_token import ApiToken
from app.db.models.application import Application, Configuration, Instance, Release, Source
from app.db.models.approval import ApprovalPolicy, ApprovalRequest
from app.db.models.audit import AuditLog
from app.db.models.deployment import Deployment, DeploymentLog, DeploymentStep
from app.db.models.domain import Domain, UpstreamGroup, UpstreamInstance
from app.db.models.health import HealthCheck, HealthCheckResult
from app.db.models.incident import Incident, IncidentEvent
from app.db.models.metrics import MetricsSnapshot
from app.db.models.notification import Notification
from app.db.models.notification_channel import (
    NotificationChannel,
    NotificationDelivery,
    NotificationRule,
)
from app.db.models.rollups import HealthDaily, MetricsDaily
from app.db.models.scheduled_job import JobRun, ScheduledJob
from app.db.models.secret import SecretRecord
from app.db.models.server import EnrollmentToken, Server
from app.db.models.user import RefreshSession, Role, User, UserRole

__all__ = [
    "Agent",
    "AgentCommand",
    "AgentCommandEvent",
    "AgentConnection",
    "AgentEvent",
    "AiAnalysis",
    "AiSettings",
    "ApiToken",
    "Application",
    "ApprovalPolicy",
    "ApprovalRequest",
    "Configuration",
    "Instance",
    "Release",
    "Source",
    "AuditLog",
    "Deployment",
    "DeploymentLog",
    "DeploymentStep",
    "Domain",
    "UpstreamGroup",
    "UpstreamInstance",
    "HealthCheck",
    "HealthCheckResult",
    "HealthDaily",
    "JobRun",
    "MetricsDaily",
    "ScheduledJob",
    "Incident",
    "IncidentEvent",
    "MetricsSnapshot",
    "Notification",
    "NotificationChannel",
    "NotificationDelivery",
    "NotificationRule",
    "SecretRecord",
    "EnrollmentToken",
    "Server",
    "RefreshSession",
    "Role",
    "User",
    "UserRole",
]

# Registers the audit hash-chain hook (must come after the models above).
from app.db import audit_chain  # noqa: E402, F401
