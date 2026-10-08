"""Operations reports — see docs/operations-reports.md.

Everything here is read from data Healer already records: incidents, deployments,
health-check results, server metrics and approvals. Raw health results and
metrics are pruned after days, so a daily roll-up keeps the history that uptime
and capacity trends need. Availability is "the share of health checks that
passed" — a measurement of what Healer could see, not of what users experienced.
"""

import uuid
from datetime import UTC, date, datetime, timedelta
from statistics import mean

from sqlalchemy import func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db.models.application import Application, Instance
from app.db.models.approval import ApprovalRequest
from app.db.models.deployment import Deployment
from app.db.models.enums import DeploymentStatus, InstanceStatus
from app.db.models.health import HealthCheck, HealthCheckResult
from app.db.models.incident import Incident
from app.db.models.metrics import MetricsSnapshot
from app.db.models.rollups import HealthDaily, MetricsDaily
from app.db.models.server import Server

RAW_HEALTH_KEEP_DAYS = 14


def _now() -> datetime:
    return datetime.now(UTC)


def _today() -> date:
    return _now().date()


def _window(days: int) -> tuple[datetime, datetime]:
    end = _now()
    return end - timedelta(days=days), end


# --- roll-ups and pruning ------------------------------------------------------------


def rollup(session: Session) -> dict[str, int]:
    """Summarise every finished UTC day that is not yet summarised. Safe to run
    as often as you like: an existing day is never overwritten."""
    today_start = datetime.combine(_today(), datetime.min.time(), tzinfo=UTC)

    health_rows = session.execute(
        select(
            HealthCheck.application_id,
            func.date(func.timezone("UTC", HealthCheckResult.checked_at)).label("day"),
            func.count().label("checks"),
            func.count().filter(HealthCheckResult.healthy.is_(True)).label("healthy"),
            func.coalesce(func.sum(HealthCheckResult.response_time_ms), 0).label("ms_sum"),
            func.count(HealthCheckResult.response_time_ms).label("ms_count"),
        )
        .join(HealthCheck, HealthCheck.id == HealthCheckResult.health_check_id)
        .where(HealthCheckResult.checked_at < today_start)
        .group_by(HealthCheck.application_id, "day")
    ).all()
    if health_rows:
        session.execute(
            insert(HealthDaily)
            .values(
                [
                    {
                        "application_id": r.application_id,
                        "day": r.day,
                        "checks": r.checks,
                        "healthy": r.healthy,
                        "response_ms_sum": int(r.ms_sum),
                        "response_ms_count": r.ms_count,
                    }
                    for r in health_rows
                ]
            )
            .on_conflict_do_nothing(index_elements=["application_id", "day"])
        )

    metric_rows = session.execute(
        select(
            MetricsSnapshot.server_id,
            func.date(func.timezone("UTC", MetricsSnapshot.recorded_at)).label("day"),
            func.count().label("samples"),
            func.avg(MetricsSnapshot.cpu_percent).label("cpu_avg"),
            func.max(MetricsSnapshot.cpu_percent).label("cpu_max"),
            func.avg(MetricsSnapshot.memory_percent).label("mem_avg"),
            func.max(MetricsSnapshot.memory_percent).label("mem_max"),
            func.avg(MetricsSnapshot.disk_percent).label("disk_avg"),
            func.max(MetricsSnapshot.disk_percent).label("disk_max"),
        )
        .where(MetricsSnapshot.recorded_at < today_start)
        .group_by(MetricsSnapshot.server_id, "day")
    ).all()
    if metric_rows:
        session.execute(
            insert(MetricsDaily)
            .values(
                [
                    {
                        "server_id": r.server_id,
                        "day": r.day,
                        "samples": r.samples,
                        "cpu_avg": round(float(r.cpu_avg), 2),
                        "cpu_max": float(r.cpu_max),
                        "memory_avg": round(float(r.mem_avg), 2),
                        "memory_max": float(r.mem_max),
                        "disk_avg": round(float(r.disk_avg), 2),
                        "disk_max": float(r.disk_max),
                    }
                    for r in metric_rows
                ]
            )
            .on_conflict_do_nothing(index_elements=["server_id", "day"])
        )
    session.flush()
    return {"health_days": len(health_rows), "metric_days": len(metric_rows)}


