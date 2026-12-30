import uuid

import jwt
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.api.deps import CurrentUser, get_current_user, verify_csrf
from app.core.config import settings
from app.core.cookies import ACCESS_COOKIE_NAME, CSRF_COOKIE_NAME, REFRESH_COOKIE_NAME
from app.core.security import (
    create_access_token,
    create_mfa_token,
    decode_mfa_token,
    generate_token,
    verify_password,
)
from app.db.models.user import User
from app.db.session import get_db
from app.repositories.user_repository import UserRepository
from app.schemas.auth import (
    ChangePasswordRequest,
    LoginOut,
    LoginRequest,
    MessageResponse,
    MfaCodeRequest,
    MfaPasswordCodeRequest,
    MfaRecoveryCodesOut,
    MfaSetupOut,
    MfaStatusOut,
    MfaVerifyRequest,
    RegisterRequest,
    UserOut,
)
from app.services import audit_service, auth_service, login_throttle, mfa_service, user_service
from app.services.auth_service import AuthError
from app.services.mfa_service import MfaError

router = APIRouter(prefix="/auth", tags=["auth"])


def _set_session_cookies(response: Response, access_token: str, refresh_token: str) -> None:
    response.set_cookie(
        ACCESS_COOKIE_NAME,
        access_token,
        max_age=settings.access_token_ttl_minutes * 60,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )
    response.set_cookie(
        REFRESH_COOKIE_NAME,
        refresh_token,
        max_age=settings.refresh_token_ttl_days * 24 * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="lax",
        # Scoped to /auth so it's only ever sent to the refresh/logout
        # endpoints that need it, not to every API call.
        path="/auth",
    )
    response.set_cookie(
        CSRF_COOKIE_NAME,
        generate_token(),
        max_age=settings.refresh_token_ttl_days * 24 * 3600,
        httponly=False,
        secure=settings.cookie_secure,
        samesite="lax",
        path="/",
    )


def _clear_session_cookies(response: Response) -> None:
    response.delete_cookie(ACCESS_COOKIE_NAME, path="/")
    response.delete_cookie(REFRESH_COOKIE_NAME, path="/auth")
    response.delete_cookie(CSRF_COOKIE_NAME, path="/")


def _complete_login(db: Session, response: Response, user: User, roles: list[str]) -> LoginOut:
    access_token = create_access_token(str(user.id), roles)
    refresh_token, _ = auth_service.create_refresh_session(db, user)
    _set_session_cookies(response, access_token, refresh_token)

    audit_service.record(
        db,
        actor_id=user.id,
        action="auth.login_succeeded",
        target_type="user",
        target_id=str(user.id),
    )
    return LoginOut(
        id=user.id,
        username=user.username,
        roles=roles,
        mfa_setup_required=mfa_service.setup_required(user, set(roles)),
    )


@router.post("/register", response_model=LoginOut, status_code=status.HTTP_201_CREATED)
def register(
    payload: RegisterRequest, response: Response, db: Session = Depends(get_db)
) -> LoginOut:
    """Public sign-up. Creates a new organisation, or a personal workspace for a
    solo developer, with the caller as its administrator and signs them
    straight in. Customers only ever see their own
    organisation's data; this can never create platform staff."""
    try:
        user = user_service.register_organisation(
            db,
            username=payload.username,
            email=payload.email,
            password=payload.password,
            organisation_name=payload.organisation_name,
            solo=payload.account_type == "solo",
        )
    except user_service.RegistrationError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=user.id,
        action="auth.registered",
        target_type="user",
        target_id=str(user.id),
        detail={
            "organisation": user.organisation.name if user.organisation else None,
            "account_type": payload.account_type,
        },
    )
    return _complete_login(db, response, user, auth_service.get_role_names(user))


