import base64
from datetime import date, timedelta

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app.db.models.audit import AuditLog
from app.db.models.enums import ServerStatus
from app.db.models.server import Server
from app.domain import licensing
from app.domain.licensing import LicenseError
from tests.factories import DEFAULT_TEST_PASSWORD, make_user
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers

TODAY = date(2026, 12, 15)


def _public_text(private_key: Ed25519PrivateKey) -> str:
    raw = private_key.public_key().public_bytes(
        encoding=serialization.Encoding.Raw, format=serialization.PublicFormat.Raw
    )
    return base64.b64encode(raw).decode()


@pytest.fixture()
def signing_key(monkeypatch):
    """A throwaway vendor key that this test run trusts, and the real free limit."""
    private_key = Ed25519PrivateKey.generate()
    monkeypatch.setattr(licensing, "PUBLIC_KEYS", (_public_text(private_key),))
    monkeypatch.setattr(licensing, "FREE_SERVER_LIMIT", 3)
    return private_key


def _key(private_key, *, servers=10, expires_on=None, customer="Acme Ltd") -> str:
    return licensing.sign(
        private_key,
        license_id="lic_test01",
        customer=customer,
        edition="pro",
        max_servers=servers,
        issued_on=TODAY,
        expires_on=expires_on,
    )


# ---------- the key itself ----------


def test_a_signed_key_carries_its_licence(signing_key):
    license = licensing.verify(_key(signing_key, servers=12, expires_on=date(2027, 12, 31)))
    assert license.customer == "Acme Ltd"
    assert license.max_servers == 12
    assert license.expires_on == date(2027, 12, 31)


def test_a_key_pasted_with_line_breaks_still_verifies(signing_key):
    key = _key(signing_key)
    pasted = "\n  ".join(key[i : i + 40] for i in range(0, len(key), 40))
    assert licensing.verify(pasted).license_id == "lic_test01"


def test_a_changed_key_is_rejected(signing_key):
    # a 3-server key's signature on a 500-server payload
    prefix, _, signature = _key(signing_key, servers=3).split(".")
    bigger = _key(signing_key, servers=500).split(".")[1]
    with pytest.raises(LicenseError, match="changed"):
        licensing.verify(f"{prefix}.{bigger}.{signature}")


def test_a_key_signed_by_anyone_else_is_rejected(signing_key):
    with pytest.raises(LicenseError, match="not issued by Uptend"):
        licensing.verify(_key(Ed25519PrivateKey.generate()))


@pytest.mark.parametrize("garbage", ["", "hello", "UPTEND1.abc", "UPTEND1.é.x", "OTHER.a.b"])
def test_garbage_is_not_a_key(signing_key, garbage):
    with pytest.raises(LicenseError):
        licensing.verify(garbage)


def test_no_key_means_the_community_limit(signing_key):
    status = licensing.status_for(None, TODAY)
    assert (status.state, status.max_servers) == ("community", 3)


def test_an_expired_licence_falls_back_to_the_community_limit(signing_key):
    status = licensing.status_for(_key(signing_key, expires_on=TODAY - timedelta(days=1)), TODAY)
    assert (status.state, status.max_servers) == ("expired", 3)
    # the last day is still covered
    status = licensing.status_for(_key(signing_key, expires_on=TODAY), TODAY)
    assert (status.state, status.max_servers) == ("active", 10)


def test_a_licence_never_allows_fewer_servers_than_none(signing_key):
    assert licensing.status_for(_key(signing_key, servers=1), TODAY).max_servers == 3


def test_the_shipped_public_key_is_well_formed():
    # the real key, not the one the fixtures swap in
    for public_key in licensing.PUBLIC_KEYS:
        assert len(base64.b64decode(public_key)) == 32


# ---------- the API ----------


def _add_server(client, n: int):
    return client.post(
        "/servers",
        json={"name": f"srv-{n}", "hostname": f"lic-srv-{n}.internal", "os": "linux"},
        headers=csrf_headers(client),
    )


