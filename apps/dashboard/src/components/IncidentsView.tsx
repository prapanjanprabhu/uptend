"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import {
  formatDuration,
  severityLabel,
  statusLabel,
  type Incident,
  type IncidentList,
  type IncidentSeverity,
  type IncidentStatus,
} from "@/lib/incidents";
import { DataGrid, type DataGridColumn } from "@/components/DataGrid";
import { LocalDateTime } from "@/components/LocalDateTime";
import styles from "./incidents.module.css";

type Filter = "active" | "resolved" | "all";
type SeverityFilter = "" | IncidentSeverity;

const FILTERS: { key: Filter; label: string }[] = [
  { key: "active", label: "Active" },
  { key: "resolved", label: "Resolved" },
  { key: "all", label: "All" },
];

const SEVERITY_CLASS: Record<IncidentSeverity, string> = {
  critical: styles.sevCritical!,
  warning: styles.sevWarning!,
  info: styles.sevInfo!,
};
const STATUS_CLASS: Record<IncidentStatus, string> = {
  open: styles.stOpen!,
  acknowledged: styles.stAcknowledged!,
  resolved: styles.stResolved!,
};

export function SeverityBadge({ severity }: { severity: IncidentSeverity }) {
  return (
    <span className={`${styles.badge} ${SEVERITY_CLASS[severity] ?? ""}`}>
      {severityLabel(severity)}
    </span>
  );
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  return (
    <span className={`${styles.badge} ${STATUS_CLASS[status] ?? ""}`}>{statusLabel(status)}</span>
  );
}

function buildQuery(filter: Filter, severity: SeverityFilter, limit: number): string {
  const params = new URLSearchParams();
  if (filter !== "all") params.set("status", filter);
  if (severity) params.set("severity", severity);
  params.set("limit", String(limit));
  return `/incidents?${params.toString()}`;
}

export function IncidentsView({ pollMs = 10_000 }: { pollMs?: number }) {
  const [filter, setFilter] = useState<Filter>("active");
  const [severity, setSeverity] = useState<SeverityFilter>("");
  const [items, setItems] = useState<Incident[] | null>(null);
  const [counts, setCounts] = useState<{ active: number; resolved: number } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const [main, active, resolved] = await Promise.all([
        apiFetch(buildQuery(filter, severity, 200)),
        apiFetch(buildQuery("active", severity, 1)),
        apiFetch(buildQuery("resolved", severity, 1)),
      ]);
      if (id !== requestId.current) return;
      if (!main.ok) throw new Error(`HTTP ${main.status}`);
      const data = (await main.json()) as IncidentList;
      const activeTotal = active.ok ? ((await active.json()) as IncidentList).total : null;
      const resolvedTotal = resolved.ok ? ((await resolved.json()) as IncidentList).total : null;
      if (id !== requestId.current) return;
      setItems(data.items);
      setCounts(
        activeTotal !== null && resolvedTotal !== null
          ? { active: activeTotal, resolved: resolvedTotal }
          : null,
      );
      setLoadError(false);
    } catch {
      if (id === requestId.current) setLoadError(true);
    }
  }, [filter, severity]);

  useEffect(() => {
    setItems(null);
    void load();
    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") void load();
    }, pollMs);
    const ref = requestId;
    return () => {
      clearInterval(timer);
      ref.current++;
    };
  }, [load, pollMs]);

  const columns = useMemo<DataGridColumn<Incident>[]>(
    () => [
      {
        key: "title",
        header: "Incident",
        value: (i) => i.title,
        render: (i) => (
          <>
            <Link href={`/incidents/${i.id}`} className={styles.titleLink}>
              {i.title}
            </Link>
            {i.auto_recovered && (
              <span className={`${styles.badge} ${styles.auto}`}>auto-recovered</span>
            )}
          </>
        ),
      },
      {
        key: "application",
        header: "Application",
        value: (i) => i.application_name ?? i.application_id,
      },
      {
        key: "severity",
        header: "Severity",
        value: (i) => severityLabel(i.severity),
        render: (i) => <SeverityBadge severity={i.severity} />,
      },
      {
        key: "status",
        header: "Status",
        value: (i) => statusLabel(i.status),
        render: (i) => <IncidentStatusBadge status={i.status} />,
      },
      {
        key: "opened",
        header: "Opened",
        value: (i) => i.opened_at,
        render: (i) => <LocalDateTime value={i.opened_at} />,
      },
      {
        key: "duration",
        header: "Duration",
        value: (i) => i.duration_seconds,
        render: (i) => formatDuration(i.duration_seconds),
      },
    ],
    [],
  );

  const total = counts ? counts.active + counts.resolved : null;
  const countFor = (key: Filter): number | null =>
    !counts
      ? null
      : key === "active"
        ? counts.active
        : key === "resolved"
          ? counts.resolved
          : total;

  return (
    <div className={styles.listWrap} style={{ marginTop: 12 }}>
      <div className={styles.chips} role="group" aria-label="Incident status filter">
        {FILTERS.map((f) => {
          const count = countFor(f.key);
          return (
            <button
              key={f.key}
              type="button"
              className={`${styles.chip} ${filter === f.key ? styles.chipActive : ""}`}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
              {count !== null && <span className={styles.chipCount}>{count}</span>}
            </button>
          );
        })}
        <select
          className={styles.severitySelect}
          aria-label="Filter by severity"
          value={severity}
          onChange={(e) => setSeverity(e.target.value as SeverityFilter)}
        >
          <option value="">All severities</option>
          <option value="critical">Critical</option>
          <option value="warning">Warning</option>
          <option value="info">Info</option>
        </select>
      </div>

      {loadError && (
        <div className="healer-error" role="alert" style={{ marginTop: 12 }}>
          Could not reach the Control Plane — incidents are unavailable right now.
        </div>
      )}

      {items === null && !loadError && (
        <p className="healer-card-description" role="status">
          Loading…
        </p>
      )}

      {items !== null && (
        <div aria-live="polite">
          <DataGrid
            rows={items}
            columns={columns}
            rowKey={(i) => i.id}
            label="Incidents"
            searchPlaceholder="Search incidents…"
            initialPageSize={25}
            exportName="healer-incidents"
            emptyText={
              filter === "active" && !severity
                ? "No incidents — everything is healthy."
                : "No incidents match these filters."
            }
          />
        </div>
      )}
    </div>
  );
}
