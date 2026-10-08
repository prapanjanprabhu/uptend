"""V1 role -> permission matrix.

Administrator: full V1 access ("*").
Operator: deploy/scale/restart/stop/rollback/view and incident handling — no user/security admin.
Viewer: read-only.
"""

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "Administrator": {"*"},
    "Operator": {"view", "deploy", "scale", "restart", "stop", "rollback", "incidents"},
    "Viewer": {"view"},
}


# Every permission name a route can require. API-token scopes must come from here.
KNOWN_PERMISSIONS: frozenset[str] = frozenset(
    {
        "view",
        "deploy",
        "scale",
        "restart",
        "stop",
        "rollback",
        "incidents",
        "view_audit",
        "manage_audit",
        "manage_users",
        "manage_servers",
        "manage_db",
        "approve",
        "manage_approvals",
        "manage_notifications",
        "manage_automation",
        "manage_ai",
    }
)


def has_permission(roles: set[str], permission: str) -> bool:
    for role in roles:
        granted = ROLE_PERMISSIONS.get(role, set())
        if "*" in granted or permission in granted:
            return True
    return False
