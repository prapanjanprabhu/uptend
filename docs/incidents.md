# Incidents

An incident is one service problem, from the first symptom to verified recovery.
It answers three questions after the fact: what broke, what the platform tried,
and how it ended.

## Where incidents come from

- **A failing instance.** When the health monitor crosses an application's
  `unhealthy_threshold`, `self_healing_service` opens an incident before it does
  anything else, then writes an event for each step it takes: taken out of
  routing, restart attempt *n*, restart failed, replaced by a new instance on
  another port, recovered, or gave up.
- **A failed deployment.** `transition_deployment` opens one when a deployment,
  blue-green switch or rollback ends in `failed`.

One unresolved incident exists per fingerprint (`instance_unhealthy:<instance id>`
or `deployment_failed:app:<id>`), so a flapping instance extends the incident it
already has instead of opening a new one every minute. A partial unique index
enforces that in the database, not just in code.

## How they close

- **By the platform.** A successful restart resolves it as `auto_recovered`; a
  healthy replacement resolves it as `replaced`. A successful deploy, blue-green
  switch or rollback resolves every open incident for that application as
  `redeployed` — the broken release is no longer what is serving.
- **By a person.** `POST /incidents/{id}/resolve` with a note, for the problems
  the platform could not fix itself.

Giving up never closes an incident. It raises the severity to `critical`, writes
why, notifies, and leaves it open for a person.

## The timeline

Every incident carries ordered events (`opened`, `removed_from_routing`,
`restart_attempted`, `restart_failed`, `replaced`, `escalated`, `acknowledged`,
`comment`, `resolved`, `approval_requested`, `approval_approved`,
`rollback_unavailable`, `ai_analysis`). Events written by a person carry their
user id; the platform's own events carry none. Nothing is ever edited or removed,
so the timeline is what actually happened in the order it happened.

## API

| Method | Path | Permission |
| --- | --- | --- |
| GET | `/incidents?status=active\|open\|acknowledged\|resolved&application_id=&severity=&date_from=&date_to=&limit=&offset=` | `view` |
| GET | `/incidents/{id}` (incident + timeline) | `view` |
| POST | `/incidents/{id}/acknowledge` | `incidents` |
| POST | `/incidents/{id}/comments` | `incidents` |
| POST | `/incidents/{id}/resolve` | `incidents` |

`duration_seconds` is measured to the resolution, or to now for an open one.
Administrators and Operators hold `incidents`; Viewers can read.

## What incidents feed

- **Reports** — incident counts, mean time to recover and the automatic-recovery
  rate all come from these rows (`docs/operations-reports.md`).
- **Notifications** — `incident.opened`, `incident.escalated` and
  `incident.resolved` are events notification rules can match.
- **The AI assistant** — an incident with its timeline is exactly the snapshot
  the assistant is given (`docs/ai-assistant.md`).
