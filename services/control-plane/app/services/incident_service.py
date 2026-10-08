"""Incident records — see docs/incidents.md.

An incident groups everything that happens between "an instance stopped
answering" and "the service is verified healthy again". The self-healing loop
opens one, appends an event for each action it takes, and closes it with how
it ended. People can acknowledge, comment on and manually resolve it, and the
timeline plus the opened/resolved times feed the reports.

Functions flush but never commit: the caller owns the transaction.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models.application import Application, Instance
from app.db.models.incident import (
    INCIDENT_ACKNOWLEDGED,
    INCIDENT_OPEN,
    INCIDENT_RESOLVED,
    SEVERITIES,
    Incident,
    IncidentEvent,
)
from app.services import event_bus

RESOLUTIONS = ("auto_recovered", "replaced", "redeployed", "manual", "gave_up")
_SEVERITY_RANK = {name: rank for rank, name in enumerate(SEVERITIES)}


class IncidentError(Exception):
    """The requested change is not valid for the incident's current state."""


def _now() -> datetime:
    return datetime.now(UTC)


def _fingerprint(kind: str, application: Application, instance: Instance | None) -> str:
    return f"{kind}:{instance.id if instance is not None else 'app:' + str(application.id)}"


def add_event(
    session: Session,
    incident: Incident,
    event_type: str,
    message: str,
    *,
    detail: dict | None = None,
    actor_id: uuid.UUID | None = None,
) -> IncidentEvent:
    event = IncidentEvent(
        incident_id=incident.id,
        occurred_at=_now(),
        event_type=event_type,
        message=message,
        detail=detail,
        actor_id=actor_id,
    )
    session.add(event)
    session.flush()
    return event


def open_incident(
    session: Session,
    application: Application,
    *,
    kind: str,
    title: str,
    severity: str = "warning",
    summary: str | None = None,
    instance: Instance | None = None,
) -> tuple[Incident, bool]:
    """Returns (incident, created). An unresolved incident with the same
    fingerprint is reused, so a flapping instance keeps one timeline.
    """
    if severity not in SEVERITIES:
        raise IncidentError(f"unknown severity {severity!r}")
    fingerprint = _fingerprint(kind, application, instance)
    existing = session.scalars(
        select(Incident).where(
            Incident.fingerprint == fingerprint, Incident.status != INCIDENT_RESOLVED
        )
    ).first()
    if existing is not None:
        return existing, False

    incident = Incident(
        application_id=application.id,
        instance_id=instance.id if instance is not None else None,
        server_id=instance.server_id if instance is not None else None,
        fingerprint=fingerprint,
        kind=kind,
        severity=severity,
        status=INCIDENT_OPEN,
        title=title,
        summary=summary,
        opened_at=_now(),
    )
    session.add(incident)
    session.flush()
    add_event(session, incident, "opened", title, detail={"kind": kind, "severity": severity})
    event_bus.emit(session, "incident.opened", incident_payload(session, incident))
    return incident, True


def open_incident_for_instance(
    session: Session, application: Application, instance: Instance, *, reason: str
) -> Incident:
    incident, _ = open_incident(
        session,
        application,
        kind="instance_unhealthy",
        title=f"{application.name}: instance on port {instance.port} is unhealthy",
        severity="warning",
        summary=reason,
        instance=instance,
    )
    return incident


def find_open_for_instance(session: Session, instance: Instance) -> Incident | None:
    return session.scalars(
        select(Incident).where(
            Incident.instance_id == instance.id, Incident.status != INCIDENT_RESOLVED
        )
    ).first()


def escalate(session: Session, incident: Incident, severity: str, message: str) -> None:
    """Raise (never lower) the severity, e.g. when self-healing gives up."""
    if _SEVERITY_RANK.get(severity, -1) > _SEVERITY_RANK.get(incident.severity, -1):
        incident.severity = severity
        session.flush()
    add_event(session, incident, "escalated", message, detail={"severity": severity})
    event_bus.emit(session, "incident.escalated", incident_payload(session, incident))


def acknowledge(session: Session, incident: Incident, actor_id: uuid.UUID) -> None:
    if incident.status == INCIDENT_RESOLVED:
        raise IncidentError("the incident is already resolved")
    if incident.status == INCIDENT_ACKNOWLEDGED:
        return
    incident.status = INCIDENT_ACKNOWLEDGED
    incident.acknowledged_at = _now()
    incident.acknowledged_by = actor_id
    session.flush()
    add_event(session, incident, "acknowledged", "Acknowledged", actor_id=actor_id)


