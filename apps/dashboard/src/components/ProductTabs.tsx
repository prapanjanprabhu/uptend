"use client";

import { useEffect, useRef, useState } from "react";
import {
  CounterClockwiseClockIcon,
  MixerHorizontalIcon,
  RocketIcon,
  UpdateIcon,
} from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

type TabId = "deploy" | "scale" | "heal" | "rollback";

const TABS: {
  id: TabId;
  label: string;
  icon: typeof RocketIcon;
  title: string;
  text: string;
}[] = [
  {
    id: "deploy",
    label: "Deploy",
    icon: RocketIcon,
    title: "Ship a release in one click",
    text: "Healer validates your configuration, starts the new release beside the old one and switches traffic only when it is healthy.",
  },
  {
    id: "scale",
    label: "Scale",
    icon: MixerHorizontalIcon,
    title: "Add capacity instantly",
    text: "Choose how many instances to run within your limits. Healer converges to the number you set. Try it.",
  },
  {
    id: "heal",
    label: "Heal",
    icon: UpdateIcon,
    title: "Recover without a pager",
    text: "A failed instance is restarted or replaced automatically. Press the button to simulate a failure.",
  },
  {
    id: "rollback",
    label: "Roll back",
    icon: CounterClockwiseClockIcon,
    title: "Undo a bad release in seconds",
    text: "Every release is kept. Switch back to the previous one with a single action.",
  },
];

function DeployDemo() {
  const steps = [
    "Validate configuration",
    "Build release 2.4.1",
    "Start new instances",
    "Switch traffic",
  ];
  const [done, setDone] = useState(0);

  useEffect(() => {
    const id = setInterval(() => setDone((d) => (d >= steps.length + 1 ? 0 : d + 1)), 1100);
    return () => clearInterval(id);
  }, [steps.length]);

  return (
    <div className={w.demoBody}>
      <ul className={w.checklist}>
        {steps.map((step, i) => {
          const state = done > i ? "done" : done === i ? "active" : "todo";
          return (
            <li key={step} data-state={state}>
              <span className={w.checkDot}>{state === "done" ? "✓" : ""}</span>
              {step}
            </li>
          );
        })}
      </ul>
      <div className={w.progress} aria-hidden="true">
        <i style={{ width: `${Math.min(100, (done / steps.length) * 100)}%` }} />
      </div>
    </div>
  );
}

function ScaleDemo() {
  const [count, setCount] = useState(2);
  return (
    <div className={w.demoBody}>
      <div className={w.scaleRow}>
        <button
          type="button"
          aria-label="Remove instance"
          onClick={() => setCount((c) => Math.max(1, c - 1))}
        >
          −
        </button>
        <span className={w.scaleCount}>
          {count} <small>{count === 1 ? "instance" : "instances"}</small>
        </span>
        <button
          type="button"
          aria-label="Add instance"
          onClick={() => setCount((c) => Math.min(8, c + 1))}
        >
          +
        </button>
      </div>
      <div className={w.instances}>
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className={w.instance}>
            #{i + 1}
          </span>
        ))}
      </div>
    </div>
  );
}

type HealState = "healthy" | "failed" | "healing";

function HealDemo() {
  const [state, setState] = useState<HealState>("healthy");
  const [log, setLog] = useState<string[]>(["erp-web#2 healthy"]);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    const pending = timers.current;
    return () => pending.forEach(clearTimeout);
  }, []);

  function simulate() {
    if (state !== "healthy") return;
    setState("failed");
    setLog(["erp-web#2 health check failed"]);
    timers.current.push(
      setTimeout(() => {
        setState("healing");
        setLog((l) => [...l, "restarting instance…"]);
      }, 900),
      setTimeout(() => {
        setState("healthy");
        setLog((l) => [...l, "erp-web#2 healthy ✓"]);
      }, 2400),
    );
  }

  return (
    <div className={w.demoBody}>
      <div className={w.healRow}>
        <span>
          <b>erp-web#2</b>
          <small>windows-service</small>
        </span>
        <span className={w.statePill} data-state={state}>
          {state === "healthy" ? "Healthy" : state === "failed" ? "Failed" : "Healing"}
        </span>
      </div>
      <pre className={w.miniLog}>{log.join("\n")}</pre>
      <button
        type="button"
        className={w.demoButton}
        onClick={simulate}
        disabled={state !== "healthy"}
      >
        Simulate failure
      </button>
    </div>
  );
}

function RollbackDemo() {
  const [active, setActive] = useState("2.4.1");
  const releases = ["2.4.1", "2.4.0", "2.3.9"];
  return (
    <div className={w.demoBody}>
      <ul className={w.releases}>
        {releases.map((version) => (
          <li key={version} data-active={version === active || undefined}>
            <span>
              <b>{version}</b>
              <small>{version === active ? "active release" : "previous release"}</small>
            </span>
            {version === active ? (
              <span className={w.statePill} data-state="healthy">
                Live
              </span>
            ) : (
              <button type="button" className={w.demoButton} onClick={() => setActive(version)}>
                Roll back
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const DEMOS: Record<TabId, () => React.ReactElement> = {
  deploy: DeployDemo,
  scale: ScaleDemo,
  heal: HealDemo,
  rollback: RollbackDemo,
};

/** Interactive product tour: four tabs, each with a small working demo. */
export function ProductTabs() {
  const [tab, setTab] = useState<TabId>("deploy");
  const current = TABS.find((t) => t.id === tab);
  const Demo = DEMOS[tab];

  return (
    <div className={w.tour}>
      <div className={w.tabList} role="tablist" aria-label="Product tour">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`panel-${id}`}
            data-active={tab === id || undefined}
            onClick={() => setTab(id)}
          >
            <Icon width={16} height={16} /> {label}
          </button>
        ))}
      </div>
      <div
        className={w.tourBody}
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
      >
        <div className={w.tourText}>
          <h3>{current?.title}</h3>
          <p>{current?.text}</p>
        </div>
        <div className={w.demo}>
          <Demo key={tab} />
        </div>
      </div>
    </div>
  );
}
