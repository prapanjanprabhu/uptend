# Uptend V1 — Authentication, Roles, Audit

## Sessions

- **Access token**: a short-lived (15 min default) JWT, HMAC-signed with
  `CONTROL_PLANE_SECRET_KEY`, carried in the `uptend_access` cookie
  (HttpOnly, `Secure` per `COOKIE_SECURE`, `SameSite=Lax`). Stateless — not
  individually revocable, but expires quickly, so revocation happens at the
  refresh boundary.
- **Refresh session**: a random opaque token (only its SHA-256 hash is
  stored, in `refresh_sessions`), carried in the `uptend_refresh` cookie
  (HttpOnly, scoped to `/auth`), default 14-day TTL. Fully revocable — the
  DB row is the source of truth.
- **Rotation**: every `POST /auth/refresh` revokes the presented refresh
  token and issues a new one (`app/services/auth_service.rotate_refresh_session`).
  Presenting an already-revoked token is treated as a possible theft/replay
  and revokes every active session for that user, forcing re-login
  everywhere — see `tests/test_auth.py::test_refresh_rotates_tokens_and_rejects_replay_of_the_old_one`.
- **Logout**: revokes the current refresh session and clears all three
  cookies (`app/api/routes/auth.py::logout`).

## CSRF

The `uptend_csrf` cookie is deliberately **not** HttpOnly — same-origin JS
(the dashboard) reads it and echoes it back as the `X-CSRF-Token` header on
every mutating request; a cross-site page can trigger a cookie-bearing
request but can't read the cookie to produce a matching header
(`app/api/deps.py::verify_csrf`). Applied to `/auth/refresh`, `/auth/logout`,
and any route that mutates state on the strength of the auth cookies (e.g.
`POST /deployments/{id}/actions/deploy`). `/auth/login` is exempt — it
requires the actual password, so there's no cookie-based session yet to
forge.

## Roles and permissions

Seeded by migration `0003_seed_default_roles` (see
[`docs/data-model.md`](data-model.md)): **Administrator**, **Operator**,
**Viewer**; migration `0028_member_role` adds **Member**. The permission
matrix lives in
[`app/domain/permissions.py`](../services/control-plane/app/domain/permissions.py):

| Role | Permissions |
|---|---|
| Administrator | everything (`"*"`) |
| Member | Operator's, plus `manage_servers` and `manage_applications` (create and edit applications and their secrets) — no users, audit log or database browser |
| Operator | `view`, `deploy`, `scale`, `restart`, `stop`, `rollback` of existing applications — cannot create or edit applications or secrets, manage servers or users |
| Viewer | `view` only |

Each role holds everything the role below it holds: Viewer < Operator <
Member < Administrator.

An organisation's administrators can hand out Administrator, Member or
Viewer; Operator is for platform staff only. `manage_db` and `manage_audit`
(the database browser, deleting audit entries) are platform-only whatever
the role.

Routes declare what they need with `Depends(require_permission("deploy"))`
etc. (`app/api/deps.py`); a request without the right permission gets `403`,
one without a valid session gets `401`. The user's roles are read from the
database on every request, not from the access token, so a role change
applies to their next request. `tests/test_role_matrix.py` calls every
route as every role and fails if a new route isn't classified there. Dependency order matters here:
auth is resolved before CSRF, so an unauthenticated request reliably gets
`401` rather than a `403` CSRF mismatch that would be true but misleading.

## Bootstrap

The first Administrator account can't be created through the API (there's
no user yet to authorize it), so it's a CLI command instead:

```bash
make bootstrap-admin   # reads UPTEND_BOOTSTRAP_ADMIN_USERNAME / _PASSWORD from .env
# or
cd services/control-plane && python -m app.cli.bootstrap_admin --username admin --password '...'
```

Idempotent — does nothing if that username already exists. Requires
`alembic upgrade head` to have run first (the Administrator role must
already be seeded).

## Audit logging

Every login attempt (success and failure), logout, and permission-gated
mutation writes an `AuditLog` row (`app/services/audit_service.py`) — see
`docs/data-model.md` for the table shape. **Never** log a password, token,
or secret value: failed-login entries record only `{"reason":
"invalid_credentials"}`, never the attempted password; the bootstrap CLI
prints the new admin's username, never its password. `tests/test_auth.py::test_login_records_audit_entries_without_leaking_the_password`
asserts this directly.

## Dashboard

- `src/app/login/page.tsx` — username/password form, posts to the Control
  Plane with `credentials: "include"`.
- `src/middleware.ts` — runs server-side on every request; forwards the
  incoming cookie header to `GET /auth/me` and redirects to `/login` if it
  isn't `200`.
- `src/app/(dashboard)/layout.tsx` — a second, defense-in-depth auth check
  (same `/auth/me` call) wrapping every page under the `(dashboard)` route
  group; renders the sidebar with the current user's username/roles and a
  logout button.
- `src/components/LogoutButton.tsx` — reads the CSRF cookie
  (`src/lib/csrf.ts`) and calls `POST /auth/logout`.

Two different Control Plane URLs are used on purpose
(`src/lib/config.ts`): `NEXT_PUBLIC_CONTROL_PLANE_URL` for the browser
(`http://localhost:18081`), and `CONTROL_PLANE_INTERNAL_URL` for the
dashboard's own server-side code (`http://control-plane:18081`, the Compose
service hostname) — inside Docker, "localhost" from the dashboard
container's perspective is the dashboard container itself, not the Control
Plane.
