"""Brute-force protection on the password step, and the failed-attempt audit trail."""

from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select, text

from app.db.models.audit import AuditLog
from app.main import app
from app.services import login_throttle
from tests.factories import DEFAULT_TEST_PASSWORD, make_user


def _bad_login(client, username):
    return client.post("/auth/login", json={"username": username, "password": "not-the-password"})


def test_repeated_wrong_passwords_lock_the_username(client, db_session):
    user = make_user(db_session, username="victim", role_names=("Operator",))
    for attempt in range(login_throttle.MAX_FAILURES):
        assert _bad_login(client, user.username).status_code == 401, attempt

    blocked = _bad_login(client, user.username)
    assert blocked.status_code == 429 and int(blocked.headers["Retry-After"]) > 0

    # Even the right password is refused while locked.
    right = client.post(
        "/auth/login", json={"username": user.username, "password": DEFAULT_TEST_PASSWORD}
    )
    assert right.status_code == 429


def test_unknown_usernames_are_throttled_the_same_way(client):
    for _ in range(login_throttle.MAX_FAILURES):
        assert _bad_login(client, "no-such-person").status_code == 401
    assert _bad_login(client, "no-such-person").status_code == 429


def test_a_correct_password_resets_the_count(client, db_session):
    user = make_user(db_session, username="forgetful", role_names=("Viewer",))
    for _ in range(login_throttle.MAX_FAILURES - 1):
        _bad_login(client, user.username)
    ok = client.post(
        "/auth/login", json={"username": user.username, "password": DEFAULT_TEST_PASSWORD}
    )
    assert ok.status_code == 200
    for _ in range(login_throttle.MAX_FAILURES - 1):
        assert _bad_login(client, user.username).status_code == 401


def test_the_lock_expires_and_the_window_resets(client, db_session):
    user = make_user(db_session, username="patient", role_names=("Viewer",))
    for _ in range(login_throttle.MAX_FAILURES):
        _bad_login(client, user.username)
    row = db_session.get(login_throttle.LoginThrottle, user.username)
    row.locked_until = datetime.now(UTC) - timedelta(seconds=1)
    db_session.flush()
    assert _bad_login(client, user.username).status_code == 401  # allowed to try again

    row.window_started_at = datetime.now(UTC) - login_throttle.WINDOW - timedelta(minutes=1)
    row.failures = login_throttle.MAX_FAILURES - 1
    db_session.flush()
    assert _bad_login(client, user.username).status_code == 401  # old failures forgotten
    assert db_session.get(login_throttle.LoginThrottle, user.username).failures == 1


def test_usernames_are_matched_case_insensitively(client, db_session):
    user = make_user(db_session, username="casey", role_names=("Viewer",))
    for index in range(login_throttle.MAX_FAILURES):
        _bad_login(client, user.username.upper() if index % 2 else user.username)
    assert _bad_login(client, user.username).status_code == 429


def test_failed_and_blocked_attempts_are_audited(client, db_session):
    for _ in range(login_throttle.MAX_FAILURES + 1):
        _bad_login(client, "audited-user")
    actions = [
        a
        for a in db_session.scalars(
            select(AuditLog.action).where(AuditLog.target_id == "audited-user")
        )
    ]
    assert actions.count("auth.login_failed") == login_throttle.MAX_FAILURES
    assert actions.count("auth.login_blocked") == 1


def test_failed_attempts_survive_the_requests_own_rollback():
    """With the real session handling (not the test transaction), a failed sign-in
    used to be rolled back along with the error and never reach the audit log."""
    name = "rollback-probe-user"
    from app.db.session import engine

    with TestClient(app) as real_client:
        assert _bad_login(real_client, name).status_code == 401
    try:
        with engine.connect() as connection:
            audited = connection.execute(
                text("SELECT count(*) FROM audit_logs WHERE target_id = :n"), {"n": name}
            ).scalar()
            counted = connection.execute(
                text("SELECT failures FROM login_throttle WHERE username = :n"), {"n": name}
            ).scalar()
        assert audited == 1 and counted == 1
    finally:
        with engine.begin() as connection:
            connection.execute(text("DELETE FROM login_throttle WHERE username = :n"), {"n": name})
            # Test cleanup only: remove the probe's own rows.
            connection.execute(text("DELETE FROM audit_logs WHERE target_id = :n"), {"n": name})
