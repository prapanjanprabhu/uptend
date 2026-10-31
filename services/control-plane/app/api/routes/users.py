import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, require_permission, verify_csrf
from app.db.session import get_db
from app.schemas.users import CreateUserRequest, SetUserRolesRequest, UserSummaryOut
from app.services import audit_service, auth_service, mfa_service, user_service
from app.services.user_service import UserServiceError

router = APIRouter(prefix="/users", tags=["users"])


def _summary(user) -> UserSummaryOut:
    return UserSummaryOut(
        id=user.id,
        username=user.username,
        roles=auth_service.get_role_names(user),
        is_active=user.is_active,
        created_at=user.created_at,
        mfa_enabled=mfa_service.is_enabled(user),
        email=user.email,
        organisation_name=user.organisation.name if user.organisation else None,
    )


def _managed_user(db: Session, current_user: CurrentUser, user_id: uuid.UUID):
    """The user to act on, or 404. An organisation's administrators can only
    reach their own organisation's users; platform staff can reach anyone."""
    user = user_service.get_user(db, user_id)
    if user is None or (
        not current_user.is_platform and user.organisation_id != current_user.organisation_id
    ):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="user not found")
    return user


@router.get("", response_model=list[UserSummaryOut])
def list_users(
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_users")),
) -> list[UserSummaryOut]:
    return [_summary(u) for u in user_service.list_users(db, current_user.organisation_id)]


@router.get("/roles", response_model=list[str])
def list_role_names(
    current_user: CurrentUser = Depends(require_permission("manage_users")),
) -> list[str]:
    if not current_user.is_platform:
        return list(user_service.ORG_ASSIGNABLE_ROLES)
    return user_service.list_role_names()


@router.post("", response_model=UserSummaryOut, status_code=status.HTTP_201_CREATED)
def create_user(
    payload: CreateUserRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_users")),
    _csrf: None = Depends(verify_csrf),
) -> UserSummaryOut:
    try:
        user = user_service.create_user(
            db,
            username=payload.username,
            password=payload.password,
            role_names=payload.roles,
            email=payload.email,
            organisation_id=current_user.organisation_id,
        )
    except UserServiceError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    audit_service.record(
        db,
        actor_id=current_user.id,
        action="user.create",
        target_type="user",
        target_id=str(user.id),
        detail={"username": user.username, "roles": payload.roles},
    )
    return _summary(user)


@router.patch("/{user_id}/roles", response_model=UserSummaryOut)
def set_user_roles(
    user_id: uuid.UUID,
    payload: SetUserRolesRequest,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_users")),
    _csrf: None = Depends(verify_csrf),
) -> UserSummaryOut:
    user = _managed_user(db, current_user, user_id)
    if user_id == current_user.id and "Administrator" not in payload.roles:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="you cannot remove your own Administrator role"
        )

    try:
        user_service.set_user_roles(db, user, payload.roles)
    except UserServiceError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    audit_service.record(
        db,
        actor_id=current_user.id,
        action="user.roles_changed",
        target_type="user",
        target_id=str(user.id),
        detail={"roles": payload.roles},
    )
    return _summary(user)


@router.post("/{user_id}/deactivate", response_model=UserSummaryOut)
def deactivate_user(
    user_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_users")),
    _csrf: None = Depends(verify_csrf),
) -> UserSummaryOut:
    if user_id == current_user.id:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="you cannot deactivate your own account"
        )
    user = _managed_user(db, current_user, user_id)

    user_service.set_user_active(db, user, False)
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="user.deactivated",
        target_type="user",
        target_id=str(user.id),
    )
    return _summary(user)


@router.post("/{user_id}/activate", response_model=UserSummaryOut)
def activate_user(
    user_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_users")),
    _csrf: None = Depends(verify_csrf),
) -> UserSummaryOut:
    user = _managed_user(db, current_user, user_id)

    user_service.set_user_active(db, user, True)
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="user.activated",
        target_type="user",
        target_id=str(user.id),
    )
    return _summary(user)


@router.post("/{user_id}/mfa/reset", response_model=UserSummaryOut)
def reset_user_mfa(
    user_id: uuid.UUID,
    db: Session = Depends(get_db),
    current_user: CurrentUser = Depends(require_permission("manage_users")),
    _csrf: None = Depends(verify_csrf),
) -> UserSummaryOut:
    """For a user who lost their phone and recovery codes: removes their second
    factor so they can sign in with their password and enrol again."""
    user = _managed_user(db, current_user, user_id)
    mfa_service.disable(db, user)
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="user.mfa_reset",
        target_type="user",
        target_id=str(user.id),
    )
    return _summary(user)
