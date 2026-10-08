# Operations reports

Everything here is read from data Healer already records — incidents,
deployments, health-check results, server metrics and approvals. Nothing is
estimated from outside.

## What the numbers mean

- **Availability** is the share of health checks that passed. It measures what
  Healer could see from where it checks, not what every user experienced, and an
  application with no checks recorded shows "—" rather than 100%.
- **Mean time to recover (MTTR)** is the average of `resolved_at − opened_at`
  across resolved incidents in the period.
- **Mean time between failures (MTBF)** is the period length divided by the
  number of incidents.
- **Automatic-recovery rate** is the share of resolved incidents that the
  platform fixed without a person (`auto_recovered` or `replaced`).
- **Deployment failure rate** counts finished deployments only; one still in
  progress is not a failure.

## Why there are daily roll-ups

Raw health results arrive every few seconds and raw server metrics every ~20
seconds, so both are pruned (metrics after 7 days, health results after 14).
Trends and 90-day availability need more history than that, so once a day has
finished (UTC) it is summarised into `health_daily` / `metrics_daily`, and pruning
only deletes raw rows of a day that already has its summary. A summary is never
overwritten. Roll-up and pruning run in the existing hourly retention loop.

## Endpoints (all `view`)

| Path | Returns |
| --- | --- |
| `GET /reports/summary?days=30` | availability, incident / deployment / approval statistics, per-application table |
| `GET /reports/availability?days=30[&application_id=]` | per-application totals plus a daily series |
| `GET /reports/capacity?days=30` | per server: daily CPU/memory/disk series, trends, disk-full forecast, warnings |
| `GET /reports/costs` | per-server cost and the cost attributed to each application |
| `PUT /reports/costs/servers/{id}` (`manage_servers`) | set a server's monthly cost and currency |

**Capacity** warns when a resource averages 85% or more, and forecasts when a disk
will fill from a least-squares fit of its daily average (warning inside 60 days).
It needs at least three days of history to fit a trend.

**Cost** is optional: enter what each server costs per month and Healer splits it
across the applications running on it in proportion to their running instances. A
server with a cost and no running instances is flagged as idle. Mixed currencies
are reported separately rather than added together.

## Digest

A scheduled `digest` job (`docs/automation.md`) sends the same summary as text to
the notification channels that match `report.digest` — typically a weekly email.
