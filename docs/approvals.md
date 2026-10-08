# Approvals

Some actions change what every user of an application sees. An approval policy
makes those wait for a second person.

## Policies

A policy says that one action needs approval. `action` is one of `deploy`,
`release`, `rollback`, `scale`, `restart`, `stop`, `rolling_restart`. A policy
with no `application_id` is the default for every application; a policy for one
application overrides it. `expires_minutes` (default 120) is how long a request
waits before it expires undecided.

`allow_self_approval` exists for the single-administrator case. It is off by
default, and the warning in the dashboard says plainly that it removes the
second pair of eyes.

Managing policies needs `manage_approvals` (Administrator).

## What happens when a policy applies

`POST /applications/{id}/deploy` (and the other action endpoints) answer **202**
with `{"approval_required": true, "approval_id": ..., "message": ...}` and
**nothing runs**. The dashboard shows the message and a link to the request.

On approval the Control Plane runs the action itself, through the same
`app/services/operations.py` functions the HTTP routes use — so the lock,
audit entry and background work are identical to a direct request. The action
runs as the person who asked for it; the approver is recorded on the request.

If the action cannot be started (another deploy holds the lock, the agent is
gone), the request is marked `failed` with the reason instead of silently
disappearing.

## Proposals from automation

Automation never acts on its own:

- **Recovery.** With `recovery.rollback: propose`, a self-healing run that gives
  up files a rollback request pointing at the newest earlier release that is
  still built and on disk. Only one such request waits at a time.
- **The AI assistant.** A suggestion becomes a request only when a person presses
  the button, and Healer — not the model — chooses the parameters.
- **Scheduled jobs.** A job whose action is covered by a policy files a request
  and ends with status `waiting_approval`.

These always wait for a person, whatever the policy says, because nobody asked
for them.

## Deciding

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/approvals?status=&limit=&offset=` | `view` |
| GET | `/approvals/pending-count` | `view` |
| GET | `/approvals/{id}` | `view` |
| POST | `/approvals/{id}/approve` | `approve` |
| POST | `/approvals/{id}/reject` | `approve` |
| POST | `/approvals/{id}/cancel` | the requester |
| GET/PUT/DELETE | `/approvals/policies[...]` | `view` / `manage_approvals` |

Rules enforced in `approval_service`:

- A request can only be decided once (the row is locked while deciding).
- You cannot approve your own request unless the policy allows it. Rejecting your
  own is always allowed — that is withdrawing it.
- An expired request cannot be approved; expiry is applied lazily on read and on
  decision.
- The decision is committed **before** the action starts, so a crash mid-action
  can never leave a request that looks undecided.

Every step is in the audit log: `approval.requested`, `approval.approved`,
`approval.rejected`, `approval.expired`, `approval.cancelled`,
`approval.policy_set`, `approval.policy_deleted`.
