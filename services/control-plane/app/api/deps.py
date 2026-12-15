import uuid
from dataclasses import dataclass

import jwt
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.core.cookies import ACCESS_COOKIE_NAME, CSRF_COOKIE_NAME, CSRF_HEADER_NAME
from app.core.security import decode_access_token
from app.db.models.user import User
from app.db.session import get_db
from app.domain.permissions import has_permission


@dataclass(frozen=True)
class CurrentUser:
    id: uuid.UUID
    username: str
    roles: frozenset[str]
    # None = platform staff, who see every organisation's data.
    organisation_id: uuid.UUID | None = None

    @property
    def is_platform(self) -> bool:
        return self.organisation_id is None


def get_current_user(request: Request, db: Session = Depends(get_db)) -> CurrentUser:
    token = request.cookies.get(ACCESS_COOKIE_NAME)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="not authenticated")

    try:
        payload = decode_access_token(token)
    except jwt.PyJWTError as exc:
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED, detail="invalid or expired session"
        ) from exc

    user = db.get(User, uuid.UUID(payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid or expired session")

    # Roles come from the database, not the token, so a role change or
    # demotion applies to the user's very next request instead of lasting
    # until their access token expires.
    from app.services import auth_service

    roles = frozenset(auth_service.get_role_names(user))

    # Policy: roles that must use a second factor may do nothing but enrol one
    # until they have. The account-security endpoints stay reachable.
    from app.services import mfa_service

    if mfa_service.setup_required(user, roles) and not request.url.path.startswith("/auth"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="mfa_setup_required")

    return CurrentUser(
        id=user.id,
        username=user.username,
        roles=roles,
        organisation_id=user.organisation_id,
    )


# Permissions only the platform operator may hold, whatever role a customer
# user has: the raw database browser reads every organisation's rows, and the
# licence covers every organisation's servers.
PLATFORM_ONLY_PERMISSIONS = frozenset({"manage_db", "manage_audit", "manage_license"})


def require_permission(permission: str):
    """Route dependency: 403s unless the current user's roles grant `permission`."""

    def dependency(current_user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if permission in PLATFORM_ONLY_PERMISSIONS and not current_user.is_platform:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="insufficient permissions")
        if not has_permission(set(current_user.roles), permission):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="insufficient permissions")
        return current_user

    return dependency


def verify_csrf(request: Request) -> None:
    """Double-submit CSRF check for cookie-authenticated mutating requests.

    The CSRF cookie is not HttpOnly, so only same-origin JS (which the
    dashboard is) can read it and echo it back as a header; a cross-site
    form or script can trigger the cookie-bearing request but can't read the
    cookie to produce a matching header. See app/core/cookies.py.    """
    cookie_value = request.cookies.get(CSRF_COOKIE_NAME)
    header_value = request.headers.get(CSRF_HEADER_NAME)
    if not cookie_value or not header_value or cookie_value != header_value:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="CSRF validation failed")
