"use client";

import { useState } from "react";
import {
  ArrowRightIcon,
  CheckCircledIcon,
  CubeIcon,
  GlobeIcon,
  LayersIcon,
} from "@radix-ui/react-icons";
import styles from "@/components/usecases.module.css";

type Tone = "ok" | "warn" | "info";

const CASES = [
  {
    id: "internal",
    icon: LayersIcon,
    title: "Internal business apps",
    text: "ERP, HR, billing and reporting tools that must stay up during working hours.",
    points: ["Zero-downtime releases", "Instant rollback", "Full audit trail"],
    rows: [
      { name: "erp-web", meta: "windows-service · 2 instances", status: "Healthy", tone: "ok" },
      { name: "hr-portal", meta: "windows-service · 1 instance", status: "Healthy", tone: "ok" },
      { name: "billing-reports", meta: "windows-service · 2 instances", status: "Releasing", tone: "info" },
    ],
  },
  {
    id: "web",
    icon: GlobeIcon,
    title: "Web apps and APIs",
    text: "Customer-facing services behind one central gateway with HTTPS.",
    points: ["Domain and certificate routing", "Scale to demand", "Self-healing instances"],
    rows: [
      { name: "storefront-api", meta: "linux-docker · 3 instances", status: "Healthy", tone: "ok" },
      { name: "checkout", meta: "linux-docker · 2 of 4 instances", status: "Scaling", tone: "warn" },
      { name: "docs-site", meta: "docs.example.com · HTTPS", status: "Healthy", tone: "ok" },
    ],
  },
  {
    id: "workers",
    icon: CubeIcon,
    title: "Workers and services",
    text: "Background workers and long-running services on Windows or Linux.",
    points: ["Windows Service or systemd", "Docker on Linux", "Logs in the browser"],
    rows: [
      { name: "email-worker", meta: "systemd · 2 instances", status: "Healthy", tone: "ok" },
      { name: "report-builder", meta: "windows-service · 1 instance", status: "Recovered", tone: "info" },
      { name: "queue-consumer", meta: "linux-docker · 4 instances", status: "Healthy", tone: "ok" },
    ],
  },
] satisfies {
  id: string;
  icon: typeof LayersIcon;
  title: string;
  text: string;
  points: string[];
  rows: { name: string; meta: string; status: string; tone: Tone }[];
}[];

/** Use cases as a switcher: pick one on the left and the console preview on the
 * right shows what it looks like running on Gwings. */
export function UseCases() {
  const [active, setActive] = useState(0);
  const current = CASES[active];
  if (!current) return null;

  return (
    <div className={styles.switcher}>
      <div className={styles.tabs} role="tablist" aria-label="Use cases">
        {CASES.map(({ id, icon: Icon, title, text }, i) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`usecase-tab-${id}`}
            aria-selected={i === active}
            aria-controls="usecase-panel"
            tabIndex={i === active ? 0 : -1}
            className={`${styles.tab} ${i === active ? styles.tabActive : ""}`}
            onClick={() => setActive(i)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowRight") {
                event.preventDefault();
                setActive((i + 1) % CASES.length);
              } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
                event.preventDefault();
                setActive((i + CASES.length - 1) % CASES.length);
              }
            }}
          >
            <span className={styles.tabIcon}>
              <Icon width={20} height={20} />
            </span>
            <span className={styles.tabText}>
              <strong>{title}</strong>
              <span>{text}</span>
            </span>
            <ArrowRightIcon className={styles.tabArrow} />
          </button>
        ))}
      </div>

      <div
        className={styles.panel}
        role="tabpanel"
        id="usecase-panel"
        aria-labelledby={`usecase-tab-${current.id}`}
        key={current.id}
      >
        <div className={styles.panelBar}>
          <span />
          <span />
          <span />
          <em>gwings · {current.title.toLowerCase()}</em>
        </div>
        <div className={styles.panelBody}>
          {current.rows.map((row) => (
            <div key={row.name} className={styles.row}>
              <span className={styles.rowIcon}>
                <current.icon width={16} height={16} />
              </span>
              <span className={styles.rowText}>
                <strong>{row.name}</strong>
                <span>{row.meta}</span>
              </span>
              <span className={`${styles.pill} ${styles[row.tone]}`}>{row.status}</span>
            </div>
          ))}
        </div>
        <ul className={styles.points}>
          {current.points.map((point) => (
            <li key={point}>
              <CheckCircledIcon /> {point}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
