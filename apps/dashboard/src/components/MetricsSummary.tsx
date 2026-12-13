"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { LoadError } from "@/components/LoadError";
import { Sparkline } from "@/components/Sparkline";
import type { MetricsSnapshot, Server, ServerMetrics } from "@/lib/types";

const POLL_MS = 15000;

function latestValue(rows: MetricsSnapshot[], key: keyof MetricsSnapshot): number | null {
  const last = rows[rows.length - 1];
  return last ? (last[key] as number) : null;
}

function ServerMetricsCard({ server, rows }: { server: Server; rows: MetricsSnapshot[] }) {
  const cpu = rows.map((r) => r.cpu_percent);
  const memory = rows.map((r) => r.memory_percent);
  const disk = rows.map((r) => r.disk_percent);

  return (
    <div className="uptend-card" style={{ minWidth: 220 }}>
      <div className="uptend-card-title">
        {server.name} <span className="uptend-badge">{server.online ? "online" : "offline"}</span>
      </div>
      {rows.length === 0 ? (
        <p className="uptend-card-description">No metrics reported yet.</p>
      ) : (
        <dl className="uptend-definition-list uptend-metric-list">
          <dt>CPU</dt>
          <dd>
            <span>{latestValue(rows, "cpu_percent")}%</span>
            <Sparkline values={cpu} color="var(--uptend-info)" />
          </dd>
          <dt>RAM</dt>
          <dd>
            <span>{latestValue(rows, "memory_percent")}%</span>
            <Sparkline values={memory} color="var(--uptend-success)" />
          </dd>
          <dt>Disk</dt>
          <dd>
            <span>{latestValue(rows, "disk_percent")}%</span>
            <Sparkline values={disk} color="var(--uptend-warning)" />
          </dd>
        </dl>
      )}
    </div>
  );
}

/** Per-server CPU/RAM/disk summary cards with a sparkline over the last six
 * hours. Two requests per refresh however many servers there are: the server
 * list and every server's metrics in one batch.
 */
export function MetricsSummary() {
  const [servers, setServers] = useState<Server[] | null>(null);
  const [metrics, setMetrics] = useState<Record<string, MetricsSnapshot[]>>({});
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const [serversResponse, metricsResponse] = await Promise.all([
        apiFetch("/servers"),
        apiFetch("/metrics/servers?hours=6"),
      ]);
      if (!serversResponse.ok || !metricsResponse.ok) throw new Error("load failed");
      const fleet: ServerMetrics[] = await metricsResponse.json();
      setServers(await serversResponse.json());
      setMetrics(Object.fromEntries(fleet.map((m) => [m.server_id, m.snapshots])));
      setLoadFailed(false);
    } catch {
      // Keep the last good numbers if a later refresh fails.
      setLoadFailed(true);
    }
  }, []);

  useEffect(() => {
    load();
    // Skip refreshes while the tab is in the background.
    const interval = setInterval(() => {
      if (!document.hidden) load();
    }, POLL_MS);
    return () => clearInterval(interval);
  }, [load]);

  if (servers === null) {
    return loadFailed ? (
      <LoadError what="server metrics" onRetry={load} />
    ) : (
      <p className="uptend-card-description">Loading servers…</p>
    );
  }
  if (servers.length === 0)
    return <p className="uptend-card-description">No servers registered yet.</p>;

  return (
    <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
      {servers.map((server) => (
        <ServerMetricsCard key={server.id} server={server} rows={metrics[server.id] ?? []} />
      ))}
    </div>
  );
}
