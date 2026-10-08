"""Approvals — see docs/approvals.md.

An action covered by a policy is not run when someone asks for it: it becomes a
pending request that a second person approves (or rejects). The same mechanism
carries *proposals* from automation — a recovery playbook that wants to roll a
release back, or a suggestion from the AI assistant — which always wait for a
person, whatever the policy says.

Functions flush but never commit, except `approve`, which commits the decision
before starting the action so a crash cannot leave an approved request that looks
undecided.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.db.models.application import Application, Release
from app.db.models.approval import (
    APPROVAL_APPROVED,
    APPROVAL_CANCELLED,
    APPROVAL_EXPIRED,
    APPROVAL_FAILED,
    APPROVAL_PENDING,
    APPROVAL_REJECTED,
    ApprovalPolicy,
    ApprovalRequest,
)
from app.db.models.incident import Incident
from app.db.models.user import User
from app.services import audit_service, event_bus, incident_service, operations

DEFAULT_EXPIRES_MINUTES = 120
ORIGINS = ("user", "self_healing", "ai", "schedule")


class ApprovalError(Exception):
    """Stable code in the message: not_pending | expired | self_approval | not_requester."""


def _now() -> datetime:
    return datetime.now(UTC)


# --- policies -----------------------------------------------------------------------


def policy_for(
    session: Session, action: str, application_id: uuid.UUID | None
) -> ApprovalPolicy | None:
    """The application's own policy if it has one, else the default for all."""
    policies = session.scalars(
        select(ApprovalPolicy).where(
            ApprovalPolicy.action == action,
            (ApprovalPolicy.application_id == application_id)
            | (ApprovalPolicy.application_id.is_(None)),
        )
    ).all()
    specific = [p for p in policies if p.application_id is not None]
    return specific[0] if specific else (policies[0] if policies else None)


def list_policies(session: Session) -> list[ApprovalPolicy]:
    return list(session.scalars(select(ApprovalPolicy).order_by(ApprovalPolicy.action)).all())


def set_policy(
    session: Session,
    *,
    action: str,
    application_id: uuid.UUID | None,
    required: bool,
    allow_self_approval: bool,
    expires_minutes: int,
) -> ApprovalPolicy:
    if action not in operations.ACTIONS:
        raise ApprovalError(f"unknown_action:{action}")
    existing = session.scalars(
        select(ApprovalPolicy).where(
            ApprovalPolicy.action == action,
            ApprovalPolicy.application_id.is_(None)
            if application_id is None
            else ApprovalPolicy.application_id == application_id,
        )
    ).first()
    policy = existing or ApprovalPolicy(action=action, application_id=application_id)
    policy.required = required
    policy.allow_self_approval = allow_self_approval
    policy.expires_minutes = expires_minutes
    session.add(policy)
    session.flush()
    return policy


def delete_policy(session: Session, policy_id: uuid.UUID) -> bool:
    policy = session.get(ApprovalPolicy, policy_id)
    if policy is None:
        return False
    session.delete(policy)
    session.flush()
    return True


# --- creating requests ---------------------------------------------------------------


def create_request(
    session: Session,
    *,
    action: str,
    application: Application,
    payload: dict | None,
    origin: str,
    reason: str | None,
    requested_by: uuid.UUID | None,
    expires_minutes: int = DEFAULT_EXPIRES_MINUTES,
    incident_id: uuid.UUID | None = None,
) -> ApprovalRequest:
    if action not in operations.ACTIONS:
        raise ApprovalError(f"unknown_action:{action}")
    if origin not in ORIGINS:
        raise ApprovalError(f"unknown_origin:{origin}")
    now = _now()
    request = ApprovalRequest(
        action=action,
        application_id=application.id,
        payload=payload or {},
        origin=origin,
        reason=reason,
        status=APPROVAL_PENDING,
        requested_by=requested_by,
        requested_at=now,
        expires_at=now + timedelta(minutes=expires_minutes),
        incident_id=incident_id,
    )
    session.add(request)
    session.flush()
    audit_service.record(
        session,
        actor_id=requested_by,
        action="approval.requested",
        target_type="approval",
        target_id=str(request.id),
        detail={"action": action, "application_id": str(application.id), "origin": origin},
    )
    if incident_id is not None:
        incident = session.get(Incident, incident_id)
        if incident is not None:
            incident_service.add_event(
                session,
                incident,
                "approval_requested",
                f"Waiting for approval: {describe(session, request)}",
                detail={"approval_id": str(request.id), "action": action},
            )
    event_bus.emit(session, "approval.requested", request_payload(session, request))
    return request


