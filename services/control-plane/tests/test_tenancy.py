"""Customer organisations: sign-up, sign-in by email, and strict data isolation.

Each customer organisation sees only its own servers, applications,
deployments, users and audit entries. Platform staff (users with no
organisation) see everything. Customers never see the database browser, and
only an organisation's administrators see its users and audit log.
"""

import uuid

import pytest

from tests.support.auth import login_as
from tests.support.csrf import csrf_headers

PASSWORD = "Sup3r-secret-pass"

APP_CONFIG = {
    "version": 1,
    "name": "Tenant App",
    "adapter": "windows-waitress-service",
    "source": {"type": "folder", "location": "C:\\UptendTest\\erp"},
    "windows": {
        "python_executable": "C:\\Python\\python.exe",
        "wsgi_module": "erp.wsgi",
        "settings_module": "erp.settings",
    },
    "health": {"path": "/health/"},
    "ports": {"start": 9600, "end": 9605},
    "secrets": [],
}


def _register(client, org: str | None = None):
    tag = uuid.uuid4().hex[:8]
    payload = {
        "username": f"user{tag}",
        "email": f"user{tag}@example.com",
        "password": PASSWORD,
        "organisation_name": org or f"Org {tag}",
    }
    response = client.post("/auth/register", json=payload)
    assert response.status_code == 201, response.text
    return payload


def _login(client, who: str, password: str = PASSWORD):
    response = client.post("/auth/login", json={"username": who, "password": password})
    assert response.status_code == 200, response.text
    return response


def _create_server(client, name="srv") -> dict:
    response = client.post(
        "/servers",
        json={
            "name": name,
            "hostname": f"h{uuid.uuid4().hex[:8]}.example.internal",
            "os": "windows",
        },
        headers=csrf_headers(client),
    )
    assert response.status_code == 201, response.text
    return response.json()


def _create_app(client, server_id: str, name: str) -> dict:
    config = {**APP_CONFIG, "name": name, "server_id": server_id}
    response = client.post("/applications", json=config, headers=csrf_headers(client))
    assert response.status_code == 201, response.text
    return response.json()


# ---- sign-up and sign-in ----------------------------------------------------


def test_signup_creates_an_organisation_admin_and_signs_in(client):
    who = _register(client)
    me = client.get("/auth/me").json()
    assert me["username"] == who["username"]
    assert me["roles"] == ["Administrator"]
    assert me["organisation_name"] == who["organisation_name"]
    assert me["is_platform"] is False
    assert me["mfa_setup_required"] is False  # customers are not forced into 2SV


def test_sign_in_works_with_the_email_address(client):
    who = _register(client)
    client.post("/auth/logout", headers=csrf_headers(client))
    response = _login(client, who["email"])
    assert response.json()["username"] == who["username"]


def test_signup_rejects_duplicates_and_weak_input(client):
    who = _register(client)
    base = {**who, "password": PASSWORD}
    for change in (
        {
            "username": who["username"].upper(),
            "email": "other@example.com",
            "organisation_name": "Another",
        },
        {"username": "someoneelse", "organisation_name": "Another"},  # email taken
        {"username": "someoneelse", "email": "else@example.com"},  # organisation taken
    ):
        assert client.post("/auth/register", json={**base, **change}).status_code == 409
    assert client.post("/auth/register", json={**base, "password": "short"}).status_code == 422
    assert client.post("/auth/register", json={**base, "email": "not-an-email"}).status_code == 422


def test_a_solo_developer_gets_a_personal_workspace_without_naming_one(client):
    tag = uuid.uuid4().hex[:8]
    response = client.post(
        "/auth/register",
        json={
            "username": f"solo-{tag}",
            "email": f"solo-{tag}@example.com",
            "password": PASSWORD,
            "account_type": "solo",
        },
    )
    assert response.status_code == 201, response.text
    me = client.get("/auth/me").json()
    assert me["organisation_name"] == f"solo-{tag}'s workspace"
    assert me["roles"] == ["Administrator"]


