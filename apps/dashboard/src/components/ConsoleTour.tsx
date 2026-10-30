"use client";

import { useEffect, useState } from "react";
import { InfinityMark } from "@/components/Logo";
import w from "@/components/welcome.module.css";

const STEPS = [
  {
    title: "Know the state at a glance",
    text: "One banner tells you if everything is healthy, and what needs attention if it is not.",
  },
  {
    title: "Every server and app counted",
    text: "Servers online, applications, releases in progress and failures, always up to date.",
  },
  {
    title: "Deploy, scale and roll back",
    text: "Each release is one row. Open it to deploy, change instances or go back a version.",
  },
  {
    title: "Everything a click away",
    text: "Health, reports, certificates and the audit log live in one clear navigation.",
  },
];

const NAV = ["Overview", "Servers", "Applications", "Deployments", "Health", "Reports"];

const STATS = [
  { value: "6 / 6", label: "Servers online" },
  { value: "14", label: "Applications" },
  { value: "1", label: "Deploying" },
  { value: "0", label: "Failed today" },
];

const ROWS = [
  { app: "billing-api", release: "2.4.1", status: "Succeeded", tone: "ok", when: "2 min ago" },
  { app: "erp-web", release: "3.0.0", status: "In progress", tone: "busy", when: "Just now" },
  { app: "reports-worker", release: "1.9.0", status: "Succeeded", tone: "ok", when: "1 h ago" },
  { app: "hr-portal", release: "5.2.3", status: "Rolled back", tone: "warn", when: "3 h ago" },
];

const ADVANCE_MS = 5000;

/** An annotated console. Four regions of a static dashboard take turns being
 * highlighted, with the matching explanation below. It advances by itself and
 * stops when the visitor hovers, focuses or clicks a step. */
export function ConsoleTour() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = setTimeout(() => setActive((i) => (i + 1) % STEPS.length), ADVANCE_MS);
    return () => clearTimeout(id);
  }, [active, paused]);

  return (
    <div
      className={w.ct}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <div className={w.ctFrame} data-active={active} aria-hidden="true">
        <div className={w.ctChrome}>
          <i />
          <i />
          <i />
          <span>healer.yourcompany.com</span>
        </div>
        <div className={w.ctApp}>
          <aside className={w.ctSide} data-region="3">
            <div className={w.ctBrand}>
              <InfinityMark size={14} />
              <b>Healer</b>
            </div>
            {NAV.map((item, i) => (
              <span key={item} data-current={i === 0 || undefined}>
                {item}
              </span>
            ))}
          </aside>

          <div className={w.ctMain}>
            <div className={w.ctHead} data-region="0">
              <h4>Overview</h4>
              <span>All systems operational</span>
            </div>

            <div className={w.ctStats} data-region="1">
              {STATS.map((stat) => (
                <div key={stat.label}>
                  <b>{stat.value}</b>
                  <small>{stat.label}</small>
                </div>
              ))}
            </div>

            <table className={w.ctTable} data-region="2">
              <thead>
                <tr>
                  <th>Application</th>
                  <th>Release</th>
                  <th>Status</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.app}>
                    <td>{row.app}</td>
                    <td>{row.release}</td>
                    <td>
                      <span className={w.pvStatus} data-tone={row.tone}>
                        {row.status}
                      </span>
                    </td>
                    <td>{row.when}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className={w.ctSteps} role="tablist" aria-label="Console tour">
        {STEPS.map((step, i) => (
          <button
            key={step.title}
            type="button"
            role="tab"
            aria-selected={i === active}
            data-active={i === active || undefined}
            onClick={() => setActive(i)}
          >
            <span className={w.ctBar}>
              <i key={`${active}-${paused}`} data-run={i === active && !paused ? "" : undefined} />
            </span>
            <span className={w.ctNum}>0{i + 1}</span>
            <strong>{step.title}</strong>
            <span>{step.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
