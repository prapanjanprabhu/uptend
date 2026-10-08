"use client";

import { useEffect, useState } from "react";
import { JobsPanel } from "./automation/JobsPanel";
import { ChannelsPanel } from "./automation/ChannelsPanel";
import { DeliveriesPanel } from "./automation/DeliveriesPanel";
import styles from "./automation.module.css";

type Tab = "jobs" | "channels" | "deliveries";
const TABS: { id: Tab; label: string }[] = [
  { id: "jobs", label: "Jobs" },
  { id: "channels", label: "Channels & rules" },
  { id: "deliveries", label: "Delivery log" },
];

function isTab(v: string | null): v is Tab {
  return v === "jobs" || v === "channels" || v === "deliveries";
}

export function AutomationView() {
  const [tab, setTab] = useState<Tab>("jobs");

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (isTab(t)) setTab(t);
  }, []);

  function select(next: Tab) {
    setTab(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    window.history.replaceState({}, "", url);
  }

  function onKeyDown(e: React.KeyboardEvent, index: number) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    const next = TABS[(index + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]!;
    select(next.id);
    document.getElementById(`automation-tab-${next.id}`)?.focus();
  }

  return (
    <>
      <div className={styles.tabs} role="tablist" aria-label="Automation">
        {TABS.map((t, i) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`automation-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="automation-panel"
            tabIndex={tab === t.id ? 0 : -1}
            className={styles.tab}
            onClick={() => select(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="automation-panel" role="tabpanel" aria-labelledby={`automation-tab-${tab}`}>
        {tab === "jobs" && <JobsPanel />}
        {tab === "channels" && <ChannelsPanel />}
        {tab === "deliveries" && <DeliveriesPanel />}
      </div>
    </>
  );
}