def test_the_community_edition_stops_at_three_servers(client, db_session, signing_key):
    login_as(client, db_session, role="Administrator")
    for n in range(3):
        assert _add_server(client, n).status_code == 201

    refused = _add_server(client, 3)
    assert refused.status_code == 402
    assert "limit of 3 servers" in refused.json()["detail"]
    assert db_session.query(Server).filter(Server.hostname == "lic-srv-3.internal").count() == 0


def test_a_decommissioned_server_frees_its_place(client, db_session, signing_key):
    login_as(client, db_session, role="Administrator")
    for n in range(3):
        assert _add_server(client, n).status_code == 201
    retired = db_session.query(Server).filter(Server.hostname == "lic-srv-0.internal").one()
    retired.status = ServerStatus.DECOMMISSIONED
    db_session.flush()

    assert _add_server(client, 3).status_code == 201


def test_activating_a_licence_raises_the_limit(client, db_session, signing_key):
    admin = login_as(client, db_session, role="Administrator")
    for n in range(3):
        assert _add_server(client, n).status_code == 201

    response = client.put(
        "/license", json={"key": _key(signing_key, servers=4)}, headers=csrf_headers(client)
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["state"] == "active"
    assert (body["max_servers"], body["servers_in_use"]) == (4, 3)
    assert body["customer"] == "Acme Ltd"

    assert _add_server(client, 3).status_code == 201
    refused = _add_server(client, 4)
    assert refused.status_code == 402
    assert "Your licence allows 4 servers" in refused.json()["detail"]

    entry = db_session.query(AuditLog).filter(AuditLog.action == "license.activate").one()
    assert entry.actor_id == admin.id
    assert entry.target_id == "lic_test01"


def test_removing_the_licence_returns_to_the_community_edition(client, db_session, signing_key):
    login_as(client, db_session, role="Administrator")
    assert (
        client.put(
            "/license", json={"key": _key(signing_key)}, headers=csrf_headers(client)
        ).status_code
        == 200
    )

    assert client.delete("/license", headers=csrf_headers(client)).status_code == 204
    body = client.get("/license").json()
    assert (body["state"], body["max_servers"], body["customer"]) == ("community", 3, None)
    assert db_session.query(AuditLog).filter(AuditLog.action == "license.remove").count() == 1


@pytest.mark.parametrize("make_key", ["forged", "expired"])
def test_a_bad_key_is_refused_and_the_old_one_kept(client, db_session, signing_key, make_key):
    login_as(client, db_session, role="Administrator")
    assert (
        client.put(
            "/license", json={"key": _key(signing_key, servers=8)}, headers=csrf_headers(client)
        ).status_code
        == 200
    )

    bad = (
        _key(Ed25519PrivateKey.generate())
        if make_key == "forged"
        else _key(signing_key, expires_on=date(2020, 1, 1))
    )
    response = client.put("/license", json={"key": bad}, headers=csrf_headers(client))
    assert response.status_code == 422
    assert client.get("/license").json()["max_servers"] == 8


@pytest.mark.parametrize("role", ["Member", "Operator", "Viewer"])
def test_only_administrators_see_the_licence(client, db_session, signing_key, role):
    login_as(client, db_session, role=role)
    assert client.get("/license").status_code == 403
    assert (
        client.put(
            "/license", json={"key": _key(signing_key)}, headers=csrf_headers(client)
        ).status_code
        == 403
    )


def test_an_organisation_administrator_cannot_manage_the_licence(client, db_session, signing_key):
    from app.db.models.organisation import Organisation

    organisation = Organisation(name="Customer Co", name_key="customer co")
    db_session.add(organisation)
    db_session.flush()
    user = make_user(db_session, role_names=("Administrator",))
    user.organisation_id = organisation.id
    db_session.flush()
    assert (
        client.post(
            "/auth/login", json={"username": user.username, "password": DEFAULT_TEST_PASSWORD}
        ).status_code
        == 200
    )
    assert client.get("/license").status_code == 403
