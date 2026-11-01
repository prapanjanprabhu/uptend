"use client";

import { useEffect, useRef, useState } from "react";
import {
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

/** Use cases that advance by themselves as the visitor scrolls: the section pins in
 * place and shows one use case at a time, swapping to the next as the scroll
 * progresses through a tall track. Nothing to click. */
export function UseCases() {
  const [active, setActive] = useState(0);
  const trackRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const track = trackRef.current;
      const stage = stageRef.current;
      if (!track || !stage) return;
      const stickyTop = parseFloat(getComputedStyle(stage).top) || 0;
      const range = track.offsetHeight - stage.offsetHeight;
      if (range <= 0) return;
      const progress = Math.min(1, Math.max(0, (stickyTop - track.getBoundingClientRect().top) / range));
      setActive(Math.min(CASES.length - 1, Math.floor(progress * CASES.length)));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const current = CASES[active];
  if (!current) return null;
  const Icon = current.icon;

  return (
    <div className={styles.track} ref={trackRef}>
      <div className={styles.stage} ref={stageRef}>
        <div className={styles.switcher} aria-live="polite">
          <div className={styles.feature} key={`feature-${current.id}`}>
            <span className={styles.step}>
              <b>0{active + 1}</b> / 0{CASES.length}
            </span>
            <span className={styles.featureIcon}>
              <Icon width={26} height={26} />
            </span>
            <h3>{current.title}</h3>
            <p>{current.text}</p>
            <div className={styles.dots} aria-hidden="true">
              {CASES.map((c, i) => (
                <span key={c.id} className={i === active ? styles.dotActive : undefined} />
              ))}
            </div>
          </div>

          <div className={styles.panel} key={`panel-${current.id}`}>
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
                    <Icon width={16} height={16} />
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
      </div>
    </div>
  );
}