def prune_health_results(session: Session) -> int:
    """Delete raw health results older than the keep window — only days that
    have been rolled up."""
    cutoff = datetime.combine(
        _today() - timedelta(days=RAW_HEALTH_KEEP_DAYS), datetime.min.time(), tzinfo=UTC
    )
    result = session.execute(
        text(
            "DELETE FROM health_check_results r USING health_checks hc "
            "WHERE r.health_check_id = hc.id AND r.checked_at < :cutoff "
            "AND EXISTS (SELECT 1 FROM health_daily d WHERE d.application_id = hc.application_id "
            "AND d.day = (r.checked_at AT TIME ZONE 'UTC')::date)"
        ),
        {"cutoff": cutoff},
    )
    return result.rowcount or 0


# --- availability -------------------------------------------------------------------


def availability(
    session: Session, days: int, application_id: uuid.UUID | None = None
) -> dict[uuid.UUID, dict]:
    """Per application: checks, healthy checks, percent, average response (ms),
    and a daily series."""
    start, _ = _window(days)
    start_day = start.date()
    today_start = datetime.combine(_today(), datetime.min.time(), tzinfo=UTC)

    per_day: dict[tuple[uuid.UUID, date], list[int]] = {}

    rolled = select(HealthDaily).where(HealthDaily.day >= start_day, HealthDaily.day < _today())
    if application_id:
        rolled = rolled.where(HealthDaily.application_id == application_id)
    for row in session.scalars(rolled).all():
        per_day[(row.application_id, row.day)] = [
            row.checks,
            row.healthy,
            row.response_ms_sum,
            row.response_ms_count,
        ]

    # Days not rolled up yet (today, and anything the roll-up has not reached).
    raw = (
        select(
            HealthCheck.application_id,
            func.date(func.timezone("UTC", HealthCheckResult.checked_at)).label("day"),
            func.count(),
            func.count().filter(HealthCheckResult.healthy.is_(True)),
            func.coalesce(func.sum(HealthCheckResult.response_time_ms), 0),
            func.count(HealthCheckResult.response_time_ms),
        )
        .join(HealthCheck, HealthCheck.id == HealthCheckResult.health_check_id)
        .where(HealthCheckResult.checked_at >= max(start, today_start - timedelta(days=2)))
        .group_by(HealthCheck.application_id, "day")
    )
    if application_id:
        raw = raw.where(HealthCheck.application_id == application_id)
    for app_id, day, checks, healthy, ms_sum, ms_count in session.execute(raw).all():
        if (app_id, day) not in per_day:
            per_day[(app_id, day)] = [checks, healthy, int(ms_sum), ms_count]

    result: dict[uuid.UUID, dict] = {}
    for (app_id, day), (checks, healthy, ms_sum, ms_count) in sorted(per_day.items()):
        entry = result.setdefault(
            app_id, {"checks": 0, "healthy": 0, "ms_sum": 0, "ms_count": 0, "series": []}
        )
        entry["checks"] += checks
        entry["healthy"] += healthy
        entry["ms_sum"] += ms_sum
        entry["ms_count"] += ms_count
        entry["series"].append(
            {"day": day.isoformat(), "availability_pct": _pct(healthy, checks), "checks": checks}
        )
    for entry in result.values():
        entry["availability_pct"] = _pct(entry["healthy"], entry["checks"])
        entry["avg_response_ms"] = (
            round(entry["ms_sum"] / entry["ms_count"]) if entry["ms_count"] else None
        )
    return result


def _pct(part: int, whole: int) -> float | None:
    return round(100.0 * part / whole, 2) if whole else None


# --- incidents, deployments, approvals -----------------------------------------------