@router.post("/login", response_model=LoginOut)
def login(payload: LoginRequest, response: Response, db: Session = Depends(get_db)) -> LoginOut:
    normalized_username = payload.username.strip().lower()
    try:
        login_throttle.check(db, normalized_username)
    except login_throttle.LoginLocked as exc:
        audit_service.record(
            db,
            actor_id=None,
            action="auth.login_blocked",
            target_type="user",
            target_id=normalized_username[:64],
            detail={"retry_after_seconds": exc.retry_after_seconds},
        )
        db.commit()
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            detail="too many failed sign-in attempts — try again in a few minutes",
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from exc
    try:
        user = auth_service.authenticate(db, payload.username, payload.password)
    except AuthError:
        locked = login_throttle.record_failure(db, normalized_username)
        audit_service.record(
            db,
            actor_id=None,
            action="auth.login_failed",
            target_type="user",
            target_id=normalized_username[:64],
            detail={"reason": "invalid_credentials", "locked": locked},
        )
        # The error below rolls the request's transaction back; the failed
        # attempt and its count must survive that.
        db.commit()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid username or password")

    login_throttle.record_success(db, normalized_username)
    roles = auth_service.get_role_names(user)

    if mfa_service.is_enabled(user):
        # The password is right, but no session exists until the second factor is too.
        audit_service.record(
            db,
            actor_id=user.id,
            action="auth.mfa_challenged",
            target_type="user",
            target_id=str(user.id),
        )
        return LoginOut(mfa_required=True, mfa_token=create_mfa_token(str(user.id)))

    return _complete_login(db, response, user, roles)


def _mfa_failure(db: Session, user: User, code: str) -> HTTPException:
    audit_service.record(
        db,
        actor_id=user.id,
        action="auth.mfa_failed",
        target_type="user",
        target_id=str(user.id),
        detail={"reason": code},
    )
    # The failed-attempt counter must be saved even though the request is
    # answered with an error.
    db.commit()
    if code == "locked":
        return HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            detail="too many wrong codes — try again in a few minutes",
        )
    return HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid verification code")


@router.post("/mfa/verify", response_model=LoginOut)
def mfa_verify(
    payload: MfaVerifyRequest, response: Response, db: Session = Depends(get_db)
) -> LoginOut:
    """Second step of sign-in: trade the password-step token plus a code for a session."""
    try:
        token_payload = decode_mfa_token(payload.mfa_token)
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, detail="sign-in expired — enter your password again"
        ) from exc
    user = mfa_service.get_user(db, uuid.UUID(token_payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid verification code")
    try:
        method = mfa_service.verify_login(db, user, payload.code)
    except MfaError as exc:
        raise _mfa_failure(db, user, str(exc)) from exc
    if method == "recovery":
        audit_service.record(
            db,
            actor_id=user.id,
            action="auth.mfa_recovery_code_used",
            target_type="user",
            target_id=str(user.id),
            detail={"remaining": mfa_service.recovery_codes_remaining(user)},
        )
    return _complete_login(db, response, user, auth_service.get_role_names(user))


@router.post("/refresh", response_model=UserOut, dependencies=[Depends(verify_csrf)])
def refresh(request: Request, response: Response, db: Session = Depends(get_db)) -> UserOut:
    raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="no refresh session")

    try:
        new_raw_token, _, user = auth_service.rotate_refresh_session(db, raw_token)
    except AuthError:
        _clear_session_cookies(response)
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, detail="invalid or expired refresh session"
        )

    roles = auth_service.get_role_names(user)
    access_token = create_access_token(str(user.id), roles)
    _set_session_cookies(response, access_token, new_raw_token)
    return UserOut(id=user.id, username=user.username, roles=roles)


@router.post("/logout", response_model=MessageResponse, dependencies=[Depends(verify_csrf)])
def logout(request: Request, response: Response, db: Session = Depends(get_db)) -> MessageResponse:
    raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    actor_id = auth_service.revoke_refresh_session(db, raw_token) if raw_token else None
    _clear_session_cookies(response)

    audit_service.record(
        db,
        actor_id=actor_id,
        action="auth.logout",
        target_type="user",
        target_id=str(actor_id) if actor_id else "unknown",
    )
    return MessageResponse(message="logged out")


@router.get("/me", response_model=UserOut)
def me(
    current_user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
) -> UserOut:
    user = UserRepository(db).get(current_user.id)
    return UserOut(
        id=current_user.id,
        username=current_user.username,
        roles=sorted(current_user.roles),
        mfa_enabled=bool(user and mfa_service.is_enabled(user)),
        mfa_setup_required=bool(user and mfa_service.setup_required(user, current_user.roles)),
        email=user.email if user else None,
        organisation_id=current_user.organisation_id,
        organisation_name=user.organisation.name if user and user.organisation else None,
        is_platform=current_user.is_platform,
    )


