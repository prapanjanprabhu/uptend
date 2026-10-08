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
    # Set when the request authenticated with an API token: the only
    # permissions that token may use (a subset of its owner's).
    scopes: frozenset[str] | None = None
    token_id: uuid.UUID | None = None

    @property
    def via_token(self) -> bool:
        return self.scopes is not None


def _bearer_token(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if header[:7].lower() == "bearer ":
        return header[7:].strip() or None
    return None


def _user_from_api_token(raw: str, db: Session) -> CurrentUser:
    # Imported here: token_service pulls in auth_service, which imports models
    # that import nothing from this module, but keeping the edge lazy avoids a
    # cycle if that ever changes.
    from app.services import auth_service, token_service

    found = token_service.authenticate(db, raw)
    if found is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="invalid or expired token")
    user, row = found
    return CurrentUser(
        id=user.id,
        username=user.username,
        roles=frozenset(auth_service.get_role_names(user)),
        scopes=frozenset(row.scopes),
        token_id=row.id,
    )


def get_current_user(request: Request, db: Session = Depends(get_db)) -> CurrentUser:
    bearer = _bearer_token(request)
    if bearer is not None:
        return _user_from_api_token(bearer, db)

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

    roles = frozenset(payload.get("roles", []))

    # Policy: roles that must use a second factor may do nothing but enrol one
    # until they have. The account-security endpoints stay reachable.
    from app.services import mfa_service

    if mfa_service.setup_required(user, roles) and not request.url.path.startswith("/auth"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="mfa_setup_required")

    return CurrentUser(id=user.id, username=user.username, roles=roles)


def require_permission(permission: str):
    """Route dependency: 403s unless the current user's roles grant `permission`
    (and, for an API token, its scopes list it too)."""

    def dependency(current_user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
        if not has_permission(set(current_user.roles), permission):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="insufficient permissions")
        if current_user.scopes is not None and permission not in current_user.scopes:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN, detail="this API token's scopes do not allow that"
            )
        return current_user

    return dependency


def get_session_user(current_user: CurrentUser = Depends(get_current_user)) -> CurrentUser:
    """For account-security actions (passwords, second factor, API tokens):
    a person signed in with a browser session, never an API token."""
    if current_user.via_token:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="this action needs a signed-in session, not a token"
        )
    return current_user


def verify_csrf(request: Request) -> None:
    """Double-submit CSRF check for cookie-authenticated mutating requests.

    The CSRF cookie is not HttpOnly, so only same-origin JS (which the
    dashboard is) can read it and echo it back as a header; a cross-site
    form or script can trigger the cookie-bearing request but can't read the
    cookie to produce a matching header. See app/core/cookies.py.

    A request that authenticates with an API token carries no ambient browser
    credentials, so there is nothing for a cross-site page to forge.
    """
    if _bearer_token(request) is not None:
        return
    cookie_value = request.cookies.get(CSRF_COOKIE_NAME)
    header_value = request.headers.get(CSRF_HEADER_NAME)
    if not cookie_value or not header_value or cookie_value != header_value:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="CSRF validation failed")
