"""Every API route, called as each role, against what the Users page promises.

The Users page describes the roles as:

  Administrator: manages servers, applications and users
  Member:        manages servers and applications (no users or audit log)
  Operator:      deploy, scale, restart and roll back
  Viewer:        read-only

ROUTES below says which permission each route needs, and GRANTS says which
permissions each role holds. Every route is then called as every role. A
route a role may use must not answer "insufficient permissions"; a route it
may not use must. test_every_route_is_classified fails when a route is added
without being placed in ROUTES, SELF_SERVICE or PUBLIC, so nothing slips
past this audit unclassified.
"""

import re
import uuid

import pytest
from fastapi.routing import APIRoute, APIWebSocketRoute

from app.db.models.enums import AgentCommandType
from app.domain.command_permissions import COMMAND_TYPE_PERMISSIONS
from app.domain.permissions import ROLE_PERMISSIONS
from app.main import app
from app.services import user_service
from tests.support.auth import login_as
from tests.support.csrf import csrf_headers

ROLES = ("Administrator", "Member", "Operator", "Viewer")

# What each role holds, written from the role descriptions above. Each role
# holds everything the role below it holds: Viewer < Operator < Member <
# Administrator. Operator runs existing applications but does not create or
# edit them or their secrets. None means every permission.
GRANTS: dict[str, set[str] | None] = {
    "Administrator": None,
    "Member": {
        "view",
        "deploy",
        "scale",
        "restart",
        "stop",
        "rollback",
        "manage_servers",
        "manage_applications",
    },
    "Operator": {"view", "deploy", "scale", "restart", "stop", "rollback"},
    "Viewer": {"view"},
}

# (method, path, permission the route must demand)
ROUTES: list[tuple[str, str, str]] = [
    # servers: Member and Administrator manage them, everyone reads them
    ("GET", "/servers", "view"),
    ("GET", "/servers/control-plane-address", "view"),
    ("GET", "/servers/{server_id}", "view"),
    ("POST", "/servers", "manage_servers"),
    ("POST", "/servers/{server_id}/enrollment-tokens", "manage_servers"),
    ("GET", "/servers/{server_id}/enrollment-tokens", "manage_servers"),
    ("DELETE", "/servers/{server_id}/enrollment-tokens/{token_id}", "manage_servers"),
    ("POST", "/servers/{server_id}/agent/revoke", "manage_servers"),
    ("GET", "/servers/{server_id}/metrics", "view"),
    ("GET", "/metrics/servers", "view"),
    # applications
    ("GET", "/applications", "view"),
    ("GET", "/applications/{application_id}", "view"),
    ("POST", "/applications/parse-yaml", "view"),
    ("POST", "/applications/{application_id}/validate", "view"),
    ("POST", "/applications", "manage_applications"),
    ("PATCH", "/applications/{application_id}", "manage_applications"),
    ("POST", "/applications/analyze", "manage_applications"),
    ("POST", "/applications/{application_id}/deploy", "deploy"),
    ("POST", "/applications/{application_id}/releases", "deploy"),
    ("GET", "/applications/{application_id}/releases", "view"),
    ("POST", "/applications/{application_id}/rollback", "rollback"),
    ("POST", "/applications/{application_id}/scale", "scale"),
    ("GET", "/applications/{application_id}/instances", "view"),
    ("POST", "/applications/{application_id}/instances/{instance_id}/restart", "restart"),
    ("POST", "/applications/{application_id}/instances/{instance_id}/stop", "stop"),
    ("POST", "/applications/{application_id}/gateway/sync", "deploy"),
    ("GET", "/applications/{application_id}/secrets", "view"),
    ("POST", "/applications/{application_id}/secrets", "manage_applications"),
    ("POST", "/applications/{application_id}/secrets/generate", "manage_applications"),
    ("PUT", "/applications/{application_id}/source/token", "manage_applications"),
    ("DELETE", "/applications/{application_id}/source/token", "manage_applications"),
    ("POST", "/applications/{application_id}/secrets/import-env", "manage_applications"),
    ("DELETE", "/applications/{application_id}/secrets/{key}", "manage_applications"),
    # application logs are part of reading an application (not the audit log)
    ("GET", "/applications/{application_id}/log-sources", "view"),
    ("GET", "/applications/{application_id}/instances/{instance_id}/logs", "view"),
    ("GET", "/applications/{application_id}/instances/{instance_id}/logs/stream", "view"),
    # deployments
    ("GET", "/deployments", "view"),
    ("GET", "/deployments/stats", "view"),
    ("GET", "/deployments/{deployment_id}", "view"),
    ("POST", "/deployments/{deployment_id}/actions/deploy", "deploy"),
    # reports
    ("GET", "/reports/summary", "view"),
    ("GET", "/reports/availability", "view"),
    ("GET", "/reports/capacity", "view"),
    ("GET", "/reports/costs", "view"),
    ("PUT", "/reports/costs/servers/{server_id}", "manage_servers"),
    # agent command history
    ("GET", "/agents/{agent_id}/commands", "view"),
    ("GET", "/agents/{agent_id}/commands/{command_id}", "view"),
    # users: Administrator only
    ("GET", "/users", "manage_users"),
    ("GET", "/users/roles", "manage_users"),
    ("POST", "/users", "manage_users"),
    ("PATCH", "/users/{user_id}/roles", "manage_users"),
    ("POST", "/users/{user_id}/deactivate", "manage_users"),
    ("POST", "/users/{user_id}/activate", "manage_users"),
    ("POST", "/users/{user_id}/mfa/reset", "manage_users"),
    # audit log: Administrator only
    ("GET", "/audit-log", "view_audit"),
    ("GET", "/audit-log/verify", "view_audit"),
    ("POST", "/audit-log/count", "manage_audit"),
    ("POST", "/audit-log/delete", "manage_audit"),
    ("DELETE", "/audit-log/{entry_id}", "manage_audit"),
    # database browser: Administrator only
    ("GET", "/admin/db/tables", "manage_db"),
    ("GET", "/admin/db/tables/{table_name}/rows", "manage_db"),
    ("GET", "/admin/db/tables/{table_name}/rows/{row_id}", "manage_db"),
    ("PATCH", "/admin/db/tables/{table_name}/rows/{row_id}", "manage_db"),
    ("DELETE", "/admin/db/tables/{table_name}/rows/{row_id}", "manage_db"),
    # licence (platform staff only)
    ("GET", "/license", "manage_license"),
    ("PUT", "/license", "manage_license"),
    ("DELETE", "/license", "manage_license"),
]