@router.post(
    "/change-password", response_model=MessageResponse, dependencies=[Depends(verify_csrf)]
)
def change_password(
    payload: ChangePasswordRequest,
    response: Response,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Self-service password change — any authenticated user, their own
    account only. Revokes every other refresh session (forces re-login
    elsewhere), so this response also clears this request's own session
    cookies; the caller must log in again with the new password.
    """
    user = UserRepository(db).get(current_user.id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid or expired session")

    try:
        auth_service.change_password(
            db, user, current_password=payload.current_password, new_password=payload.new_password
        )
    except AuthError:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="current password is incorrect")

    _clear_session_cookies(response)
    audit_service.record(
        db,
        actor_id=current_user.id,
        action="user.password_changed",
        target_type="user",
        target_id=str(current_user.id),
    )
    return MessageResponse(message="password changed — please log in again")


# --- second factor management ----------------------------------------------------


def _session_user_row(db: Session, current_user: CurrentUser) -> User:
    user = UserRepository(db).get(current_user.id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid or expired session")
    return user


@router.get("/mfa/status", response_model=MfaStatusOut)
def mfa_status(
    current_user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
) -> MfaStatusOut:
    user = _session_user_row(db, current_user)
    return MfaStatusOut(
        enabled=mfa_service.is_enabled(user),
        setup_required=mfa_service.setup_required(user, current_user.roles),
        recovery_codes_remaining=mfa_service.recovery_codes_remaining(user),
    )


@router.post("/mfa/setup", response_model=MfaSetupOut, dependencies=[Depends(verify_csrf)])
def mfa_setup(
    current_user: CurrentUser = Depends(get_current_user), db: Session = Depends(get_db)
) -> MfaSetupOut:
    """Start enrolment: returns the secret to scan or type into an authenticator app."""
    user = _session_user_row(db, current_user)
    try:
        info = mfa_service.begin_setup(db, user)
    except MfaError as exc:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="a second factor is already enabled"
        ) from exc
    return MfaSetupOut(secret=info.secret, otpauth_uri=info.otpauth_uri)


@router.post("/mfa/enable", response_model=MfaRecoveryCodesOut, dependencies=[Depends(verify_csrf)])
def mfa_enable(
    payload: MfaCodeRequest,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MfaRecoveryCodesOut:
    """Finish enrolment with the first code from the app. The recovery codes are shown once."""
    user = _session_user_row(db, current_user)
    try:
        codes = mfa_service.enable(db, user, payload.code)
    except MfaError as exc:
        if str(exc) == "invalid_code":
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="that code is not right — check the time on your phone and try again",
            ) from exc
        raise HTTPException(status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    audit_service.record(
        db,
        actor_id=user.id,
        action="auth.mfa_enabled",
        target_type="user",
        target_id=str(user.id),
    )
    return MfaRecoveryCodesOut(recovery_codes=codes)


def _check_password_and_code(db: Session, user: User, payload: MfaPasswordCodeRequest) -> None:
    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="password is incorrect")
    try:
        mfa_service.verify_login(db, user, payload.code)
    except MfaError as exc:
        raise _mfa_failure(db, user, str(exc)) from exc


@router.post("/mfa/disable", response_model=MessageResponse, dependencies=[Depends(verify_csrf)])
def mfa_disable(
    payload: MfaPasswordCodeRequest,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    user = _session_user_row(db, current_user)
    if not mfa_service.is_enabled(user):
        raise HTTPException(status.HTTP_409_CONFLICT, detail="no second factor is enabled")
    if mfa_service.required_roles() & set(current_user.roles):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="your role must keep a second factor — ask an administrator to reset it",
        )
    _check_password_and_code(db, user, payload)
    mfa_service.disable(db, user)
    audit_service.record(
        db,
        actor_id=user.id,
        action="auth.mfa_disabled",
        target_type="user",
        target_id=str(user.id),
    )
    return MessageResponse(message="second factor disabled")


@router.post(
    "/mfa/recovery-codes",
    response_model=MfaRecoveryCodesOut,
    dependencies=[Depends(verify_csrf)],
)
def mfa_regenerate_recovery_codes(
    payload: MfaPasswordCodeRequest,
    current_user: CurrentUser = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MfaRecoveryCodesOut:
    """Replace the recovery codes (the old ones stop working). Shown once."""
    user = _session_user_row(db, current_user)
    if not mfa_service.is_enabled(user):
        raise HTTPException(status.HTTP_409_CONFLICT, detail="no second factor is enabled")
    _check_password_and_code(db, user, payload)
    codes = mfa_service.regenerate_recovery_codes(db, user)
    audit_service.record(
        db,
        actor_id=user.id,
        action="auth.mfa_recovery_codes_regenerated",
        target_type="user",
        target_id=str(user.id),
    )
    return MfaRecoveryCodesOut(recovery_codes=codes)
