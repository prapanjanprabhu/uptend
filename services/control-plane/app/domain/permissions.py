"""V1 role -> permission matrix.

Administrator: full V1 access ("*").
Operator: deploy/scale/restart/stop/rollback/view — no user/security admin.
Member: Operator plus adding servers; the worker role inside a customer organisation.
Viewer: read-only.
"""

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "Administrator": {"*"},
    "Operator": {"view", "deploy", "scale", "restart", "stop", "rollback"},
    # A worker in a customer organisation: runs the organisation's servers and
    # applications (add servers, deploy, scale, restart, roll back) but cannot
    # manage users, read the audit log or open the database browser.
    "Member": {"view", "deploy", "scale", "restart", "stop", "rollback", "manage_servers"},
    "Viewer": {"view"},
}


def has_permission(roles: set[str], permission: str) -> bool:
    for role in roles:
        granted = ROLE_PERMISSIONS.get(role, set())
        if "*" in granted or permission in granted:
            return True
    return False
