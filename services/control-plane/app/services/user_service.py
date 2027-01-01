"""Administrator-only user/role management (Phase 14) — the dashboard's
Users page. Roles are the fixed V1 set (Administrator/Operator/Viewer, see
app/domain/permissions.py); there is no custom-role creation in V1, only
assigning a user one or more of these three.
"""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.db.models.user import Role, User, UserRole
from app.domain.permissions import ROLE_PERMISSIONS
from app.repositories.role_repository import RoleRepository
from app.repositories.user_repository import UserRepository


class UserServiceError(Exception):
    """A request that can't be honored — surfaced as a 4xx by the route."""


VALID_ROLE_NAMES = set(ROLE_PERMISSIONS.keys())


# Roles an organisation's own administrators may hand out. Operator stays a
# platform-staff role; a customer's people are administrators, members (workers
# who manage servers and applications) or read-only viewers.
ORG_ASSIGNABLE_ROLES = ("Administrator", "Member", "Viewer")


def list_users(session: Session, organisation_id: uuid.UUID | None = None) -> list[User]:
    """All users for the platform (organisation_id None), or one organisation's."""
    query = select(User).order_by(User.username)
    if organisation_id is not None:
        query = query.where(User.organisation_id == organisation_id)
    return list(session.scalars(query).all())


def list_role_names() -> list[str]:
    return sorted(VALID_ROLE_NAMES)


def _validate_role_names(role_names: list[str]) -> None:
    if not role_names:
        raise UserServiceError("a user must have at least one role")
    unknown = set(role_names) - VALID_ROLE_NAMES
    if unknown:
        raise UserServiceError(f"unknown role(s): {', '.join(sorted(unknown))}")


def create_user(
    session: Session,
    *,
    username: str,
    password: str,
    role_names: list[str],
    email: str | None = None,
    organisation_id: uuid.UUID | None = None,
) -> User:
    username = username.strip().lower()
    _validate_role_names(role_names)
    if organisation_id is not None and not set(role_names) <= set(ORG_ASSIGNABLE_ROLES):
        raise UserServiceError(
            "roles for an organisation's users are Administrator, Member or Viewer"
        )
    repo = UserRepository(session)
    if repo.get_by_username(username) is not None:
        raise UserServiceError("a user with this username already exists")
    email = email.strip().lower() if email else None
    if email is not None and repo.get_by_email(email) is not None:
        raise UserServiceError("a user with this email already exists")

    user = User(
        username=username,
        email=email,
        organisation_id=organisation_id,
        password_hash=hash_password(password),
        is_active=True,
    )
    session.add(user)
    session.flush()
    _set_roles(session, user, role_names)
    session.commit()
    return user


def set_user_roles(session: Session, user: User, role_names: list[str]) -> User:
    _validate_role_names(role_names)
    if user.organisation_id is not None and not set(role_names) <= set(ORG_ASSIGNABLE_ROLES):
        raise UserServiceError(
            "roles for an organisation's users are Administrator, Member or Viewer"
        )
    _set_roles(session, user, role_names)
    session.commit()
    return user


def _set_roles(session: Session, user: User, role_names: list[str]) -> None:
    session.query(UserRole).filter(UserRole.user_id == user.id).delete(synchronize_session=False)
    session.flush()
    role_repo = RoleRepository(session)
    for name in role_names:
        role: Role = role_repo.get_or_create(name)
        session.add(UserRole(user_id=user.id, role_id=role.id))
    session.flush()


def set_user_active(session: Session, user: User, active: bool) -> User:
    user.is_active = active
    session.commit()
    return user


def get_user(session: Session, user_id: uuid.UUID) -> User | None:
    return UserRepository(session).get(user_id)


class RegistrationError(UserServiceError):
    """Sign-up refused (name or email taken)."""


def _personal_workspace_name(session: Session, username: str) -> str:
    """A solo developer's workspace: "<username>'s workspace", numbered in the
    rare case an organisation already took that name."""
    from app.db.models.organisation import Organisation

    base = f"{username[:130]}'s workspace"
    name, number = base, 2
    while session.scalars(
        select(Organisation).where(Organisation.name_key == name.lower())
    ).first():
        name, number = f"{base} {number}", number + 1
    return name


def register_organisation(
    session: Session,
    *,
    username: str,
    email: str,
    password: str,
    organisation_name: str | None,
    solo: bool = False,
) -> User:
    """Self-service sign-up: creates a new organisation and its first user, an
    administrator of that organisation only. Never touches platform data.

    With `solo`, the organisation is the developer's personal workspace, named
    after their username; `organisation_name` is then ignored."""
    from app.db.models.organisation import Organisation

    username = username.strip().lower()
    email = email.strip().lower()
    repo = UserRepository(session)
    if repo.get_by_username(username) is not None:
        raise RegistrationError("that username is already taken")
    if repo.get_by_email(email) is not None:
        raise RegistrationError("an account with that email already exists")
    if solo:
        name = _personal_workspace_name(session, username)
    else:
        name = " ".join((organisation_name or "").split())
        if len(name) < 2:
            raise RegistrationError("an organisation needs a name")
    key = name.lower()
    if session.scalars(select(Organisation).where(Organisation.name_key == key)).first():
        raise RegistrationError("an organisation with that name already exists")

    organisation = Organisation(name=name, name_key=key)
    session.add(organisation)
    session.flush()
    user = User(
        username=username,
        email=email,
        organisation_id=organisation.id,
        password_hash=hash_password(password),
        is_active=True,
    )
    session.add(user)
    session.flush()
    _set_roles(session, user, ["Administrator"])
    session.commit()
    return user
