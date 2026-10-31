import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.db import audit_chain
from app.db.session import get_db
from app.schemas.audit import (
    AuditCountOut,
    AuditDeleteOut,
    AuditDeleteRequest,
    AuditLogEntryOut,
    AuditVerifyOut,
)
from app.services import audit_service

router = APIRouter(prefix="/audit-log", tags=["audit"])


@router.get("", response_model=list[AuditLogEntryOut])
def list_audit_log(
    action: str | None = Query(default=None),
    target_type: str | None = Query(default=None),
    limit: int = Query(default=audit_service.DEFAULT_LIMIT, ge=1, le=audit_service.MAX_LIMIT),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    db: Session = Depends(get_db),
    # Administrator-only: the audit trail covers every user's activity,
    # not just the caller's own — not part of Operator's "view" grant.
    _current_user: CurrentUser = Depends(require_permission("view_audit")),
) -> list[AuditLogEntryOut]:
    entries = audit_service.list_entries(
        db,
        action=action,
        target_type=target_type,
        limit=limit,
        date_from=date_from,
        date_to=date_to,
        organisation_id=_current_user.organisation_id,
    )
    return [
        AuditLogEntryOut(
            id=e.id,
            actor_id=e.actor_id,
            actor_username=e.actor_username,
            action=e.action,
            target_type=e.target_type,
            target_id=e.target_id,
            detail=e.detail,
            occurred_at=e.occurred_at,
        )
        for e in entries
    ]


@router.get("/verify", response_model=AuditVerifyOut)
def verify_audit_log(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("view_audit")),
) -> AuditVerifyOut:
    """Recompute the whole hash chain and report the first entry that does not
    match, if any. Read-only."""
    if not current_user.is_platform:
        # The chain spans every organisation, so only the platform can check it.
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="insufficient permissions")
    report = audit_chain.verify_chain(db)
    return AuditVerifyOut(
        ok=report.ok, checked=report.checked, head_hash=report.head_hash, problem=report.problem
    )


def _selection_args(payload: AuditDeleteRequest) -> dict:
    return {
        "ids": payload.ids,
        "date_from": payload.date_from,
        "date_to": payload.date_to,
        "delete_all": payload.all,
        "confirm": payload.confirm,
    }


@router.post("/count", response_model=AuditCountOut)
def count_audit_entries(
    payload: AuditDeleteRequest,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("manage_audit")),
    _csrf: None = Depends(verify_csrf),
) -> AuditCountOut:
    """How many entries a delete with this selection would remove, so the
    dashboard can show the number before the administrator confirms."""
    try:
        return AuditCountOut(count=audit_service.count_matching(db, **_selection_args(payload)))
    except audit_service.AuditDeleteError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc


@router.post("/delete", response_model=AuditDeleteOut)
def delete_audit_entries(
    payload: AuditDeleteRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_audit")),
    _csrf: None = Depends(verify_csrf),
) -> AuditDeleteOut:
    """Bulk delete: specific entries, a date range, or everything. The
    deletion is itself recorded (one new entry: who, how many, which
    selection), so a cleared log still shows that and when it was cleared."""
    try:
        deleted = audit_service.delete_matching(db, **_selection_args(payload))
    except audit_service.AuditDeleteError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc

    mode = "all" if payload.all else "ids" if payload.ids else "date_range"
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="audit.deleted",
        target_type="audit_log",
        target_id="bulk",
        detail={
            "mode": mode,
            "deleted": deleted,
            "date_from": payload.date_from.isoformat() if payload.date_from else None,
            "date_to": payload.date_to.isoformat() if payload.date_to else None,
        },
    )
    return AuditDeleteOut(deleted=deleted)


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_audit_entry(
    entry_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_audit")),
    _csrf: None = Depends(verify_csrf),
) -> Response:
    if not audit_service.delete_one(db, entry_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="audit entry not found")
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="audit.deleted",
        target_type="audit_log",
        target_id=str(entry_id),
        detail={"mode": "single", "deleted": 1},
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