def test_a_personal_workspace_name_already_taken_gets_a_number(client):
    tag = uuid.uuid4().hex[:8]
    _register(client, org=f"dev-{tag}'s workspace")
    client.post("/auth/logout", headers=csrf_headers(client))
    response = client.post(
        "/auth/register",
        json={
            "username": f"dev-{tag}",
            "email": f"dev-{tag}@example.com",
            "password": PASSWORD,
            "account_type": "solo",
        },
    )
    assert response.status_code == 201, response.text
    assert client.get("/auth/me").json()["organisation_name"] == f"dev-{tag}'s workspace 2"


def test_an_organisation_sign_up_still_needs_its_name(client):
    tag = uuid.uuid4().hex[:8]
    payload = {
        "username": f"team-{tag}",
        "email": f"team-{tag}@example.com",
        "password": PASSWORD,
        "account_type": "organisation",
    }
    assert client.post("/auth/register", json=payload).status_code == 422
    payload["organisation_name"] = " "
    assert client.post("/auth/register", json=payload).status_code == 422


# ---- isolation --------------------------------------------------------------


def test_organisations_only_see_their_own_servers_and_applications(client, db_session):
    a = _register(client)
    server_a = _create_server(client, "a-server")
    app_a = _create_app(client, server_a["id"], "a-app")

    b = _register(client)
    server_b = _create_server(client, "b-server")

    assert [s["id"] for s in client.get("/servers").json()] == [server_b["id"]]
    assert client.get("/applications").json() == []
    assert client.get("/deployments").json() == []
    assert client.get("/deployments/stats").json()["total"] == 0
    assert [m["server_id"] for m in client.get("/metrics/servers").json()] == [server_b["id"]]
    assert client.get("/notifications/stats").json() == {"total": 0, "unread": 0}
    assert client.get(f"/servers/{server_a['id']}").status_code == 404
    assert client.get(f"/servers/{server_a['id']}/metrics").status_code == 404
    assert client.get(f"/applications/{app_a['id']}").status_code == 404
    assert client.get(f"/applications/{app_a['id']}/instances").status_code == 404
    assert (
        client.post(f"/applications/{app_a['id']}/deploy", headers=csrf_headers(client)).status_code
        == 404
    )

    _login(client, a["username"])
    assert [s["id"] for s in client.get("/servers").json()] == [server_a["id"]]
    assert [x["id"] for x in client.get("/applications").json()] == [app_a["id"]]


def test_an_application_cannot_target_another_organisations_server(client):
    _register(client)
    server_a = _create_server(client)
    _register(client)
    config = {**APP_CONFIG, "name": "Sneaky", "server_id": server_a["id"]}
    response = client.post("/applications", json=config, headers=csrf_headers(client))
    assert response.status_code == 422


def test_analyze_refuses_another_organisations_server(client):
    _register(client)
    server_a = _create_server(client)
    _register(client)
    response = client.post(
        "/applications/analyze",
        json={"server_id": server_a["id"], "path": "C:\\x"},
        headers=csrf_headers(client),
    )
    assert response.status_code == 404


def test_platform_admin_sees_every_organisation(client, db_session):
    _register(client)
    server_a = _create_server(client)
    _register(client)
    server_b = _create_server(client)

    login_as(client, db_session, role="Administrator", username=f"root-{uuid.uuid4().hex[:6]}")
    seen = {s["id"] for s in client.get("/servers").json()}
    assert {server_a["id"], server_b["id"]} <= seen


# ---- database page and audit log -------------------------------------------


def test_customers_cannot_use_the_database_browser_or_delete_audit_entries(client):
    _register(client)
    assert client.get("/admin/db/tables").status_code == 403
    delete = client.post(
        "/audit-log/delete", json={"all": True, "confirm": True}, headers=csrf_headers(client)
    )
    assert delete.status_code == 403
    assert client.get("/audit-log/verify").status_code == 403


def test_platform_admin_can_use_the_database_browser(client, db_session):
    login_as(client, db_session, role="Administrator")
    assert client.get("/admin/db/tables").status_code == 200


