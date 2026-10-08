"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { formatRelative, type Incident, type IncidentList } from "@/lib/incidents";
import { IncidentStatusBadge, SeverityBadge } from "@/components/IncidentsView";
import styles from "./incidents.module.css";

export function ActiveIncidentsCard({ pollMs = 10_000 }: { pollMs?: number }) {
  const [items, setItems] = useState<Incident[] | null>(null);
  const [total, setTotal] = useState(0);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await apiFetch("/incidents?status=active&limit=50");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as IncidentList;
      setItems(data.items);
      setTotal(data.total);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") void load();
    }, pollMs);
    return () => clearInterval(timer);
  }, [load, pollMs]);

  const count = (severity: Incident["severity"]) =>
    (items ?? []).filter((i) => i.severity === severity).length;
  const recent = [...(items ?? [])]
    .sort((a, b) => new Date(b.opened_at).getTime() - new Date(a.opened_at).getTime())
    .slice(0, 3);

  return (
    <section className="healer-card" aria-label="Active incidents">
      <h2 className="healer-card-title">Active incidents</h2>
      <div aria-live="polite">
        {failed && items === null ? (
          <p className="healer-card-description">Incidents are unavailable right now.</p>
        ) : items === null ? (
          <p className="healer-card-description">Loading…</p>
        ) : total === 0 ? (
          <p className="healer-card-description">No active incidents</p>
        ) : (
          <>
            <div className={styles.activeCount}>
              <span>{total} active</span>
              {count("critical") > 0 && (
                <span className={`${styles.badge} ${styles.sevCritical}`}>
                  {count("critical")} critical
                </span>
              )}
              {count("warning") > 0 && (
                <span className={`${styles.badge} ${styles.sevWarning}`}>
                  {count("warning")} warning
                </span>
              )}
              {count("info") > 0 && (
                <span className={`${styles.badge} ${styles.sevInfo}`}>{count("info")} info</span>
              )}
            </div>
            <ul className={styles.activeList}>
              {recent.map((i) => (
                <li key={i.id} className={styles.activeItem}>
                  <SeverityBadge severity={i.severity} />
                  <IncidentStatusBadge status={i.status} />
                  <Link href={`/incidents/${i.id}`} className={styles.titleLink}>
                    {i.title}
                  </Link>
                  <span className={styles.muted}>{formatRelative(i.opened_at)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
      <Link href="/incidents" className={styles.appLink}>
        View all
      </Link>
    </section>
  );
}
