"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import styles from "./approvals.module.css";

const POLL_MS = 30000;

/** Small count pill for the sidebar; renders nothing when there is nothing
 * pending (or the count can't be loaded). */
export function PendingApprovalsBadge() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const response = await apiFetch("/approvals/pending-count");
        if (!response.ok || cancelled) return;
        const body = await response.json();
        if (!cancelled && typeof body.count === "number") setCount(body.count);
      } catch {
        // Best effort: keep the last known count.
      }
    }
    load();
    const interval = setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  if (count <= 0) return null;
  return (
    <span
      className={styles.badge}
      aria-label={`${count} pending approval${count === 1 ? "" : "s"}`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}
