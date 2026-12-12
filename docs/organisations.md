# Organisations (customers)

Uptend separates customers from the platform operator.

## Who is who

| | Platform (operator) | Customer organisation |
|---|---|---|
| How the account is made | `make bootstrap-admin` / created by another platform admin | Public **Sign up**: username, email, password and organisation name |
| `users.organisation_id` | `NULL` | the organisation's id |
| Sees | every organisation's data | only its own organisation |
| Database page | yes | never (API returns 403, menu item hidden) |
| Audit log | everything, can delete, can verify the chain | only its own organisation's entries, read only |
| Users page | every account, with organisation | only its own organisation's users |

Existing accounts and data from before this feature have no organisation, so
they stay platform-owned and visible to platform admins.

## Sign-up and sign-in

`POST /auth/register` creates an organisation and its first user, an
**Administrator of that organisation only**, and signs them in. Afterwards
they sign in with their **email or username** plus password
(`POST /auth/login` accepts either).

## Roles inside an organisation

Customer administrators add users from **Users > Add user** and pick a role:

* **Administrator**: manage servers, applications and users of the organisation.
* **Viewer**: read-only view of the organisation's data. Cannot see the Users
  page or the audit log.

Operator exists for platform staff and is not offered to customers. The admin
shares the new user's username (or email) and the password they set.

## What is isolated

Servers, applications, deployments, releases, instances, logs, secrets, metrics,
reports, agents, notifications, users and audit entries. A customer asking for
another organisation's record gets the same `404` as for a record that does not
exist. An application cannot target another organisation's server, and the
folder-analysis endpoint refuses other organisations' servers.

Enforcement lives in `app/api/tenancy.py` (per-record guards attached to each
router) and in the list queries; see `tests/test_tenancy.py`.

## Limits worth knowing

* Sign-up is open to anyone who can reach the dashboard. Put the dashboard
  behind your network controls if that is not what you want.
* Instance ports are allocated per server and each server belongs to one
  organisation, so customers cannot collide on ports.
* Two-step sign-in is optional for customers and still enforced for platform staff.
