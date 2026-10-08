"""Multi-factor login (TOTP + recovery codes) and scoped API tokens."""

import base64

import pytest

from app.core import totp
from app.core.config import settings
from app.db.models.user import User
from tests.factories import DEFAULT_TEST_PASSWORD
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers

# --- TOTP (RFC 6238 appendix B test vectors, SHA-1, 8 digits there, 6 here) -------

RFC_SECRET = base64.b32encode(b"12345678901234567890").decode().rstrip("=")


@pytest.mark.parametrize(
    ("at", "expected"),
    [(59, "287082"), (1111111109, "081804"), (1111111111, "050471"), (2000000000, "279037")],
)
def test_totp_matches_the_rfc_vectors(at, expected):
    assert totp.code_for_step(RFC_SECRET, totp.current_step(at)) == expected


def test_totp_accepts_neighbouring_steps_but_not_a_replay():
    now = 1_700_000_000
    step = totp.current_step(now)
    code = totp.code_for_step(RFC_SECRET, step)
    assert totp.verify(RFC_SECRET, code, now=now) == step
    assert totp.verify(RFC_SECRET, code, now=now + 30) == step  # one step of clock drift
    assert totp.verify(RFC_SECRET, code, now=now + 120) is None
    assert totp.verify(RFC_SECRET, code, now=now, after_step=step) is None  # already used
    assert totp.verify(RFC_SECRET, "abcdef", now=now) is None
    assert totp.verify(RFC_SECRET, "12345", now=now) is None


def test_provisioning_uri_names_the_account_and_issuer():
    uri = totp.provisioning_uri("ABCDEF", "alice", "Healer")
    assert uri.startswith("otpauth://totp/Healer%3Aalice?secret=ABCDEF")
    assert "issuer=Healer" in uri


# --- helpers ----------------------------------------------------------------------


def _enrol(client, db_session, role="Operator"):
    """Log in, enrol a second factor, return (user, secret, recovery_codes)."""
    user = login_as(client, db_session, role=role)
    headers = csrf_headers(client)
    secret = client.post("/auth/mfa/setup", headers=headers).json()["secret"]
    code = totp.code_for_step(secret, totp.current_step())
    codes = client.post("/auth/mfa/enable", json={"code": code}, headers=headers).json()[
        "recovery_codes"
    ]
    return user, secret, codes


def _password_step(client, user):
    client.cookies.clear()
    return client.post(
        "/auth/login", json={"username": user.username, "password": DEFAULT_TEST_PASSWORD}
    )


def _next_code(secret):
    """A valid code for a step after the one enrolment used, so replay protection passes."""
    return totp.code_for_step(secret, totp.current_step() + 1)


# --- enrolment and sign-in --------------------------------------------------------


def test_enrolment_requires_a_valid_first_code(client, db_session):
    login_as(client, db_session, role="Operator")
    headers = csrf_headers(client)
    client.post("/auth/mfa/setup", headers=headers)
    wrong = client.post("/auth/mfa/enable", json={"code": "000000"}, headers=headers)
    assert wrong.status_code == 422
    assert client.get("/auth/mfa/status").json()["enabled"] is False


def test_sign_in_with_a_second_factor_needs_the_code(client, db_session):
    user, secret, _ = _enrol(client, db_session)

    first = _password_step(client, user).json()
    assert first["mfa_required"] is True and first["mfa_token"] and first["id"] is None
    assert client.get("/auth/me").status_code == 401  # no session yet

    bad = client.post("/auth/mfa/verify", json={"mfa_token": first["mfa_token"], "code": "111111"})
    assert bad.status_code == 401

    good = client.post(
        "/auth/mfa/verify", json={"mfa_token": first["mfa_token"], "code": _next_code(secret)}
    )
    assert good.status_code == 200 and good.json()["username"] == user.username
    assert client.get("/auth/me").json()["mfa_enabled"] is True