# Raw agent commands (POST /agents/{agent_id}/commands), by command type. A
# raw command carries a payload the caller writes, so any command whose
# payload names a path or a program on the server needs more than "view":
# validate_app runs `<python_executable> --version` and stats paths;
# collect_logs reads `<log_dir>/<service_name>.{out,err}.log` or any
# container's logs. Viewers still get validation and logs through the
# application routes, which build those payloads from the saved application.
COMMANDS: dict[AgentCommandType, str] = {
    AgentCommandType.INSPECT_HOST: "view",
    AgentCommandType.INSPECT_INSTANCE: "view",
    AgentCommandType.COLLECT_METRICS: "view",
    AgentCommandType.VALIDATE_APP: "deploy",
    AgentCommandType.COLLECT_LOGS: "deploy",
    AgentCommandType.ANALYZE_APP: "manage_applications",
    AgentCommandType.DEPLOY_RELEASE: "deploy",
    AgentCommandType.UPDATE_PROXY: "deploy",
    AgentCommandType.START_INSTANCE: "scale",
    AgentCommandType.STOP_INSTANCE: "stop",
    AgentCommandType.RESTART_INSTANCE: "restart",
    # check_health sends a GET to any local port and path in the payload.
    AgentCommandType.CHECK_HEALTH: "deploy",
}

# Any signed-in user, whatever their role: their own account and notifications.
SELF_SERVICE = {
    ("GET", "/auth/me"),
    ("POST", "/auth/change-password"),
    ("GET", "/auth/mfa/status"),
    ("POST", "/auth/mfa/setup"),
    ("POST", "/auth/mfa/enable"),
    ("POST", "/auth/mfa/disable"),
    ("POST", "/auth/mfa/recovery-codes"),
    ("GET", "/notifications"),
    ("GET", "/notifications/stats"),
    ("POST", "/notifications/{notification_id}/read"),
}

# No user session: sign-in, health, agent install/enrol and the agent socket.
PUBLIC = {
    ("GET", "/"),
    ("GET", "/health"),
    ("POST", "/auth/register"),
    ("POST", "/auth/login"),
    ("POST", "/auth/mfa/verify"),
    ("POST", "/auth/refresh"),
    ("POST", "/auth/logout"),
    ("GET", "/install/agent.ps1"),
    ("GET", "/install/agent.sh"),
    ("GET", "/install/agent-binary/{os_name}"),
    ("POST", "/agents/enroll"),
    ("WS", "/ws/agent"),
    ("POST", "/agents/{agent_id}/commands"),  # checked per command type below
}

DENIED = "insufficient permissions"


def _holds(role: str, permission: str) -> bool:
    grants = GRANTS[role]
    return grants is None or permission in grants


