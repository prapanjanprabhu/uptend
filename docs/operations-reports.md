# Operations reports

Everything here is read from data Uptend already records: deployments,
health-check results and server metrics. Nothing is estimated from outside.

## What the numbers mean

- **Availability** is the share of health checks that passed. It measures what
  Uptend could see from where it checks, not what every user experienced, and an
  application with no checks recorded shows "—" rather than 100%.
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
| `GET /reports/summary?days=30` | availability, deployment statistics, per-application table |
| `GET /reports/availability?days=30[&application_id=]` | per-application totals plus a daily series |
| `GET /reports/capacity?days=30` | per server: daily CPU/memory/disk series, trends, disk-full forecast, warnings |
| `GET /reports/costs` | per-server cost and the cost attributed to each application |
| `PUT /reports/costs/servers/{id}` (`manage_servers`) | set a server's monthly cost and currency |

**Capacity** warns when a resource averages 85% or more, and forecasts when a disk
will fill from a least-squares fit of its daily average (warning inside 60 days).
It needs at least three days of history to fit a trend.

**Cost** is optional: enter what each server costs per month and Uptend splits it
across the applications running on it in proportion to their running instances. A
server with a cost and no running instances is flagged as idle. Mixed currencies
are reported separately rather than added together.
