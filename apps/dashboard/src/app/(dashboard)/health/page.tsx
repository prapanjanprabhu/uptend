"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { MetricsSummary } from "@/components/MetricsSummary";
import { EmptyState, PageHeader, StatStrip } from "@/components/PageHeader";
import type { Notification } from "@/lib/types";

// "self_healing_gave_up" -> "Self healing gave up"
function notificationLabel(type: string): string {
  const text = type.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type Filter = "all" | "unread";

export default function HealthPage() {
  const [notifications, setNotifications] = useState<Notification[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  async function load() {
    const response = await apiFetch("/notifications");
    if (response.ok) setNotifications(await response.json());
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

  const unread = notifications?.filter((n) => !n.read_at).length ?? 0;
  const visible = (notifications ?? []).filter((n) => filter === "all" || !n.read_at);

  return (
    <div>
      <PageHeader
        title="Health"
        description="Self-healing alerts — instances Sentrix could not automatically recover. Per-instance health, state, and failure reason are on each application's own page."
      />

      <StatStrip
        stats={[
          { label: "Notifications", value: notifications?.length ?? "—" },
          { label: "Unread", value: unread, tone: unread > 0 ? "warning" : "success" },
        ]}
      />

      <MetricsSummary />

      <div className="healer-card" style={{ maxWidth: 820, marginTop: 20 }}>
        <div className="healer-card-toolbar">
          <div className="healer-card-title" style={{ marginBottom: 0 }}>
            Notifications
          </div>
          <div className="healer-segmented" role="group" aria-label="Filter notifications">
            {(["all", "unread"] as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                data-active={filter === f || undefined}
                onClick={() => setFilter(f)}
              >
                {f === "all" ? "All" : `Unread (${unread})`}
              </button>
            ))}
          </div>
          {unread > 0 && (
            <button type="button" className="healer-ghost-button" onClick={markAllRead}>
              Mark all read
            </button>
          )}
        </div>
        {visible.length === 0 ? (
          <EmptyState
            title={filter === "unread" ? "You're all caught up." : "No notifications."}
            text="Alerts appear here when an instance can't be recovered automatically."
          />
        ) : (
          <ul className="healer-issue-list">
            {visible.map((n) => (
              <li
                key={n.id}
                className={`healer-issue healer-issue-${n.read_at ? "info" : "error"}`}
                style={{ display: "flex", justifyContent: "space-between", gap: 12 }}
              >
                <span>
                  <span className="healer-issue-field">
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