def _fill(path: str) -> str:
    """Puts a value in every {placeholder}. Ids are fresh UUIDs, so an
    allowed request ends in 404/422, never in a change to real data."""

    def value(match: re.Match) -> str:
        name = match.group(1)
        if name == "key":
            return "SOME_KEY"
        if name == "table_name":
            return "notifications"
        return str(uuid.uuid4())

    return re.sub(r"\{(\w+)\}", value, path)


def _call(client, method: str, path: str, body: dict | None = None):
    kwargs = {"headers": csrf_headers(client)}
    if method in ("POST", "PUT", "PATCH"):
        kwargs["json"] = {} if body is None else body
    return client.request(method, path, **kwargs)


def _denied(response) -> bool:
    if response.status_code != 403:
        return False
    try:
        return response.json().get("detail") == DENIED
    except ValueError:
        return False


def test_each_role_holds_everything_the_role_below_it_holds():
    order = ["Viewer", "Operator", "Member"]
    for lower, higher in zip(order, order[1:]):
        assert GRANTS[lower] < GRANTS[higher], (lower, higher)
    assert GRANTS["Administrator"] is None


def test_the_permission_table_matches_the_role_descriptions():
    for role in ROLES:
        granted = ROLE_PERMISSIONS[role]
        expected = GRANTS[role]
        if expected is None:
            assert granted == {"*"}, role
        else:
            assert granted == expected, role
    assert set(ROLE_PERMISSIONS) == set(ROLES)


def test_every_command_type_is_classified():
    assert set(COMMANDS) == set(AgentCommandType)
    assert dict(COMMAND_TYPE_PERMISSIONS) == {t: COMMANDS[t] for t in COMMAND_TYPE_PERMISSIONS}


def test_every_route_is_classified():
    registered = set()
    for route in app.routes:
        if isinstance(route, APIWebSocketRoute):
            registered.add(("WS", route.path))
        elif isinstance(route, APIRoute):
            for method in route.methods - {"HEAD", "OPTIONS"}:
                registered.add((method, route.path))
    registered -= {("GET", "/openapi.json"), ("GET", "/docs"), ("GET", "/redoc")}
    registered = {r for r in registered if not r[1].startswith("/docs")}

    classified = {(m, p) for m, p, _ in ROUTES} | SELF_SERVICE | PUBLIC
    assert registered - classified == set(), "routes not classified in this test"
    assert classified - registered == set(), "classified routes that no longer exist"


@pytest.mark.parametrize("role", ROLES)
def test_each_route_lets_in_exactly_the_roles_that_hold_its_permission(client, db_session, role):
    login_as(client, db_session, role=role)
    wrong = []
    for method, path, permission in ROUTES:
        response = _call(client, method, _fill(path))
        if _holds(role, permission) == _denied(response):
            expected = "allowed" if _holds(role, permission) else "denied"
            wrong.append(
                f"{method} {path} needs {permission}: expected {expected}, "
                f"got {response.status_code} {response.text[:120]}"
            )
    assert wrong == [], f"{role}:\n" + "\n".join(wrong)


@pytest.mark.parametrize("role", ROLES)
def test_each_raw_agent_command_needs_its_permission(client, db_session, role):
    login_as(client, db_session, role=role)
    wrong = []
    for command_type, permission in COMMANDS.items():
        response = _call(
            client, "POST", f"/agents/{uuid.uuid4()}/commands", {"type": command_type.value}
        )
        if _holds(role, permission) == _denied(response):
            expected = "allowed" if _holds(role, permission) else "denied"
            wrong.append(
                f"{command_type.value} needs {permission}: expected {expected}, "
                f"got {response.status_code}"
            )
    assert wrong == [], f"{role}:\n" + "\n".join(wrong)


@pytest.mark.parametrize("role", ROLES)
def test_self_service_routes_are_open_to_every_role(client, db_session, role):
    login_as(client, db_session, role=role)
    for method, path in SELF_SERVICE:
        response = _call(client, method, _fill(path))
        assert not _denied(response), f"{role}: {method} {path} -> {response.status_code}"


def test_a_demoted_administrator_loses_administrator_rights_at_once(client, db_session):
    user = login_as(client, db_session, role="Administrator")
    assert client.get("/users").status_code == 200

    user_service.set_user_roles(db_session, user, ["Viewer"])

    # Same session cookie, no re-login: the new role must apply immediately,
    # not when the 15-minute access token next refreshes.
    assert _denied(client.get("/users"))
    assert client.get("/auth/me").json()["roles"] == ["Viewer"]


def test_a_promoted_viewer_gains_the_new_rights_at_once(client, db_session):
    user = login_as(client, db_session, role="Viewer")
    assert _denied(client.get("/users"))

    user_service.set_user_roles(db_session, user, ["Administrator"])

    assert client.get("/users").status_code == 200