def incident_stats(session: Session, days: int, application_id: uuid.UUID | None = None) -> dict:
    start, end = _window(days)
    query = select(Incident).where(Incident.opened_at >= start)
    if application_id:
        query = query.where(Incident.application_id == application_id)
    incidents = session.scalars(query).all()
    resolved = [i for i in incidents if i.resolved_at is not None]
    durations = [(i.resolved_at - i.opened_at).total_seconds() for i in resolved]
    auto = [i for i in resolved if i.auto_recovered]
    by_severity = {"info": 0, "warning": 0, "critical": 0}
    for incident in incidents:
        by_severity[incident.severity] = by_severity.get(incident.severity, 0) + 1
    return {
        "total": len(incidents),
        "open": sum(1 for i in incidents if i.status != "resolved"),
        "by_severity": by_severity,
        "resolved": len(resolved),
        "auto_recovered": len(auto),
        "auto_recovery_rate_pct": _pct(len(auto), len(resolved)),
        "mttr_seconds": round(mean(durations)) if durations else None,
        "longest_seconds": round(max(durations)) if durations else None,
        # Mean time between failures: how long, on average, between one incident
        # opening and the next, across the whole window.
        "mtbf_seconds": round((end - start).total_seconds() / len(incidents))
        if incidents
        else None,
    }


def deployment_stats(session: Session, days: int, application_id: uuid.UUID | None = None) -> dict:
    start, _ = _window(days)
    query = select(Deployment).where(Deployment.created_at >= start)
    if application_id:
        query = query.where(Deployment.application_id == application_id)
    deployments = session.scalars(query).all()
    finished = [
        d for d in deployments if d.status in (DeploymentStatus.SUCCEEDED, DeploymentStatus.FAILED)
    ]
    succeeded = [d for d in finished if d.status == DeploymentStatus.SUCCEEDED]
    failed = [d for d in finished if d.status == DeploymentStatus.FAILED]
    seconds = [(d.updated_at - d.created_at).total_seconds() for d in succeeded]
    by_kind: dict[str, dict[str, int]] = {}
    for deployment in finished:
        row = by_kind.setdefault(deployment.kind, {"succeeded": 0, "failed": 0})
        row["succeeded" if deployment.status == DeploymentStatus.SUCCEEDED else "failed"] += 1
    return {
        "total": len(deployments),
        "succeeded": len(succeeded),
        "failed": len(failed),
        "failure_rate_pct": _pct(len(failed), len(finished)),
        "avg_duration_seconds": round(mean(seconds)) if seconds else None,
        "by_kind": by_kind,
    }


def approval_stats(session: Session, days: int) -> dict:
    start, _ = _window(days)
    requests = session.scalars(
        select(ApprovalRequest).where(ApprovalRequest.requested_at >= start)
    ).all()
    decided = [
        r
        for r in requests
        if r.decided_at is not None and r.status in ("approved", "failed", "rejected")
    ]
    waits = [(r.decided_at - r.requested_at).total_seconds() for r in decided]
    counts: dict[str, int] = {}
    for request in requests:
        counts[request.status] = counts.get(request.status, 0) + 1
    return {
        "total": len(requests),
        "by_status": counts,
        "avg_wait_seconds": round(mean(waits)) if waits else None,
    }


# --- summary ---------------------------------------------------------------------------


def summary(session: Session, days: int) -> dict:
    start, end = _window(days)
    avail = availability(session, days)
    applications = []
    for application in session.scalars(select(Application).order_by(Application.name)).all():
        incidents = incident_stats(session, days, application.id)
        deployments = deployment_stats(session, days, application.id)
        a = avail.get(application.id, {})
        applications.append(
            {
                "id": str(application.id),
                "name": application.name,
                "availability_pct": a.get("availability_pct"),
                "checks": a.get("checks", 0),
                "avg_response_ms": a.get("avg_response_ms"),
                "incidents": incidents["total"],
                "open_incidents": incidents["open"],
                "mttr_seconds": incidents["mttr_seconds"],
                "deployments": deployments["total"],
                "failed_deployments": deployments["failed"],
            }
        )
    totals = [a["availability_pct"] for a in applications if a["availability_pct"] is not None]
    return {
        "period": {"days": days, "from": start.isoformat(), "to": end.isoformat()},
        "overall_availability_pct": round(mean(totals), 2) if totals else None,
        "incidents": incident_stats(session, days),
        "deployments": deployment_stats(session, days),
        "approvals": approval_stats(session, days),
        "applications": applications,
    }