def test_each_organisation_sees_only_its_own_audit_entries(client, db_session):
    a = _register(client)
    _create_server(client, "audited-by-a")
    entries_a = client.get("/audit-log?limit=500").json()
    assert any(e["action"] == "server.create" for e in entries_a)

    b = _register(client)
    entries_b = client.get("/audit-log?limit=500").json()
    assert all(e["action"] != "server.create" for e in entries_b)
    assert all(e["actor_username"] in (b["username"], None) for e in entries_b)

    _login(client, a["username"])
    assert any(e["action"] == "server.create" for e in client.get("/audit-log?limit=500").json())


# ---- users ------------------------------------------------------------------


def test_org_admin_manages_only_their_own_organisation_users(client):
    a = _register(client)
    b = _register(client)

    _login(client, a["username"])
    created = client.post(
        "/users",
        json={
            "username": f"viewer{uuid.uuid4().hex[:6]}",
            "email": f"v{uuid.uuid4().hex[:6]}@example.com",
            "password": PASSWORD,
            "roles": ["Viewer"],
        },
        headers=csrf_headers(client),
    )
    assert created.status_code == 201, created.text
    users = client.get("/users").json()
    assert {u["username"] for u in users} == {a["username"], created.json()["username"]}
    assert client.get("/users/roles").json() == ["Administrator", "Member", "Viewer"]

    # Operator is a platform-staff role, not something a customer can hand out.
    operator = client.post(
        "/users",
        json={"username": "opuser", "password": PASSWORD, "roles": ["Operator"]},
        headers=csrf_headers(client),
    )
    assert operator.status_code == 409

    # Another organisation's administrator cannot see or touch them.
    _login(client, b["username"])
    assert a["username"] not in {u["username"] for u in client.get("/users").json()}
    target = created.json()["id"]
    for action in ("deactivate", "activate", "mfa/reset"):
        assert (
            client.post(f"/users/{target}/{action}", headers=csrf_headers(client)).status_code
            == 404
        )


def test_org_viewer_sees_organisation_data_but_not_users_or_audit_log(client):
    admin = _register(client)
    server = _create_server(client, "shared")
    viewer_email = f"viewer{uuid.uuid4().hex[:6]}@example.com"
    created = client.post(
        "/users",
        json={
            "username": f"viewer{uuid.uuid4().hex[:6]}",
            "email": viewer_email,
            "password": PASSWORD,
            "roles": ["Viewer"],
        },
        headers=csrf_headers(client),
    )
    assert created.status_code == 201

    client.post("/auth/logout", headers=csrf_headers(client))
    _login(client, viewer_email)  # the shared username/email and password work
    assert [s["id"] for s in client.get("/servers").json()] == [server["id"]]
    assert client.get("/users").status_code == 403
    assert client.get("/audit-log").status_code == 403
    assert client.get("/admin/db/tables").status_code == 403
    # ...and a viewer cannot add servers.
    denied = client.post(
        "/servers",
        json={"name": "x", "hostname": f"x{uuid.uuid4().hex[:6]}.internal", "os": "linux"},
        headers=csrf_headers(client),
    )
    assert denied.status_code == 403
    assert admin["organisation_name"]


def test_org_member_is_a_worker_who_manages_servers_and_applications(client):
    admin = _register(client)
    member_mail = f"member{uuid.uuid4().hex[:6]}@example.com"
    created = client.post(
        "/users",
        json={
            "username": f"member{uuid.uuid4().hex[:6]}",
            "email": member_mail,
            "password": PASSWORD,
            "roles": ["Member"],
        },
        headers=csrf_headers(client),
    )
    assert created.status_code == 201, created.text
    assert created.json()["roles"] == ["Member"]

    client.post("/auth/logout", headers=csrf_headers(client))
    _login(client, member_mail)

    # Manages the organisation's servers and applications...
    server = _create_server(client, "member-server")
    app = _create_app(client, server["id"], "member-app")
    assert [s["id"] for s in client.get("/servers").json()] == [server["id"]]
    scale = client.post(
        f"/applications/{app['id']}/scale",
        json={"desired_replicas": 1},
        headers=csrf_headers(client),
    )
    assert scale.status_code != 403  # allowed to scale (it may fail later on a missing agent)
    # ...but cannot see users, the audit log or the database.
    assert client.get("/users").status_code == 403
    assert client.get("/audit-log").status_code == 403
    assert client.get("/admin/db/tables").status_code == 403
    # and the work they did belongs to the organisation, which its admin can see.
    _login(client, admin["username"])
    assert server["id"] in [s["id"] for s in client.get("/servers").json()]


