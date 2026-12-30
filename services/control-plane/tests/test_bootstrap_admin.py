import uuid

from sqlalchemy import func, select

from app.cli import bootstrap_admin
from app.db.models.user import User
from app.repositories.user_repository import UserRepository

PASSWORD = "a strong password 1"


def _bootstrap(monkeypatch, db_session, login: str) -> None:
    monkeypatch.setattr(bootstrap_admin, "SessionLocal", lambda: db_session)
    bootstrap_admin.bootstrap(login, PASSWORD)


def test_an_email_address_given_as_the_username_becomes_the_email(monkeypatch, db_session):
    tag = uuid.uuid4().hex[:8]
    _bootstrap(monkeypatch, db_session, f"Owner.{tag}@Example.com")

    user = UserRepository(db_session).get_by_email(f"owner.{tag}@example.com")
    assert user is not None
    assert user.username == f"owner.{tag}"
    assert UserRepository(db_session).get_by_login(f"owner.{tag}") == user


def test_running_it_again_with_the_address_creates_nobody(monkeypatch, db_session):
    tag = uuid.uuid4().hex[:8]
    address = f"admin-{tag}@example.com"
    _bootstrap(monkeypatch, db_session, address)
    _bootstrap(monkeypatch, db_session, address)

    count = db_session.scalar(select(func.count()).select_from(User).where(User.email == address))
    assert count == 1


def test_a_username_taken_by_someone_else_gets_a_number(monkeypatch, db_session):
    tag = uuid.uuid4().hex[:8]
    _bootstrap(monkeypatch, db_session, f"ops-{tag}")
    _bootstrap(monkeypatch, db_session, f"ops-{tag}@example.com")

    user = UserRepository(db_session).get_by_email(f"ops-{tag}@example.com")
    assert user is not None
    assert user.username == f"ops-{tag}-2"


def test_a_plain_username_stays_as_it_is(monkeypatch, db_session):
    tag = uuid.uuid4().hex[:8]
    _bootstrap(monkeypatch, db_session, f"Root-{tag}")

    user = UserRepository(db_session).get_by_username(f"root-{tag}")
    assert user is not None
    assert user.email is None
