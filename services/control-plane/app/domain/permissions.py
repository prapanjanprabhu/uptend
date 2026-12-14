"""V1 role -> permission matrix.

Each role holds everything the role below it holds:
Viewer < Operator < Member < Administrator.

Administrator: full V1 access ("*").
Member: Operator plus managing servers and applications (create and edit
    applications and their secrets); the worker role inside a customer
    organisation.
Operator: deploy/scale/restart/stop/rollback/view of existing applications —
    cannot create or edit applications or their secrets, manage servers or
    users.
Viewer: read-only.
"""

OPERATOR_PERMISSIONS = {"view", "deploy", "scale", "restart", "stop", "rollback"}

ROLE_PERMISSIONS: dict[str, set[str]] = {
    "Administrator": {"*"},
    "Operator": set(OPERATOR_PERMISSIONS),
    # A worker in a customer organisation: runs the organisation's servers and
    # applications (add servers, create and edit applications and secrets,
    # deploy, scale, restart, roll back) but cannot manage users, read the
    # audit log or open the database browser.
    "Member": OPERATOR_PERMISSIONS | {"manage_servers", "manage_applications"},
    "Viewer": {"view"},
}


def has_permission(roles: set[str], permission: str) -> bool:
    for role in roles:
        granted = ROLE_PERMISSIONS.get(role, set())
        if "*" in granted or permission in granted:
            return True
    return False