# --- capacity ----------------------------------------------------------------------------


def _slope(values: list[float]) -> float:
    """Least-squares change per step; 0 when there is nothing to fit."""
    n = len(values)
    if n < 3:
        return 0.0
    xs = list(range(n))
    x_bar, y_bar = mean(xs), mean(values)
    denominator = sum((x - x_bar) ** 2 for x in xs)
    return sum((x - x_bar) * (y - y_bar) for x, y in zip(xs, values, strict=True)) / denominator


def capacity(session: Session, days: int) -> list[dict]:
    start, _ = _window(days)
    today_start = datetime.combine(_today(), datetime.min.time(), tzinfo=UTC)
    result = []
    for server in session.scalars(select(Server).order_by(Server.name)).all():
        series: dict[date, dict] = {}
        for row in session.scalars(
            select(MetricsDaily).where(
                MetricsDaily.server_id == server.id,
                MetricsDaily.day >= start.date(),
                MetricsDaily.day < _today(),
            )
        ).all():
            series[row.day] = {
                "day": row.day.isoformat(),
                "cpu_avg": float(row.cpu_avg),
                "cpu_max": float(row.cpu_max),
                "memory_avg": float(row.memory_avg),
                "memory_max": float(row.memory_max),
                "disk_avg": float(row.disk_avg),
                "disk_max": float(row.disk_max),
            }
        today_rows = session.execute(
            select(
                func.date(func.timezone("UTC", MetricsSnapshot.recorded_at)).label("day"),
                func.avg(MetricsSnapshot.cpu_percent),
                func.max(MetricsSnapshot.cpu_percent),
                func.avg(MetricsSnapshot.memory_percent),
                func.max(MetricsSnapshot.memory_percent),
                func.avg(MetricsSnapshot.disk_percent),
                func.max(MetricsSnapshot.disk_percent),
            )
            .where(
                MetricsSnapshot.server_id == server.id,
                MetricsSnapshot.recorded_at >= max(start, today_start - timedelta(days=2)),
            )
            .group_by("day")
        ).all()
        for day, c_avg, c_max, m_avg, m_max, d_avg, d_max in today_rows:
            series.setdefault(
                day,
                {
                    "day": day.isoformat(),
                    "cpu_avg": round(float(c_avg), 2),
                    "cpu_max": float(c_max),
                    "memory_avg": round(float(m_avg), 2),
                    "memory_max": float(m_max),
                    "disk_avg": round(float(d_avg), 2),
                    "disk_max": float(d_max),
                },
            )
        points = [series[d] for d in sorted(series)]
        latest = points[-1] if points else None
        disk_slope = _slope([p["disk_avg"] for p in points])
        days_to_full = None
        if latest and disk_slope > 0.01:
            days_to_full = round((100.0 - latest["disk_avg"]) / disk_slope)
        result.append(
            {
                "server_id": str(server.id),
                "name": server.name,
                "latest": latest,
                "series": points,
                "cpu_trend_per_day": round(_slope([p["cpu_avg"] for p in points]), 3),
                "memory_trend_per_day": round(_slope([p["memory_avg"] for p in points]), 3),
                "disk_trend_per_day": round(disk_slope, 3),
                "disk_days_to_full": days_to_full,
                "warnings": _capacity_warnings(latest, days_to_full),
            }
        )
    return result