def comment(session: Session, incident: Incident, actor_id: uuid.UUID, text: str) -> IncidentEvent:
    return add_event(session, incident, "comment", text.strip(), actor_id=actor_id)


def resolve(
    session: Session,
    incident: Incident,
    resolution: str,
    *,
    message: str,
    actor_id: uuid.UUID | None = None,
) -> None:
    if resolution not in RESOLUTIONS:
        raise IncidentError(f"unknown resolution {resolution!r}")
    if incident.status == INCIDENT_RESOLVED:
        return
    incident.status = INCIDENT_RESOLVED
    incident.resolved_at = _now()
    incident.resolved_by = actor_id
    incident.resolution = resolution
    incident.auto_recovered = actor_id is None and resolution in ("auto_recovered", "replaced")
    session.flush()
    add_event(
        session,
        incident,
        "resolved",
        message,
        detail={"resolution": resolution},
        actor_id=actor_id,
    )
    event_bus.emit(session, "incident.resolved", incident_payload(session, incident))


def resolve_open_for_application(
    session: Session, application_id: uuid.UUID, resolution: str, message: str
) -> int:
    """Close every unresolved incident of an application (e.g. after a
    successful redeploy replaced the broken release)."""
    open_incidents = session.scalars(
        select(Incident).where(
            Incident.application_id == application_id, Incident.status != INCIDENT_RESOLVED
        )
    ).all()
    for incident in open_incidents:
        resolve(session, incident, resolution, message=message)
    return len(open_incidents)


def incident_payload(session: Session, incident: Incident) -> dict:
    application = session.get(Application, incident.application_id)
    return {
        "incident_id": str(incident.id),
        "application_id": str(incident.application_id),
        "application": application.name if application is not None else "",
        "title": incident.title,
        "severity": incident.severity,
        "status": incident.status,
        "kind": incident.kind,
        "resolution": incident.resolution,
    }


# --- reads ---------------------------------------------------------------------


@dataclass
class IncidentSummary:
    id: uuid.UUID
    application_id: uuid.UUID
    application_name: str | None
    instance_id: uuid.UUID | None
    kind: str
    severity: str
    status: str
    title: str
    summary: str | None
    opened_at: datetime
    acknowledged_at: datetime | None
    resolved_at: datetime | None
    resolution: str | None
    auto_recovered: bool
    duration_seconds: int


def _duration(incident: Incident) -> int:
    end = incident.resolved_at or _now()
    return max(0, int((end - incident.opened_at).total_seconds()))


def _to_summary(incident: Incident, application_name: str | None) -> IncidentSummary:
    return IncidentSummary(
        id=incident.id,
        application_id=incident.application_id,
        application_name=application_name,
        instance_id=incident.instance_id,
        kind=incident.kind,
        severity=incident.severity,
        status=incident.status,
        title=incident.title,
        summary=incident.summary,
        opened_at=incident.opened_at,
        acknowledged_at=incident.acknowledged_at,
        resolved_at=incident.resolved_at,
        resolution=incident.resolution,
        auto_recovered=incident.auto_recovered,
        duration_seconds=_duration(incident),
    )


def list_incidents(
    session: Session,
    *,
    status: str | None = None,
    application_id: uuid.UUID | None = None,
    severity: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: int = 50,
    offset: int = 0,
) -> tuple[list[IncidentSummary], int]:
    conditions = []
    if status == "active":
        conditions.append(Incident.status != INCIDENT_RESOLVED)
    elif status:
        conditions.append(Incident.status == status)
    if application_id:
        conditions.append(Incident.application_id == application_id)
    if severity:
        conditions.append(Incident.severity == severity)
    if date_from:
        conditions.append(Incident.opened_at >= date_from)
    if date_to:
        conditions.append(Incident.opened_at <= date_to)

    total = session.scalar(select(func.count()).select_from(Incident).where(*conditions)) or 0
    rows = session.execute(
        select(Incident, Application.name)
        .join(Application, Application.id == Incident.application_id, isouter=True)
        .where(*conditions)
        .order_by(Incident.opened_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return [_to_summary(incident, name) for incident, name in rows], int(total)


def get_with_events(
    session: Session, incident_id: uuid.UUID
) -> tuple[IncidentSummary, list[IncidentEvent]] | None:
    incident = session.get(Incident, incident_id)
    if incident is None:
        return None
    application = session.get(Application, incident.application_id)
    events = session.scalars(
        select(IncidentEvent)
        .where(IncidentEvent.incident_id == incident.id)
        .order_by(IncidentEvent.occurred_at.asc(), IncidentEvent.id.asc())
    ).all()
    return _to_summary(incident, application.name if application else None), list(events)