def gate(
    session: Session,
    *,
    action: str,
    application: Application,
    requested_by: uuid.UUID,
    payload: dict | None = None,
) -> ApprovalRequest | None:
    """If a policy requires approval for this action, create the request and
    return it; the caller must then NOT run the action. None means go ahead."""
    policy = policy_for(session, action, application.id)
    if policy is None or not policy.required:
        return None
    return create_request(
        session,
        action=action,
        application=application,
        payload=payload,
        origin="user",
        reason=None,
        requested_by=requested_by,
        expires_minutes=policy.expires_minutes,
    )


def propose(
    session: Session,
    *,
    action: str,
    application: Application,
    payload: dict | None,
    origin: str,
    reason: str,
    incident_id: uuid.UUID | None = None,
    requested_by: uuid.UUID | None = None,
) -> ApprovalRequest:
    """A suggestion from automation. Always waits for a person, whatever the
    policy says, because nobody asked for it."""
    policy = policy_for(session, action, application.id)
    return create_request(
        session,
        action=action,
        application=application,
        payload=payload,
        origin=origin,
        reason=reason,
        requested_by=requested_by,
        expires_minutes=policy.expires_minutes if policy else DEFAULT_EXPIRES_MINUTES,
        incident_id=incident_id,
    )


# --- deciding ------------------------------------------------------------------------


def expire_stale(session: Session) -> int:
    stale = session.scalars(
        select(ApprovalRequest).where(
            ApprovalRequest.status == APPROVAL_PENDING, ApprovalRequest.expires_at <= _now()
        )
    ).all()
    for request in stale:
        request.status = APPROVAL_EXPIRED
        request.decided_at = _now()
        request.decision_note = "Expired without a decision"
        audit_service.record(
            session,
            actor_id=None,
            action="approval.expired",
            target_type="approval",
            target_id=str(request.id),
        )
        event_bus.emit(session, "approval.expired", request_payload(session, request))
    if stale:
        session.flush()
    return len(stale)


def _lock(session: Session, request_id: uuid.UUID) -> ApprovalRequest | None:
    return session.scalars(
        select(ApprovalRequest).where(ApprovalRequest.id == request_id).with_for_update()
    ).first()


def _check_decidable(session: Session, request: ApprovalRequest, decider_id: uuid.UUID) -> None:
    if request.status != APPROVAL_PENDING:
        raise ApprovalError("not_pending")
    if request.expires_at <= _now():
        expire_stale(session)
        raise ApprovalError("expired")
    if request.requested_by is not None and request.requested_by == decider_id:
        policy = policy_for(session, request.action, request.application_id)
        if policy is None or not policy.allow_self_approval:
            raise ApprovalError("self_approval")


async def approve(
    session: Session,
    request_id: uuid.UUID,
    approver_id: uuid.UUID,
    *,
    note: str | None,
    spawn: operations.Spawn,
) -> ApprovalRequest:
    request = _lock(session, request_id)
    if request is None:
        raise ApprovalError("not_found")
    _check_decidable(session, request, approver_id)

    request.decided_by = approver_id
    request.decided_at = _now()
    request.decision_note = note
    request.status = APPROVAL_APPROVED
    audit_service.record(
        session,
        actor_id=approver_id,
        action="approval.approved",
        target_type="approval",
        target_id=str(request.id),
        detail={"action": request.action, "application_id": str(request.application_id)},
    )
    session.commit()  # the decision is on record before anything runs

    application = session.get(Application, request.application_id)
    try:
        request.result = await operations.execute(
            session,
            request.action,
            application,
            request.payload or {},
            actor_id=request.requested_by or approver_id,
            spawn=spawn,
        )
    except operations.OperationError as exc:
        request.status = APPROVAL_FAILED
        request.result = {"error": exc.detail}
    _log_incident(session, request, f"Approved: {describe(session, request)}")
    session.flush()
    event_bus.emit(session, "approval.decided", request_payload(session, request))
    return request


def reject(
    session: Session, request_id: uuid.UUID, decider_id: uuid.UUID, *, note: str | None
) -> ApprovalRequest:
    request = _lock(session, request_id)
    if request is None:
        raise ApprovalError("not_found")
    # Rejecting your own request is just withdrawing it; no policy check.
    if request.status != APPROVAL_PENDING:
        raise ApprovalError("not_pending")
    request.status = APPROVAL_REJECTED
    request.decided_by = decider_id
    request.decided_at = _now()
    request.decision_note = note
    audit_service.record(
        session,
        actor_id=decider_id,
        action="approval.rejected",
        target_type="approval",
        target_id=str(request.id),
    )
    _log_incident(session, request, f"Rejected: {describe(session, request)}")
    session.flush()
    event_bus.emit(session, "approval.decided", request_payload(session, request))
    return request