def _capacity_warnings(latest: dict | None, days_to_full: int | None) -> list[str]:
    if latest is None:
        return []
    warnings = []
    for key, label in (("cpu", "CPU"), ("memory", "Memory"), ("disk", "Disk")):
        if latest[f"{key}_avg"] >= 85:
            warnings.append(f"{label} averages {latest[f'{key}_avg']:.0f}%")
    if days_to_full is not None and days_to_full <= 60:
        warnings.append(f"Disk is on course to fill in about {days_to_full} days")
    return warnings


# --- cost -------------------------------------------------------------------------------


def costs(session: Session) -> dict:
    """Each server's monthly cost split across the applications running on it in
    proportion to their running instances. Needs a cost set on the server."""
    servers = session.scalars(select(Server).order_by(Server.name)).all()
    per_app: dict[uuid.UUID, float] = {}
    server_rows = []
    currencies = set()
    for server in servers:
        counts = dict(
            session.execute(
                select(Instance.application_id, func.count())
                .where(Instance.server_id == server.id, Instance.status == InstanceStatus.RUNNING)
                .group_by(Instance.application_id)
            ).all()
        )
        total = sum(counts.values())
        cost = float(server.monthly_cost) if server.monthly_cost is not None else None
        if cost is not None:
            currencies.add(server.cost_currency)
            for app_id, count in counts.items():
                per_app[app_id] = per_app.get(app_id, 0.0) + cost * count / total
        server_rows.append(
            {
                "server_id": str(server.id),
                "name": server.name,
                "monthly_cost": cost,
                "currency": server.cost_currency,
                "running_instances": total,
                "idle": total == 0 and cost is not None,
            }
        )
    names = {a.id: a.name for a in session.scalars(select(Application)).all()}
    return {
        "currency": next(iter(currencies)) if len(currencies) == 1 else None,
        "mixed_currencies": len(currencies) > 1,
        "servers": server_rows,
        "applications": sorted(
            (
                {"id": str(app_id), "name": names.get(app_id, ""), "monthly_cost": round(cost, 2)}
                for app_id, cost in per_app.items()
            ),
            key=lambda row: -row["monthly_cost"],
        ),
        "total_monthly_cost": round(sum(r["monthly_cost"] or 0 for r in server_rows), 2),
    }


def set_server_cost(
    session: Session, server: Server, monthly_cost: float | None, currency: str
) -> Server:
    server.monthly_cost = monthly_cost
    server.cost_currency = currency.upper()
    session.flush()
    return server


# --- digest ---------------------------------------------------------------------------------


def _human(seconds: int | None) -> str:
    if seconds is None:
        return "n/a"
    if seconds < 90:
        return f"{seconds}s"
    if seconds < 5400:
        return f"{round(seconds / 60)} min"
    return f"{seconds / 3600:.1f} h"


def digest_text(session: Session, days: int) -> tuple[str, str]:
    data = summary(session, days)
    inc, dep = data["incidents"], data["deployments"]
    overall = data["overall_availability_pct"]
    overall_text = f"{overall}%" if overall is not None else "n/a"
    lines = [
        f"Healer operations summary — last {days} days",
        "",
        f"Availability (health checks passed): {overall_text}",
        f"Incidents: {inc['total']} ({inc['open']} still open, {inc['auto_recovered']} fixed "
        f"automatically). Average time to recover: {_human(inc['mttr_seconds'])}.",
        f"Deployments: {dep['total']} ({dep['failed']} failed).",
    ]
    worst = [a for a in data["applications"] if a["availability_pct"] is not None]
    worst.sort(key=lambda a: a["availability_pct"])
    if worst:
        lines.append("")
        lines.append("Lowest availability:")
        lines += [
            f"  {a['name']}: {a['availability_pct']}%  ({a['incidents']} incidents)"
            for a in worst[:3]
        ]
    pending = session.scalar(
        select(func.count()).select_from(ApprovalRequest).where(ApprovalRequest.status == "pending")
    )
    if pending:
        lines += ["", f"{pending} approval request(s) are waiting for a decision."]
    return f"Healer operations summary ({days} days)", "\n".join(lines)
