# Accounts and access

Healer can restart and stop the applications an organisation runs on, so the
account layer is deliberately stricter than "username and password".

## Roles

| Role | Can |
| --- | --- |
| Administrator | everything (`*`) |
| Operator | `view`, `deploy`, `scale`, `restart`, `stop`, `rollback`, `incidents` |
| Viewer | `view` |

Permission names used by routes: `view`, `deploy`, `scale`, `restart`, `stop`,
`rollback`, `incidents`, `approve`, `manage_approvals`, `view_audit`,
`manage_audit`, `manage_users`, `manage_servers`, `manage_db`,
`manage_notifications`, `manage_automation`, `manage_ai`.

## Two-step sign-in (TOTP)

Standard time-based codes (RFC 6238, SHA-1, 30-second steps, 6 digits), so any
authenticator app works. Implemented with the standard library — no new
dependency.

- **Enrolling is two steps:** `POST /auth/mfa/setup` returns the secret and an
  `otpauth://` URI; `POST /auth/mfa/enable` with a first valid code turns it on
  and returns eight single-use recovery codes, shown once.
- **Signing in is two steps:** `POST /auth/login` returns
  `{"mfa_required": true, "mfa_token": ...}` and **no session**. The token is a
  5-minute JWT that proves only that the password was right;
  `POST /auth/mfa/verify` trades it plus a code for the session cookies.
- **A code cannot be replayed.** The time step of the last accepted code is
  stored; an earlier or equal step is refused.
- **Guessing is bounded.** Five wrong codes lock the second factor for five
  minutes (HTTP 429).
- The shared secret is encrypted at rest with the platform's
  `SECRET_ENCRYPTION_KEY`; recovery codes are stored only as SHA-256 hashes.
- `MFA_REQUIRED_ROLES` (comma-separated, e.g. `Administrator,Operator`) makes a
  second factor compulsory: until those users enrol, every API call but the
  account pages answers 403 `mfa_setup_required`, and they may not turn it off
  themselves. An administrator can clear a lost second factor with
  `POST /users/{id}/mfa/reset`.

## Sign-in brute-force protection

Failures are counted per username in the database (so the count is shared by
every worker and survives a restart): eight wrong passwords within fifteen
minutes locks that username for ten minutes (HTTP 429 with `Retry-After`). The
count is kept for usernames that do not exist too, so the response never reveals
which usernames are real. A correct password clears it.

Failed attempts are committed deliberately, outside the request's own
transaction, so the audit entry and the counter survive the 401.

## API tokens for automation

A token acts as its owner but only within its scopes, so a CI job that deploys
cannot also stop servers or read the audit log.

- `POST /api-tokens {name, scopes[], expires_in_days}` — the raw token
  (`hlr_…`) is shown once; only its SHA-256 is stored.
- A scope must be a real permission **and** one the creator holds.
- Used as `Authorization: Bearer hlr_…`. Tokens cannot touch the account pages
  (passwords, second factor, tokens themselves) — those need a browser session.
- Revoke with `DELETE /api-tokens/{id}`; administrators see and revoke everyone's.
- CSRF checks do not apply to token requests: they carry no ambient browser
  credentials for a cross-site page to abuse.

## Tamper-evident audit log

Every audit entry stores the SHA-256 of its own content plus the hash of the
entry before it. Changing, deleting or inserting an entry breaks every hash after
it, and `GET /audit-log/verify` reports the first entry that does not match.

The chain is maintained in a SQLAlchemy `before_flush` hook, so every code path
that writes an audit entry is covered, and writers take a transaction-scoped
advisory lock so two requests cannot extend the chain from the same predecessor.
An authorized deletion through the dashboard re-links the remaining entries (and
records the deletion itself), so a legitimate clean-up does not read as tampering.

This makes tampering **evident, not impossible**: someone with write access to
the database could rewrite the whole chain. To close that gap, copy the head hash
somewhere the database administrator cannot write and compare it later.
