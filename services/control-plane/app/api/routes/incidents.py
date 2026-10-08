import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.db.models.incident import INCIDENT_STATUSES, SEVERITIES, Incident
from app.db.models.user import User
from app.db.session import get_db
from app.schemas.incidents import (
    IncidentCommentRequest,
    IncidentDetailOut,
    IncidentEventOut,
    IncidentListOut,
    IncidentOut,
    IncidentResolveRequest,
)
from app.services import audit_service, incident_service
from app.services.incident_service import IncidentError

router = APIRouter(prefix="/incidents", tags=["incidents"])


def _get_or_404(db: Session, incident_id: uuid.UUID) -> Incident:
    incident = db.get(Incident, incident_id)
    if incident is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="incident not found")
    return incident


def _detail(db: Session, incident_id: uuid.UUID) -> IncidentDetailOut:
    found = incident_service.get_with_events(db, incident_id)
    if found is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="incident not found")
    summary, events = found
    actor_ids = {e.actor_id for e in events if e.actor_id}
    names = (
        dict(db.execute(select(User.id, User.username).where(User.id.in_(actor_ids))).all())
        if actor_ids
        else {}
    )
    return IncidentDetailOut(
        **vars(summary),
        events=[
            IncidentEventOut(
                id=e.id,
                occurred_at=e.occurred_at,
                event_type=e.event_type,
                message=e.message,
                detail=e.detail,
                actor_username=names.get(e.actor_id) if e.actor_id else None,
            )
            for e in events
        ],
    )


@router.get("", response_model=IncidentListOut)
def list_incidents(
    status_filter: str | None = Query(default=None, alias="status"),
    application_id: uuid.UUID | None = None,
    severity: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> IncidentListOut:
    if status_filter and status_filter != "active" and status_filter not in INCIDENT_STATUSES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="unknown status")
    if severity and severity not in SEVERITIES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="unknown severity")
    items, total = incident_service.list_incidents(
        db,
        status=status_filter,
        application_id=application_id,
        severity=severity,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        offset=offset,
    )
    return IncidentListOut(items=[IncidentOut(**vars(i)) for i in items], total=total)


@router.get("/{incident_id}", response_model=IncidentDetailOut)
def get_incident(
    incident_id: uuid.UUID,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> IncidentDetailOut:
    return _detail(db, incident_id)


@router.post(
    "/{incident_id}/acknowledge",
    response_model=IncidentDetailOut,
    dependencies=[Depends(verify_csrf)],
)
def acknowledge_incident(
    incident_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("incidents")),
) -> IncidentDetailOut:
    incident = _get_or_404(db, incident_id)
    try:
        incident_service.acknowledge(db, incident, current_user.id)
    except IncidentError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="incident.acknowledged",
        target_type="incident",
        target_id=str(incident.id),
    )
    return _detail(db, incident_id)


@router.post(
    "/{incident_id}/comments",
    response_model=IncidentDetailOut,
    dependencies=[Depends(verify_csrf)],
)
def comment_on_incident(
    incident_id: uuid.UUID,
    payload: IncidentCommentRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("incidents")),
) -> IncidentDetailOut:
    incident = _get_or_404(db, incident_id)
    incident_service.comment(db, incident, current_user.id, payload.text)
    return _detail(db, incident_id)


@router.post(
    "/{incident_id}/resolve",
    response_model=IncidentDetailOut,
    dependencies=[Depends(verify_csrf)],
)
def resolve_incident(
    incident_id: uuid.UUID,
    payload: IncidentResolveRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("incidents")),
) -> IncidentDetailOut:
    incident = _get_or_404(db, incident_id)
    if incident.status == "resolved":
        raise HTTPException(status.HTTP_409_CONFLICT, detail="the incident is already resolved")
    incident_service.resolve(
        db, incident, "manual", message=payload.note.strip(), actor_id=current_user.id
    )
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="incident.resolved",
        target_type="incident",
        target_id=str(incident.id),
        detail={"resolution": "manual"},
    )
    return _detail(db, incident_id)
