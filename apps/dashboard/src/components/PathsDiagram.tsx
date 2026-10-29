"use client";

import { useState } from "react";
import {
  CheckCircledIcon,
  CrossCircledIcon,
  GlobeIcon,
  LockClosedIcon,
  PersonIcon,
  StackIcon,
  DashboardIcon,
  CubeIcon,
} from "@radix-ui/react-icons";
import w from "@/components/welcome.module.css";

type Node = { label: string; sub: string; icon: typeof StackIcon; managed?: boolean };

const MANAGEMENT: Node[] = [
  { label: "Administrator", sub: "You", icon: PersonIcon },
  { label: "Dashboard", sub: "Web console", icon: DashboardIcon, managed: true },
  { label: "Control plane", sub: "API + database", icon: StackIcon, managed: true },
  { label: "Agent", sub: "On your server", icon: LockClosedIcon },
];

const TRAFFIC: Node[] = [
  { label: "End user", sub: "Browser or client", icon: PersonIcon },
  { label: "Nginx gateway", sub: "One central entry", icon: GlobeIcon },
];

function NodeCard({ node, offline }: { node: Node; offline: boolean }) {
  const Icon = node.icon;
  const down = offline && node.managed;
  return (
    <div className={w.pNode} data-down={down || undefined}>
      <span className={w.pIcon}>
        <Icon width={18} height={18} />
      </span>
      <span className={w.pText}>
        <b>{node.label}</b>
        <small>{down ? "Offline" : node.sub}</small>
      </span>
    </div>
  );
}

function Link({ stalled, grow = 1 }: { stalled?: boolean; grow?: number }) {
  return (
    <span
      className={w.pLink}
      data-stalled={stalled || undefined}
      style={{ flexGrow: grow }}
      aria-hidden="true"
    />
  );
}

/** One diagram for both paths. The switch simulates a control-plane outage:
 * the management lane goes dark while user traffic keeps flowing, which is the
 * point of keeping the two paths apart. */
export function PathsDiagram() {
  const [offline, setOffline] = useState(false);

  return (
    <div className={w.paths} data-offline={offline || undefined}>
      <div className={w.pBar}>
        <span className={w.pStatus} role="status">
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

      <div className={w.pCanvas}>
        <div className={w.pLanes}>
          <div className={w.pLane}>
            <span className={w.pLaneLabel} data-kind="management">
              Management path
            </span>
            <div className={w.pRow}>
              {MANAGEMENT.map((node, i) => (
                <span key={node.label} className={w.pRowItem}>
                  <NodeCard node={node} offline={offline} />
                  {i < MANAGEMENT.length - 1 && <Link stalled={offline} />}
                </span>
              ))}
            </div>
            <p>Deploys, health checks, restarts and rollbacks are decided here.</p>
          </div>

          <div className={w.pLane}>
            <span className={w.pLaneLabel} data-kind="traffic">
              User-traffic path
            </span>
            <div className={w.pRow}>
              {TRAFFIC.map((node, i) => (
                <span key={node.label} className={w.pRowItem} data-last={i === TRAFFIC.length - 1}>
                  <NodeCard node={node} offline={offline} />
                  {i < TRAFFIC.length - 1 && <Link grow={3} />}
                </span>
              ))}
            </div>
            <p>Healer is never in this path, so users never wait on the console.</p>
          </div>
        </div>

        <div className={w.pApp}>
          <span className={w.pAppIcon}>
            <CubeIcon width={22} height={22} />
          </span>
          <b>Your application</b>
          <small>on your servers</small>
          <span className={w.pServing}>
            <i /> Serving traffic
          </span>
        </div>
      </div>
    </div>
  );
}