def cancel(session: Session, request_id: uuid.UUID, user_id: uuid.UUID) -> ApprovalRequest:
    request = _lock(session, request_id)
    if request is None:
        raise ApprovalError("not_found")
    if request.status != APPROVAL_PENDING:
        raise ApprovalError("not_pending")
    if request.requested_by != user_id:
        raise ApprovalError("not_requester")
    request.status = APPROVAL_CANCELLED
    request.decided_by = user_id
    request.decided_at = _now()
    audit_service.record(
        session,
        actor_id=user_id,
        action="approval.cancelled",
        target_type="approval",
        target_id=str(request.id),
    )
    session.flush()
    return request


def _log_incident(session: Session, request: ApprovalRequest, message: str) -> None:
    if request.incident_id is None:
        return
    incident = session.get(Incident, request.incident_id)
    if incident is not None:
        incident_service.add_event(
            session,
            incident,
            f"approval_{request.status}",
            message,
            detail={"approval_id": str(request.id)},
            actor_id=request.decided_by,
        )


# --- reading -------------------------------------------------------------------------


def describe(session: Session, request: ApprovalRequest) -> str:
    application = session.get(Application, request.application_id)
    name = application.name if application else "application"
    payload = request.payload or {}
    if request.action == "deploy":
        return f"Deploy {name}"
    if request.action == "release":
        return f"Deploy a new release of {name} (blue-green switch)"
    if request.action == "rollback":
        release = (
            session.get(Release, uuid.UUID(payload["release_id"]))
            if payload.get("release_id")
            else None
        )
        return (
            f"Roll {name} back to release {release.ref if release else payload.get('release_id')}"
        )
    if request.action == "scale":
        return f"Scale {name} to {payload.get('desired_replicas')} replicas"
    if request.action == "rolling_restart":
        return f"Restart every instance of {name}, one at a time"
    if request.action == "restart":
        return f"Restart an instance of {name}"
    if request.action == "stop":
        return f"Stop an instance of {name}"
    return f"{request.action} {name}"


def request_payload(session: Session, request: ApprovalRequest) -> dict:
    application = session.get(Application, request.application_id)
    return {
        "approval_id": str(request.id),
        "application_id": str(request.application_id),
        "application": application.name if application else "",
        "action": request.action,
        "origin": request.origin,
        "status": request.status,
        "summary": describe(session, request),
    }


@dataclass
class ApprovalView:
    request: ApprovalRequest
    application_name: str | None
    requested_by_username: str | None
    decided_by_username: str | None
    summary: str


def _view(session: Session, request: ApprovalRequest) -> ApprovalView:
    application = session.get(Application, request.application_id)
    requester = session.get(User, request.requested_by) if request.requested_by else None
    decider = session.get(User, request.decided_by) if request.decided_by else None
    return ApprovalView(
        request=request,
        application_name=application.name if application else None,
        requested_by_username=requester.username if requester else None,
        decided_by_username=decider.username if decider else None,
        summary=describe(session, request),
    )


def list_requests(
    session: Session, *, status: str | None, limit: int, offset: int
) -> tuple[list[ApprovalView], int]:
    expire_stale(session)
    conditions = []
    if status:
        conditions.append(ApprovalRequest.status == status)
    total = (
        session.scalar(select(func.count()).select_from(ApprovalRequest).where(*conditions)) or 0
    )
    rows = session.scalars(
        select(ApprovalRequest)
        .where(*conditions)
        .order_by(ApprovalRequest.requested_at.desc())
        .limit(limit)
        .offset(offset)
    ).all()
    return [_view(session, r) for r in rows], int(total)


def get_view(session: Session, request_id: uuid.UUID) -> ApprovalView | None:
    expire_stale(session)
    request = session.get(ApprovalRequest, request_id)
    return _view(session, request) if request else None


def pending_count(session: Session) -> int:
    expire_stale(session)
    return int(
        session.scalar(
            select(func.count())
            .select_from(ApprovalRequest)
            .where(ApprovalRequest.status == APPROVAL_PENDING)
        )
        or 0
    )
