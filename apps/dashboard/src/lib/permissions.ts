// Mirrors services/control-plane/app/domain/permissions.py's role -> permission
// matrix, so the dashboard can hide destructive/administrative actions from
// users who don't hold them — a UX courtesy only. The Control Plane API is
// the actual enforcement point; every mutating request is re-checked there
// regardless of what this file decides to show or hide.
//
// Permission names: view, deploy, scale, restart, stop, rollback (Operator),
// plus manage_servers and manage_applications (Member), plus manage_users,
// manage_db, view_audit, manage_audit and manage_license — all covered by
// Administrator's "*".
// Each role holds everything the role below it holds:
// Viewer < Operator < Member < Administrator.
const OPERATOR = ["view", "deploy", "scale", "restart", "stop", "rollback"];

const ROLE_PERMISSIONS: Record<string, Set<string> | "*"> = {
  Administrator: "*",
  // Runs existing applications; cannot create or edit them or their secrets.
  Operator: new Set(OPERATOR),
  // Worker inside a customer organisation: manages servers and applications,
  // but has no users, audit-log or database access.
  Member: new Set([...OPERATOR, "manage_servers", "manage_applications"]),
  Viewer: new Set(["view"]),
};

// Held by platform staff only: the database browser, audit-log deletion and
// the licence span every organisation, so a customer's Administrator never
// gets them.
const PLATFORM_ONLY = new Set(["manage_db", "manage_audit", "manage_license"]);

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
