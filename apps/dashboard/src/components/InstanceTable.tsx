"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { LoadError } from "@/components/LoadError";
import { SkeletonLines } from "@/components/Skeleton";
import { StatusBadge, type HealthState } from "@/components/StatusBadge";
import type { Instance } from "@/lib/types";

const POLL_MS = 4000;
const ACTIONABLE_STATUSES = new Set(["running", "unhealthy"]);

function healthLabel(instance: Instance): string {
  if (instance.healthy === null) return "—";
  return instance.healthy ? "healthy" : "unhealthy";
}

// Instance lifecycle status (backend InstanceStatus enum) mapped onto the
// six semantic health states. "unhealthy" is a brief detection window
// before self-healing kicks in (see self_healing_service.py), so it reads
// as Degraded; the actual remediation attempt is "restarting" → Healing.
const STATE_MAP: Record<string, HealthState> = {
  running: "healthy",
  unhealthy: "degraded",
  restarting: "healing",
  failed: "failed",
  stopped: "paused",
  draining: "paused",
  pending: "unknown",
  starting: "unknown",
};

function instanceHealthState(instance: Instance): HealthState {
  return STATE_MAP[instance.status] ?? "unknown";
}

function probeHealthState(instance: Instance): HealthState {
  if (instance.healthy === null) return "unknown";
  return instance.healthy ? "healthy" : "degraded";
}

export function InstanceTable({ applicationId }: { applicationId: string }) {
  const canRestart = useHasPermission("restart");
  const canStop = useHasPermission("stop");
  const [instances, setInstances] = useState<Instance[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showStopped, setShowStopped] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  async function load() {
    try {
      const response = await apiFetch(`/applications/${applicationId}/instances`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setInstances(await response.json());
      setLoadFailed(false);
    } catch {
      // Keep showing the last good list if a later poll fails.
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadOnce() {
      if (!cancelled) await load();
    }
    loadOnce();
    const interval = setInterval(loadOnce, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applicationId]);

  async function act(instance: Instance, action: "restart" | "stop") {
    const verb = action === "restart" ? "Restart" : "Stop";
    if (!confirm(`${verb} the instance on port ${instance.port}?`)) return;
    setBusyId(instance.id);
    setError(null);
    const response = await apiFetch(
      `/applications/${applicationId}/instances/${instance.id}/${action}`,
      {
        method: "POST",
      },
    );
    setBusyId(null);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(
        typeof body.detail === "string" ? body.detail : `Could not ${action} that instance.`,
      );
    }
    load();
  }

  const showActions = canRestart || canStop;
  // Instances of old releases stay in the database as "stopped"; hide them by
  // default so the table shows what is actually running or needs attention.
  const stoppedCount = instances?.filter((i) => i.status === "stopped").length ?? 0;
  const visible = showStopped
    ? (instances ?? [])
    : (instances ?? []).filter((i) => i.status !== "stopped");

  return (
    <div className="uptend-card" style={{ maxWidth: 900, marginTop: 20 }}>
      <div className="uptend-card-title">Instances</div>
      {error && (
        <div className="uptend-error" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      {instances === null ? (
        loadFailed ? (
          <LoadError what="instances" onRetry={load} />
        ) : (
          <SkeletonLines />
        )
      ) : instances.length === 0 ? (
        <p className="uptend-card-description">No instances yet.</p>
      ) : visible.length === 0 ? (
        <p className="uptend-card-description">
          No running instances. {stoppedCount} stopped.{" "}
          <button
            type="button"
            className="uptend-ghost-button"
            onClick={() => setShowStopped(true)}
          >
            Show stopped
          </button>
        </p>
      ) : (
        <table className="uptend-table">
          <caption className="uptend-visually-hidden">
            Application instances and their health
          </caption>
          <thead>
            <tr>
              <th>Port</th>
              <th>Server</th>
              <th>State</th>
              <th>Health</th>
              <th>Response time</th>
              <th>Release</th>
              <th>Failure reason</th>
              {showActions && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {visible.map((instance) => {
              const actionable = ACTIONABLE_STATUSES.has(instance.status);
              return (
                <tr key={instance.id}>
                  <td className="uptend-mono">{instance.port}</td>
                  <td>{instance.server_name}</td>
                  <td>
                    <StatusBadge state={instanceHealthState(instance)} label={instance.status} />
                  </td>
                  <td>
                    <StatusBadge state={probeHealthState(instance)} label={healthLabel(instance)} />
                  </td>
                  <td>
                    {instance.response_time_ms !== null ? `${instance.response_time_ms} ms` : "—"}
                  </td>
                  <td>{instance.release_version || "—"}</td>
                  <td>
                    {instance.failure_reason
                      ? `${instance.failure_reason}${instance.healing_attempts ? ` (attempt ${instance.healing_attempts})` : ""}`
                      : "—"}
                  </td>
                  {showActions && (
                    <td style={{ display: "flex", gap: 6 }}>
                      {canRestart && (
                        <button
                          onClick={() => act(instance, "restart")}
                          disabled={!actionable || busyId === instance.id}
                        >
                          Restart
                        </button>
                      )}
                      {canStop && (
                        <button
                          className="uptend-btn-danger"
                          onClick={() => act(instance, "stop")}
                          disabled={!actionable || busyId === instance.id}
                        >
                          Stop
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {stoppedCount > 0 && visible.length > 0 && (
        <button
          type="button"
          className="uptend-ghost-button"
          style={{ marginTop: 12 }}
          onClick={() => setShowStopped((v) => !v)}
        >
          {showStopped ? "Hide stopped instances" : `Show ${stoppedCount} stopped instances`}
        </button>
      )}
    </div>
  );
}
