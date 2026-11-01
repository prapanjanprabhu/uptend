"use client";

import { Fragment, useState } from "react";
import {
  CheckCircledIcon,
  CrossCircledIcon,
  CubeIcon,
  DashboardIcon,
  GlobeIcon,
  LockClosedIcon,
  PersonIcon,
  StackIcon,
} from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

type Node = { label: string; sub: string; icon: typeof StackIcon; managed?: boolean };

// Left of the application: who reaches it. Right of it: who manages it.
const TRAFFIC: Node[] = [
  { label: "End user", sub: "Browser or client", icon: PersonIcon },
  { label: "Nginx gateway", sub: "One central entry", icon: GlobeIcon },
];

const MANAGEMENT: Node[] = [
  { label: "Agent", sub: "On your server", icon: LockClosedIcon },
  { label: "Control plane", sub: "API + database", icon: StackIcon, managed: true },
  { label: "Dashboard", sub: "Web console", icon: DashboardIcon, managed: true },
  { label: "Administrator", sub: "You", icon: PersonIcon },
];

function NodeItem({ node, offline }: { node: Node; offline: boolean }) {
  const Icon = node.icon;
  const down = offline && node.managed;
  return (
    <div className={w.hNode} data-down={down || undefined}>
      <span className={w.hIcon}>
        <Icon width={22} height={22} />
      </span>
      <b>{node.label}</b>
      <small>{down ? "Offline" : node.sub}</small>
    </div>
  );
}

function Line({ kind, stalled }: { kind: "traffic" | "management"; stalled?: boolean }) {
  return (
    <span
      className={w.hLine}
      data-kind={kind}
      data-stalled={stalled || undefined}
      aria-hidden="true"
    />
  );
}

/** The two paths around one application. Traffic flows in from the left, the
 * management commands from the right. The switch simulates a control-plane
 * outage: the right side goes dark while the left keeps flowing. */
export function PathsDiagram() {
  const [offline, setOffline] = useState(false);

  return (
    <div className={w.hub} data-offline={offline || undefined}>
      <div className={w.hubBar}>
        <span className={w.hubStatus} role="status">
          {offline ? (
            <>
              <CrossCircledIcon /> Control plane offline. Your application is still serving users.
            </>
          ) : (
            <>
              <CheckCircledIcon /> Everything running normally.
            </>
          )}
        </span>
        <button
          type="button"
          className={w.pSwitch}
          role="switch"
          aria-checked={offline}
          onClick={() => setOffline((v) => !v)}
        >
          <span className={w.pSwitchTrack}>
            <i />
          </span>
          Simulate control-plane outage
        </button>
      </div>

      <div className={w.hubGrid}>
        <div className={w.hubHead} data-kind="traffic">
          User-traffic path
        </div>
        <div />
        <div className={w.hubHead} data-kind="management">
          Management path
        </div>

        <div className={w.hubSide}>
          {TRAFFIC.map((node, i) => (
            <Fragment key={node.label}>
              <NodeItem node={node} offline={offline} />
              <Line kind="traffic" />
              {i === TRAFFIC.length - 1 && null}
            </Fragment>
          ))}
        </div>

        <div className={w.hubApp}>
          <span className={w.hubAppIcon}>
            <CubeIcon width={26} height={26} />
          </span>
          <b>Your application</b>
          <span className={w.hubServing}>
            <i /> Serving traffic
          </span>
        </div>

        <div className={w.hubSide} data-side="management">
          {MANAGEMENT.map((node, i) => (
            <Fragment key={node.label}>
              <Line kind="management" stalled={offline} />
              <NodeItem node={node} offline={offline} />
              {i === MANAGEMENT.length - 1 && null}
            </Fragment>
          ))}
        </div>

        <p className={w.hubNote}>
          Gwings is never in this path, so users never wait on the console.
        </p>
        <div />
        <p className={w.hubNote}>
          Deploys, health checks, restarts and rollbacks are decided here.
        </p>
      </div>
    </div>
  );
}
