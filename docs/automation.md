# Scheduled jobs and notifications

## Scheduled jobs

A background loop wakes every 30 seconds, takes the jobs whose time has come
(`SELECT … FOR UPDATE SKIP LOCKED`), moves each job's `next_run_at` forward
**before** running it, and records the run. A slow job or a crash therefore never
runs the same slot twice.

Job types:

| Type | Does | Needs an application |
| --- | --- | --- |
| `backup_check` | Confirms a recent, large-enough, readable backup exists | no |
| `digest` | Sends the operations summary to the matching channels | no |
| `deploy` | Deploys the application | yes |
| `release` | Builds and switches to a new release | yes |
| `scale` | Sets the number of instances (e.g. fewer at night) | yes |
| `rolling_restart` | Restarts every instance one at a time | yes |

Schedules are five-field cron (`minute hour day-of-month month day-of-week`) with
`*`, ranges, lists, `*/n` steps and names (`mon`, `jan`), plus an IANA time zone.
Day-of-month and day-of-week follow classic cron: when both are restricted, either
matching is enough. `GET /automation/cron-preview` shows the next five run times
or the error, so a schedule is never saved blind.

A job that changes an application goes through the approval policies exactly like
a person's request: if a policy applies, the job files an approval request and
ends `waiting_approval`. A rolling restart restarts instances one at a time with a
pause, and stops at the first failure rather than taking the rest down with it.

Every run is recorded (status, message, who or what triggered it); the last 200
runs per job are kept. A failed run announces `job.failed`, which notification
rules can match.

`manage_automation` (Administrator) to change jobs; `view` to read them.

## Backup checks

Healer does not make your backups — it checks that whatever makes them is still
working. `backup_check` looks at a folder on the Control Plane host and reports a
problem when: the folder or a matching file is missing, the newest match is older
than `max_age_hours` (default 26), it is smaller than `min_size_mb`, or (with
`verify_contents`) it cannot be read back — `pg_restore --list` for a custom-format
dump, a full gzip integrity pass for `.gz`, and the `PostgreSQL database dump
complete` marker for plain `.sql`.

## Notification channels

Channels are **email** (SMTP with STARTTLS/SSL), **webhook** (optionally signed),
**Slack** and **Teams** (incoming webhooks). Connection details are encrypted at
rest and never returned by the API — a listing shows the host or a masked URL and
whether a password is set.

Rules decide what goes where: a shell-style event pattern (`incident.*`,
`approval.requested`, `*`), a minimum severity, and optionally one application.
Events available today:

`incident.opened`, `incident.escalated`, `incident.resolved`,
`approval.requested`, `approval.decided`, `approval.expired`, `job.failed`,
`job.succeeded`, `report.digest`.

### Why there is an outbox

Services announce events on an in-process bus; the notification subscriber writes
one row per matching channel **in the same transaction as the event**, and a
separate loop sends them with retries (30s, 2min, 10min, then given up after four
attempts). So a Slack outage or a hanging SMTP server can never slow down or roll
back self-healing, and an event raised while a channel was down is still
delivered afterwards. Sent and failed rows are pruned after 30 days.

A signed webhook carries `X-Healer-Signature: sha256=<HMAC of the exact body>`
so the receiver can verify it really came from Healer.

`manage_notifications` (Administrator) to change channels and rules.
