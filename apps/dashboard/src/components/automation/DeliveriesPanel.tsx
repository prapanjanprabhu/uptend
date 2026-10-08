"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { readError, type Delivery } from "@/lib/automation";
import { LocalDateTime } from "@/components/LocalDateTime";
import { StatusBadge } from "./JobsPanel";
import styles from "../automation.module.css";

const POLL_MS = 15000;
const STATUS_LABELS: Record<string, string> = {
  pending: "Pending",
  sent: "Sent",
  failed: "Failed",
};

export function DeliveriesPanel() {
  const [items, setItems] = useState<Delivery[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await apiFetch("/notification-channels/deliveries/recent?limit=50");
      if (!r.ok) {
        setError(await readError(r, "Could not load the delivery log."));
        return;
      }
      setItems(await r.json());
      setError(null);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
    const interval = setInterval(load, POLL_MS);
    return () => clearInterval(interval);
  }, [load]);

  return (
    <section aria-label="Delivery log">
      <div className={styles.toolbar}>
        <h2>Recent deliveries</h2>
        <button type="button" className="healer-btn-secondary" onClick={load}>
          Refresh
        </button>
      </div>
      {error && (
        <div className="healer-error" role="alert">
          {error}
        </div>
      )}
      {!loaded ? (
        <p className={styles.muted}>Loading…</p>
      ) : items.length === 0 ? (
        <p className={styles.muted}>No notifications have been sent yet.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className="healer-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Channel</th>
                <th>Event</th>
                <th>Subject</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id}>
                  <td>
                    <LocalDateTime value={d.sent_at ?? d.created_at} />
                  </td>
                  <td className={styles.cell}>{d.channel_name}</td>
                  <td className={styles.cell}>
                    <span className={styles.mono}>{d.event}</span>
                  </td>
                  <td className={styles.cell}>{d.subject}</td>
                  <td className={styles.cell}>
                    <StatusBadge status={d.status} label={STATUS_LABELS[d.status] ?? d.status} />
                    {d.attempts > 1 && <span className={styles.muted}> {d.attempts} attempts</span>}
                    {d.error && <div className={styles.muted}>{d.error}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
