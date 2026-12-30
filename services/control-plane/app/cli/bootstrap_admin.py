"""Create the first Administrator account.

    python -m app.cli.bootstrap_admin --username admin --password 'a strong password'

Reads UPTEND_BOOTSTRAP_ADMIN_USERNAME / UPTEND_BOOTSTRAP_ADMIN_PASSWORD if the
flags are omitted. An email address given as the username becomes the account's
email, and the part before the @ its username (the dashboard shows the username),
so the administrator can sign in with either. Idempotent: does nothing if an
account with that username or email already exists. Requires `alembic upgrade
head` to have run first (the Administrator role must already be seeded).
"""

import argparse
import os
import re
import sys

from app.core.security import hash_password
from app.db.models.user import User, UserRole
from app.db.session import SessionLocal
from app.repositories.role_repository import RoleRepository
from app.repositories.user_repository import UserRepository


def username_from_email(user_repo: UserRepository, address: str) -> str:
    """The part of an address before the @, made a valid, unused username."""
    local = address.split("@", 1)[0]
    base = re.sub(r"[^a-z0-9._-]+", "-", local.lower()).strip("._-") or "admin"
    if len(base) < 3:
        base = f"{base}-user"
    base = base[:140]
    name, number = base, 2
    while user_repo.get_by_username(name) is not None:
        name, number = f"{base}-{number}", number + 1
    return name


def bootstrap(username: str, password: str) -> None:
    login = username.strip().lower()
    session = SessionLocal()
    try:
        user_repo = UserRepository(session)
        if user_repo.get_by_login(login) is not None:
            print(f"user {login} already exists — nothing to do")
            return
        email = login if "@" in login else None
        username = username_from_email(user_repo, login) if email else login

        admin_role = RoleRepository(session).get_by_name("Administrator")
        if admin_role is None:
            sys.exit("Administrator role not found — run `alembic upgrade head` first")

        user = User(
            username=username, email=email, password_hash=hash_password(password), is_active=True
        )
        session.add(user)
        session.flush()
        session.add(UserRole(user_id=user.id, role_id=admin_role.id))
        session.commit()
        print(f"created initial Administrator: {username}")
        if email:
            print(f"sign in with {username} or {email}")
    finally:
        session.close()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--username", default=os.environ.get("UPTEND_BOOTSTRAP_ADMIN_USERNAME"))
    parser.add_argument("--password", default=os.environ.get("UPTEND_BOOTSTRAP_ADMIN_PASSWORD"))
    args = parser.parse_args()

    if not args.username or not args.password:
        parser.error(
            "--username/--password (or UPTEND_BOOTSTRAP_ADMIN_USERNAME/"
            "UPTEND_BOOTSTRAP_ADMIN_PASSWORD) are required"
        )

    bootstrap(args.username, args.password)


if __name__ == "__main__":
    main()
