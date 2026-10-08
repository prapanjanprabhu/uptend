import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, get_session_user, require_permission, verify_csrf
from app.db.session import get_db
from app.schemas.approvals import (
    ApprovalDecisionRequest,
    ApprovalListOut,
    ApprovalOut,
    ApprovalPolicyOut,
    ApprovalPolicyRequest,
    PendingCountOut,
)
from app.services import approval_service, audit_service
from app.services.approval_service import ApprovalError, ApprovalView

router = APIRouter(prefix="/approvals", tags=["approvals"])

_STATUSES = {"pending", "approved", "rejected", "expired", "cancelled", "failed"}

_MESSAGES = {
    "not_pending": "this request has already been decided",
    "expired": "this request expired before it was decided",
    "self_approval": "you cannot approve your own request — ask another administrator",
    "not_requester": "only the person who made the request can cancel it",
    "not_found": "approval request not found",
}


def _out(view: ApprovalView) -> ApprovalOut:
    r = view.request
    return ApprovalOut(
        id=r.id,
        action=r.action,
        application_id=r.application_id,
        application_name=view.application_name,
        summary=view.summary,
        payload=r.payload or {},
        origin=r.origin,
        reason=r.reason,
        status=r.status,
        requested_by_username=view.requested_by_username,
        requested_at=r.requested_at,
        expires_at=r.expires_at,
        decided_by_username=view.decided_by_username,
        decided_at=r.decided_at,
        decision_note=r.decision_note,
        result=r.result,
        incident_id=r.incident_id,
    )


def _error(exc: ApprovalError) -> HTTPException:
    code = str(exc)
    if code == "not_found":
        return HTTPException(status.HTTP_404_NOT_FOUND, detail=_MESSAGES[code])
    if code == "self_approval":
        return HTTPException(status.HTTP_403_FORBIDDEN, detail=_MESSAGES[code])
    return HTTPException(status.HTTP_409_CONFLICT, detail=_MESSAGES.get(code, code))


def _view_or_404(db: Session, request_id: uuid.UUID) -> ApprovalOut:
    view = approval_service.get_view(db, request_id)
    if view is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail=_MESSAGES["not_found"])
    return _out(view)


@router.get("", response_model=ApprovalListOut)
def list_approvals(
    status_filter: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> ApprovalListOut:
    if status_filter and status_filter not in _STATUSES:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="unknown status")
    views, total = approval_service.list_requests(
        db, status=status_filter, limit=limit, offset=offset
    )
    return ApprovalListOut(items=[_out(v) for v in views], total=total)


@router.get("/pending-count", response_model=PendingCountOut)
def pending_count(
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> PendingCountOut:
    return PendingCountOut(count=approval_service.pending_count(db))


@router.get("/policies", response_model=list[ApprovalPolicyOut])
def list_policies(
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> list[ApprovalPolicyOut]:
    return [
        ApprovalPolicyOut(
            id=p.id,
            action=p.action,
            application_id=p.application_id,
            required=p.required,
            allow_self_approval=p.allow_self_approval,
            expires_minutes=p.expires_minutes,
        )
        for p in approval_service.list_policies(db)
    ]


@router.put("/policies", response_model=ApprovalPolicyOut, dependencies=[Depends(verify_csrf)])
def set_policy(
    payload: ApprovalPolicyRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_approvals")),
) -> ApprovalPolicyOut:
    try:
        policy = approval_service.set_policy(
            db,
            action=payload.action,
            application_id=payload.application_id,
            required=payload.required,
            allow_self_approval=payload.allow_self_approval,
            expires_minutes=payload.expires_minutes,
        )
    except ApprovalError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="approval.policy_set",
        target_type="approval_policy",
        target_id=str(policy.id),
        detail={
            "action": policy.action,
            "application_id": str(policy.application_id) if policy.application_id else None,
            "required": policy.required,
            "allow_self_approval": policy.allow_self_approval,
        },
    )
    return ApprovalPolicyOut(
        id=policy.id,
        action=policy.action,
        application_id=policy.application_id,
        required=policy.required,
        allow_self_approval=policy.allow_self_approval,
        expires_minutes=policy.expires_minutes,
    )


@router.delete(
    "/policies/{policy_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    dependencies=[Depends(verify_csrf)],
)
def delete_policy(
    policy_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_approvals")),
) -> Response:
    if not approval_service.delete_policy(db, policy_id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="policy not found")
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="approval.policy_deleted",
        target_type="approval_policy",
        target_id=str(policy_id),
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{request_id}", response_model=ApprovalOut)
def get_approval(
    request_id: uuid.UUID,
    db: Session = Depends(get_db),
    _current_user: CurrentUser = Depends(require_permission("view")),
) -> ApprovalOut:
    return _view_or_404(db, request_id)


@router.post(
    "/{request_id}/approve", response_model=ApprovalOut, dependencies=[Depends(verify_csrf)]
)
async def approve_request(
    request_id: uuid.UUID,
    payload: ApprovalDecisionRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("approve")),
) -> ApprovalOut:
    """Approve and run the action. If it cannot be started (for example another
    deploy holds the lock) the request is marked failed with the reason."""
    try:
        await approval_service.approve(
            db,
            request_id,
            current_user.id,
            note=payload.note,
            spawn=background_tasks.add_task,
        )
    except ApprovalError as exc:
        raise _error(exc) from exc
    return _view_or_404(db, request_id)


@router.post(
    "/{request_id}/reject", response_model=ApprovalOut, dependencies=[Depends(verify_csrf)]
)
def reject_request(
    request_id: uuid.UUID,
    payload: ApprovalDecisionRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("approve")),
) -> ApprovalOut:
    try:
        approval_service.reject(db, request_id, current_user.id, note=payload.note)
    except ApprovalError as exc:
        raise _error(exc) from exc
    return _view_or_404(db, request_id)


@router.post(
    "/{request_id}/cancel", response_model=ApprovalOut, dependencies=[Depends(verify_csrf)]
)
def cancel_request(
    request_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(get_session_user),
) -> ApprovalOut:
    try:
        approval_service.cancel(db, request_id, current_user.id)
    except ApprovalError as exc:
        raise _error(exc) from exc
    return _view_or_404(db, request_id)
