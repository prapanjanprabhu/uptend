"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { LoadError } from "@/components/LoadError";
import { MetricsSummary } from "@/components/MetricsSummary";
import { SkeletonLines } from "@/components/Skeleton";
import { EmptyState, PageHeader, StatStrip } from "@/components/PageHeader";
import type { Notification, NotificationStats } from "@/lib/types";

// "self_healing_gave_up" -> "Self healing gave up"
function notificationLabel(type: string): string {
  const text = type.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type Filter = "all" | "unread";

export default function HealthPage() {
  const [notifications, setNotifications] = useState<Notification[] | null>(null);
  const [stats, setStats] = useState<NotificationStats | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [loadFailed, setLoadFailed] = useState(false);

  async function load() {
    try {
      const [list, counts] = await Promise.all([
        apiFetch("/notifications"),
        apiFetch("/notifications/stats").catch(() => null),
      ]);
      if (!list.ok) throw new Error(`HTTP ${list.status}`);
      setNotifications(await list.json());
      if (counts?.ok) setStats(await counts.json());
      setLoadFailed(false);
    } catch {
      // Keep the last good list if a later poll fails.
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    load();
    const interval = setInterval(load, 5000);
    return () => clearInterval(interval);
  }, []);

  async function markRead(id: string) {
    await apiFetch(`/notifications/${id}/read`, { method: "POST" });
    load();
  }

  async function markAllRead() {
    await Promise.all(
      (notifications ?? [])
        .filter((n) => !n.read_at)
        .map((n) => apiFetch(`/notifications/${n.id}/read`, { method: "POST" })),
    );
    load();
  }

  // The list holds only the newest 100; the stats cover every notification.
  const unreadListed = notifications?.filter((n) => !n.read_at).length ?? 0;
  const unread = stats?.unread ?? (notifications ? unreadListed : null);
  const total = stats?.total ?? notifications?.length;
  const visible = (notifications ?? []).filter((n) => filter === "all" || !n.read_at);

  return (
    <div>
      <PageHeader
        title="Health"
        description="Self-healing alerts — instances Uptend could not automatically recover. Per-instance health, state, and failure reason are on each application's own page."
      />

      <StatStrip
        stats={[
          { label: "Notifications", value: total?.toLocaleString("en-US") ?? "—" },
          {
            label: "Unread",
            value: unread?.toLocaleString("en-US") ?? "—",
            tone: unread === null ? undefined : unread > 0 ? "warning" : "success",
          },
        ]}
      />

      <MetricsSummary />

      <div className="uptend-card" style={{ maxWidth: 820, marginTop: 20 }}>
        <div className="uptend-card-toolbar">
          <div className="uptend-card-title" style={{ marginBottom: 0 }}>
            Notifications
          </div>
          <div className="uptend-segmented" role="group" aria-label="Filter notifications">
            {(["all", "unread"] as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                data-active={filter === f || undefined}
                onClick={() => setFilter(f)}
              >
                {f === "all" ? "All" : `Unread (${unreadListed})`}
              </button>
            ))}
          </div>
          {unreadListed > 0 && (
            <button type="button" className="uptend-ghost-button" onClick={markAllRead}>
              Mark all read
            </button>
          )}
        </div>
        {notifications === null ? (
          loadFailed ? (
            <LoadError what="notifications" onRetry={load} />
          ) : (
            <SkeletonLines />
          )
        ) : visible.length === 0 ? (
          <EmptyState
            title={filter === "unread" ? "You're all caught up." : "No notifications."}
            text="Alerts appear here when an instance can't be recovered automatically."
          />
        ) : (
          <ul className="uptend-issue-list">
            {visible.map((n) => (
              <li
                key={n.id}
                className={`uptend-issue uptend-issue-${n.read_at ? "info" : "error"}`}
                style={{ display: "flex", justifyContent: "space-between", gap: 12 }}
              >
                <span>
                  <span className="uptend-issue-field">
                    {notificationLabel(n.notification_type)}
                  </span>{" "}
                  {n.message}
                </span>
                {!n.read_at && (
                  <button onClick={() => markRead(n.id)} style={{ flexShrink: 0 }}>
                    Mark read
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
