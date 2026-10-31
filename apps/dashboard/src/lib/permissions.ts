// Mirrors services/control-plane/app/domain/permissions.py's role -> permission
// matrix, so the dashboard can hide destructive/administrative actions from
// users who don't hold them — a UX courtesy only. The Control Plane API is
// the actual enforcement point; every mutating request is re-checked there
// regardless of what this file decides to show or hide.
//
// Permission names: view, deploy, scale, restart, stop, rollback (Operator)
// plus the administrator-only manage_users, manage_servers, manage_db and
// view_audit — all covered by Administrator's "*".
const ROLE_PERMISSIONS: Record<string, Set<string> | "*"> = {
  Administrator: "*",
  Operator: new Set(["view", "deploy", "scale", "restart", "stop", "rollback"]),
  // Worker inside a customer organisation: runs servers and applications, but
  // has no users, audit-log or database access.
  Member: new Set(["view", "deploy", "scale", "restart", "stop", "rollback", "manage_servers"]),
  Viewer: new Set(["view"]),
};

// Held by platform staff only: the database browser and audit-log deletion
// span every organisation, so a customer's Administrator never gets them.
const PLATFORM_ONLY = new Set(["manage_db", "manage_audit"]);

export function hasPermission(
  roles: string[],
  permission: string,
  isPlatform: boolean = true,
): boolean {
  if (!isPlatform && PLATFORM_ONLY.has(permission)) return false;
  for (const role of roles) {
    const granted = ROLE_PERMISSIONS[role];
    if (granted === "*") return true;
    if (granted?.has(permission)) return true;
  }
  return false;
}

export function isAdministrator(roles: string[]): boolean {
  return roles.includes("Administrator");
}
