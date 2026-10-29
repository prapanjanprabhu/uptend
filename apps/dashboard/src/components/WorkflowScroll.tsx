"use client";

import { useEffect, useRef, useState } from "react";
import w from "@/components/welcome.module.css";

const STEPS = [
  {
    title: "Enroll a server",
    short: "Enroll",
    text: "Register a Windows or Linux host and run the one-time command it shows you. The agent connects outward to Healer, so no inbound ports are opened.",
    code: "$ healer-agent enroll \\\n    --token ••••-••••\n\n✓ agent connected",
  },
  {
    title: "Connect your application",
    short: "Connect",
    text: "Point Healer at a folder or Git repository and describe it in a small healer.yaml. It is validated before anything is deployed.",
    code: "name: erp-web\nadapter: linux-docker\nhealth:\n  path: /health",
  },
  {
    title: "Deploy a release",
    short: "Deploy",
    text: "Choose how many instances to run. Healer starts the new release beside the old one and switches traffic only once it is healthy.",
    code: "✓ release 2.4.1 built\n✓ 3/3 instances started\n✓ traffic switched",
  },
  {
    title: "Watch it heal itself",
    short: "Heal",
    text: "Health checks run continuously. A failed instance is restarted or replaced automatically, and you are alerted only if recovery fails.",
    code: "09:41:02 erp-web#2 failed\n09:41:03 restarting…\n09:41:07 erp-web#2 healthy ✓",
  },
];

const RING = 2 * Math.PI * 44;

/** Sticky-left, scrolling-right walkthrough. The left panel stays in place and
 * only its step number, ring and label change; the right column scrolls and the
 * step nearest the middle of the screen becomes the active one. On narrow
 * screens it collapses to a plain stacked list. */
export function WorkflowScroll() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const index = Number((entry.target as HTMLElement).dataset.index);
            if (!Number.isNaN(index)) setActive(index);
          }
        }
      },
      { rootMargin: "-42% 0px -42% 0px" },
    );
    refs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, []);

  function jump(index: number) {
    refs.current[index]?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const current = STEPS[active];

  return (
    <div className={w.wf}>
      <div className={w.wfLeft}>
        <div className={w.wfSticky}>
          <span className={w.kicker}>The workflow</span>
          <h2>From a bare server to a live app.</h2>
          <p>
            Three steps are one-time setup for an application. After that, releasing a new version
            is just the third step again.
          </p>

          <div className={w.wfCounter} aria-live="polite">
            <svg viewBox="0 0 100 100" className={w.wfRing} aria-hidden="true">
              <circle cx="50" cy="50" r="44" className={w.wfTrack} />
              <circle
                cx="50"
                cy="50"
                r="44"
                className={w.wfBar}
                strokeDasharray={RING}
                strokeDashoffset={RING * (1 - (active + 1) / STEPS.length)}
              />
            </svg>
            <span className={w.wfNumber}>{active + 1}</span>
            <span className={w.wfOf}>
              of {STEPS.length}
              <b>{current?.short}</b>
            </span>
          </div>

          <div className={w.wfDots} role="tablist" aria-label="Workflow steps">
            {STEPS.map((step, i) => (
              <button
                key={step.title}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-label={`Step ${i + 1}: ${step.title}`}
                data-active={i === active || undefined}
                onClick={() => jump(i)}
              />
            ))}
          </div>
        </div>
      </div>

      <ol className={w.wfSteps}>
        {STEPS.map((step, i) => (
          <li
            key={step.title}
            ref={(el) => {
              refs.current[i] = el;
            }}
            data-index={i}
            data-active={i === active || undefined}
            className={w.wfStep}
          >
            <span className={w.wfBubble}>{i + 1}</span>
            <div className={w.wfCard}>
              <h3>{step.title}</h3>
              <p>{step.text}</p>
              <pre className={w.snippet}>{step.code}</pre>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