def test_a_used_code_cannot_be_replayed(client, db_session):
    user, secret, _ = _enrol(client, db_session)
    token = _password_step(client, user).json()["mfa_token"]
    code = _next_code(secret)
    assert (
        client.post("/auth/mfa/verify", json={"mfa_token": token, "code": code}).status_code == 200
    )

    token = _password_step(client, user).json()["mfa_token"]
    again = client.post("/auth/mfa/verify", json={"mfa_token": token, "code": code})
    assert again.status_code == 401


def test_five_wrong_codes_lock_the_second_factor(client, db_session):
    user, secret, _ = _enrol(client, db_session)
    token = _password_step(client, user).json()["mfa_token"]
    for _ in range(5):
        client.post("/auth/mfa/verify", json={"mfa_token": token, "code": "000000"})
    locked = client.post("/auth/mfa/verify", json={"mfa_token": token, "code": _next_code(secret)})
    assert locked.status_code == 429


def test_a_recovery_code_works_once(client, db_session):
    user, _, codes = _enrol(client, db_session)
    token = _password_step(client, user).json()["mfa_token"]
    ok = client.post("/auth/mfa/verify", json={"mfa_token": token, "code": codes[0]})
    assert ok.status_code == 200

    token = _password_step(client, user).json()["mfa_token"]
    reused = client.post("/auth/mfa/verify", json={"mfa_token": token, "code": codes[0]})
    assert reused.status_code == 401
    assert (
        client.post("/auth/mfa/verify", json={"mfa_token": token, "code": codes[1]}).status_code
        == 200
    )


def test_a_password_step_token_is_not_a_session(client, db_session):
    user, _, _ = _enrol(client, db_session)
    token = _password_step(client, user).json()["mfa_token"]
    client.cookies.set("healer_access", token)
    assert client.get("/auth/me").status_code == 401


def test_disabling_needs_password_and_code(client, db_session):
    user, secret, _ = _enrol(client, db_session)
    headers = csrf_headers(client)
    wrong = client.post(
        "/auth/mfa/disable", json={"password": "nope", "code": _next_code(secret)}, headers=headers
    )
    assert wrong.status_code == 401
    ok = client.post(
        "/auth/mfa/disable",
        json={"password": DEFAULT_TEST_PASSWORD, "code": _next_code(secret)},
        headers=headers,
    )
    assert ok.status_code == 200
    assert client.get("/auth/mfa/status").json()["enabled"] is False


def test_an_administrator_can_reset_a_users_second_factor(client, db_session):
    victim, _, _ = _enrol(client, db_session)
    login_as(client, db_session, role="Administrator")
    reset = client.post(f"/users/{victim.id}/mfa/reset", headers=csrf_headers(client))
    assert reset.status_code == 200 and reset.json()["mfa_enabled"] is False
    assert _password_step(client, victim).json().get("mfa_required") is False


def test_a_required_role_without_a_second_factor_can_only_enrol(client, db_session, monkeypatch):
    monkeypatch.setattr(settings, "mfa_required_roles", "Operator")
    login_as(client, db_session, role="Operator")
    assert client.get("/auth/me").json()["mfa_setup_required"] is True
    blocked = client.get("/applications")
    assert blocked.status_code == 403 and blocked.json()["detail"] == "mfa_setup_required"

    headers = csrf_headers(client)
    secret = client.post("/auth/mfa/setup", headers=headers).json()["secret"]
    client.post(
        "/auth/mfa/enable",
        json={"code": totp.code_for_step(secret, totp.current_step())},
        headers=headers,
    )
    assert client.get("/applications").status_code == 200
    # ...and can no longer turn it off themselves.
    off = client.post(
        "/auth/mfa/disable",
        json={"password": DEFAULT_TEST_PASSWORD, "code": _next_code(secret)},
        headers=headers,
    )
    assert off.status_code == 403


def test_the_secret_is_encrypted_and_recovery_codes_are_hashed(client, db_session):
    user, secret, codes = _enrol(client, db_session)
    row = db_session.get(User, user.id)
    assert secret not in row.mfa_secret_encrypted
    assert all(code.replace("-", "") not in str(row.mfa_recovery_hashes) for code in codes)