def test_org_reports_count_only_the_organisations_own_deployments(client, db_session):
    from app.db.models.deployment import Deployment
    from app.db.models.enums import DeploymentStatus
    from tests.factories import make_application, make_release

    # A deployment that belongs to the platform, not to the new organisation.
    other_app = make_application(db_session)
    release = make_release(db_session, application=other_app)
    db_session.add(
        Deployment(
            application_id=other_app.id,
            release_id=release.id,
            status=DeploymentStatus.FAILED,
            instance_count=1,
            kind="deploy",
        )
    )
    db_session.flush()

    _register(client)
    summary = client.get("/reports/summary", params={"days": 7})
    assert summary.status_code == 200
    assert summary.json()["deployments"]["total"] == 0
    assert summary.json()["deployments"]["failed"] == 0


# ---- every route, with another organisation's ids ---------------------------

_GUARDED_IDS = ("application_id", "server_id", "agent_id", "deployment_id")


@pytest.mark.parametrize("role", ["Administrator", "Member", "Viewer"])
def test_every_route_answers_404_for_another_organisations_records(client, db_session, role):
    """A user of organisation B (Administrator, Member or Viewer) calls every
    API route that takes a server, application, agent or deployment id, using
    organisation A's ids.
    Each must answer 404, the same as for an id that does not exist, so new
    routes cannot quietly skip the tenant guard."""
    import re

    from fastapi.routing import APIRoute

    from app.db.models.application import Application
    from app.db.models.deployment import Deployment, DeploymentStatus
    from app.db.models.server import Server
    from app.main import app
    from tests.factories import make_agent, make_release

    _register(client)
    server_a = _create_server(client, "a-server")
    app_a = _create_app(client, server_a["id"], "a-app")
    application = db_session.get(Application, uuid.UUID(app_a["id"]))
    agent = make_agent(db_session, server=db_session.get(Server, uuid.UUID(server_a["id"])))
    release = make_release(db_session, application=application)
    deployment = Deployment(
        application_id=application.id,
        release_id=release.id,
        status=list(DeploymentStatus)[0],
        instance_count=1,
    )
    db_session.add(deployment)
    db_session.flush()
    ids_a = {
        "application_id": app_a["id"],
        "server_id": server_a["id"],
        "agent_id": str(agent.id),
        "deployment_id": str(deployment.id),
    }

    _register(client)  # signs in as organisation B's Administrator
    if role != "Administrator":
        user = {"username": f"{role.lower()}{uuid.uuid4().hex[:8]}", "password": PASSWORD}
        response = client.post(
            "/users", json={**user, "roles": [role]}, headers=csrf_headers(client)
        )
        assert response.status_code == 201, response.text
        _login(client, user["username"])
    checked, leaks = 0, []
    for route in app.routes:
        if not isinstance(route, APIRoute):
            continue
        params = re.findall(r"{(\w+)}", route.path)
        if not any(p in _GUARDED_IDS for p in params):
            continue
        path = route.path
        for param in params:
            path = path.replace(f"{{{param}}}", ids_a.get(param) or str(uuid.uuid4()))
        for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
            body = {} if method in {"POST", "PUT", "PATCH"} else None
            response = client.request(method, path, json=body, headers=csrf_headers(client))
            checked += 1
            if response.status_code != 404:
                leaks.append(f"{method} {route.path} -> {response.status_code}")
    assert checked > 30
    assert leaks == [], "routes that reached another organisation's records"