# --- API tokens -------------------------------------------------------------------


def _create_token(client, scopes, **extra):
    return client.post(
        "/api-tokens",
        json={"name": "ci", "scopes": scopes, **extra},
        headers=csrf_headers(client),
    )


def test_a_token_acts_with_only_its_scopes(client, db_session):
    login_as(client, db_session, role="Operator")
    created = _create_token(client, ["view"])
    assert created.status_code == 201
    raw = created.json()["token"]
    assert raw.startswith("hlr_") and "token_hash" not in created.text

    client.cookies.clear()
    auth = {"Authorization": f"Bearer {raw}"}
    assert client.get("/applications", headers=auth).status_code == 200
    # A scope it was not given is refused even though its owner (an Operator) may restart.
    refused = client.post(
        "/applications/00000000-0000-0000-0000-000000000000/instances/"
        "00000000-0000-0000-0000-000000000000/restart",
        headers=auth,
    )
    assert refused.status_code == 403
    assert "scopes" in refused.json()["detail"]


def test_a_token_cannot_exceed_its_owners_permissions(client, db_session):
    login_as(client, db_session, role="Viewer")
    assert _create_token(client, ["deploy"]).status_code == 422
    assert _create_token(client, ["not-a-permission"]).status_code == 422
    assert client.get("/api-tokens/scopes").json() == ["view"]


def test_tokens_cannot_manage_accounts_or_tokens(client, db_session):
    login_as(client, db_session, role="Administrator")
    raw = _create_token(client, ["view", "manage_users"]).json()["token"]
    client.cookies.clear()
    auth = {"Authorization": f"Bearer {raw}"}
    assert client.get("/users", headers=auth).status_code == 200
    assert client.get("/api-tokens", headers=auth).status_code == 403
    assert client.post("/auth/mfa/setup", headers=auth).status_code == 403


def test_revoked_and_expired_tokens_are_rejected(client, db_session):
    login_as(client, db_session, role="Operator")
    made = _create_token(client, ["view"]).json()
    client.cookies.clear()
    auth = {"Authorization": f"Bearer {made['token']}"}
    assert client.get("/applications", headers=auth).status_code == 200

    login_as(client, db_session, role="Administrator")
    revoked = client.delete(f"/api-tokens/{made['id']}", headers=csrf_headers(client))
    assert revoked.status_code == 204
    client.cookies.clear()
    assert client.get("/applications", headers=auth).status_code == 401

    from app.db.models.api_token import ApiToken

    login_as(client, db_session, role="Operator")
    second = _create_token(client, ["view"]).json()
    row = db_session.get(ApiToken, second["id"])
    row.expires_at = row.created_at.replace(year=2000)
    db_session.flush()
    client.cookies.clear()
    assert (
        client.get(
            "/applications", headers={"Authorization": f"Bearer {second['token']}"}
        ).status_code
        == 401
    )


def test_a_user_only_sees_their_own_tokens_but_an_admin_sees_all(client, db_session):
    login_as(client, db_session, role="Operator")
    _create_token(client, ["view"])
    assert len(client.get("/api-tokens").json()) == 1
    login_as(client, db_session, role="Viewer")
    assert client.get("/api-tokens").json() == []
    login_as(client, db_session, role="Administrator")
    assert len(client.get("/api-tokens").json()) >= 1


def test_token_creation_and_revocation_are_audited(client, db_session):
    from sqlalchemy import select

    from app.db.models.audit import AuditLog

    login_as(client, db_session, role="Operator")
    made = _create_token(client, ["view"]).json()
    client.delete(f"/api-tokens/{made['id']}", headers=csrf_headers(client))
    actions = set(
        db_session.scalars(select(AuditLog.action).where(AuditLog.target_id == made["id"]))
    )
    assert {"api_token.created", "api_token.revoked"} <= actions
    assert "token" not in str(
        db_session.scalars(select(AuditLog.detail).where(AuditLog.target_id == made["id"])).all()
    )
