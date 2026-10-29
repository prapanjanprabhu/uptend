import Link from "next/link";
import { cookies } from "next/headers";
import {
  ActivityLogIcon,
  ArrowRightIcon,
  BellIcon,
  Component1Icon,
  CrossCircledIcon,
  PlusIcon,
  RocketIcon,
  StackIcon,
} from "@radix-ui/react-icons";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import { hasPermission } from "@/lib/permissions";
import type {
  Application,
  CurrentUser,
  DeploymentSummary,
  Notification,
  Server,
} from "@/lib/types";

async function getJson<T>(path: string): Promise<T | null> {
  const cookieHeader = cookies().toString();
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}${path}`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      cache: "no-store",
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

const DEPLOYMENT_TONE: Record<string, string> = {
  succeeded: "success",
  failed: "danger",
  in_progress: "warning",
  rolled_back: "warning",
};

type Tone = "warning" | "error" | "success" | undefined;

function Card({
  label,
  value,
  tone,
  icon: Icon,
  href,
  hint,
}: {
  label: string;
  value: string | number;
  tone?: Tone;
  icon: React.ComponentType<{ width?: number | string; height?: number | string }>;
  href: string;
  hint: string;
}) {
  // The label and the value are the card's only two <div>s: the end-to-end
  // suite reads them by position. Icon, hint and link are spans/anchors.
  return (
    <div className="healer-card healer-metric" data-tone={tone}>
      <div className="healer-card-title">
        <span className="healer-metric-icon" aria-hidden="true">
          <Icon width={14} height={14} />
        </span>
        {label}
      </div>
      <div className="healer-metric-value">{value}</div>
      <Link href={href} className="healer-metric-hint">
        {hint}
        <ArrowRightIcon width={12} height={12} aria-hidden="true" />
      </Link>
    </div>
  );
}

function timeAgo(iso: string): string {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export default async function OverviewPage() {
  const [user, servers, applications, deployments, notifications] = await Promise.all([
    getJson<CurrentUser>("/auth/me"),
    getJson<Server[]>("/servers"),
    getJson<Application[]>("/applications"),
    getJson<DeploymentSummary[]>("/deployments"),
    getJson<Notification[]>("/notifications"),
  ]);

  const offline = servers === null || applications === null || deployments === null;

  const onlineServers = servers?.filter((s) => s.online).length ?? 0;
  const offlineServers = (servers?.length ?? 0) - onlineServers;
  const inProgressDeployments = deployments?.filter((d) => d.status === "in_progress").length ?? 0;
  const failedDeployments =
    deployments?.filter((d) => d.status === "failed" && isRecent(d.updated_at)).length ?? 0;
  const unread = notifications?.filter((n) => !n.read_at) ?? [];

  const needsAttention = offlineServers > 0 || failedDeployments > 0;
  const status = offline
    ? { tone: "warning", title: "Control Plane unreachable", text: "Showing partial data." }
    : needsAttention
      ? {
          tone: "danger",
          title: "Attention needed",
          text: [
            offlineServers > 0 && `${offlineServers} server${offlineServers > 1 ? "s" : ""} offline`,
            failedDeployments > 0 &&
              `${failedDeployments} failed deployment${failedDeployments > 1 ? "s" : ""} in the last 24h`,
          ]
            .filter(Boolean)
            .join(" · "),
        }
      : { tone: "success", title: "All systems operational", text: "Every server is reporting in." };

  const canCreate = user ? hasPermission(user.roles, "manage_servers") : false;

  return (
    <div>
      <section className="healer-hero" data-tone={status.tone} aria-label="System status">
        <div>
          <p className="healer-hero-eyebrow">
            {greeting()}
            {user ? `, ${user.username}` : ""}
          </p>
          <h1 className="healer-page-title healer-hero-title">Overview</h1>
          <p className="healer-hero-status">
            <span className="healer-hero-dot" aria-hidden="true" />
            <strong>{status.title}</strong>
            <span>— {status.text}</span>
          </p>
          <p className="healer-page-description" style={{ margin: "6px 0 0" }}>
            A summary of everything Healer currently manages.
          </p>
        </div>
        {canCreate && (
          <div className="healer-hero-actions">
            <Link href="/servers/new" className="healer-hero-action">
              <PlusIcon width={14} height={14} aria-hidden="true" /> Add server
            </Link>
            <Link href="/applications/new" className="healer-hero-action">
              <PlusIcon width={14} height={14} aria-hidden="true" /> New application
            </Link>
            <Link href="/deployments" className="healer-hero-action healer-hero-action-primary">
              <RocketIcon width={14} height={14} aria-hidden="true" /> Deploy
            </Link>
          </div>
        )}
      </section>

      {offline && (
        <div className="healer-error" style={{ marginTop: 12 }}>
          Could not reach the Control Plane — the numbers below may be incomplete.
        </div>
      )}

      <div className="healer-metric-grid">
        <Card
          label="Servers online"
          value={servers ? `${onlineServers} / ${servers.length}` : "—"}
          tone={servers && servers.length > 0 && offlineServers === 0 ? "success" : undefined}
          icon={StackIcon}
          href="/servers"
          hint="Manage servers"
        />
        <Card
          label="Applications"
          value={applications?.length ?? "—"}
          icon={Component1Icon}
          href="/applications"
          hint="View applications"
        />
        <Card
          label="Deployments in progress"
          value={inProgressDeployments}
          tone={inProgressDeployments > 0 ? "warning" : undefined}
          icon={RocketIcon}
          href="/deployments"
          hint="Open deployments"
        />
        <Card
          label="Recent failed deployments"
          value={failedDeployments}
          tone={failedDeployments > 0 ? "error" : undefined}
          icon={CrossCircledIcon}
          href="/deployments"
          hint="Investigate"
        />
        <Card
          label="Unread notifications"
          value={unread.length}
          tone={unread.length > 0 ? "warning" : undefined}
          icon={BellIcon}
          href="/health"
          hint="See health"
        />
      </div>

      <div className="healer-overview-grid">
        <div className="healer-card">
          <div className="healer-card-title">Recent deployments</div>
          {!deployments || deployments.length === 0 ? (
            <p className="healer-card-description">
              No deployments yet. Connect an application, then deploy it from the Deployments page.
            </p>
          ) : (
            <ul className="healer-issue-list">
              {deployments.slice(0, 8).map((d) => (
                <li
                  key={d.id}
                  className={`healer-issue healer-feed-item`}
                  data-tone={DEPLOYMENT_TONE[d.status] ?? "info"}
                >
                  <Link href={`/deployments/${d.id}`} className="healer-feed-link">
                    <span className="healer-issue-field">{d.application_name}</span>
                    {d.kind} — {d.status}
                  </Link>
                  <span className="healer-feed-time">{timeAgo(d.updated_at)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="healer-overview-side">
          <div className="healer-card">
            <div className="healer-card-title">Fleet</div>
            {!servers || servers.length === 0 ? (
              <p className="healer-card-description">No servers registered yet.</p>
            ) : (
              <ul className="healer-fleet">
                {servers.slice(0, 6).map((s) => (
                  <li key={s.id}>
                    <Link href={`/servers/${s.id}`} className="healer-fleet-row">
                      <span
                        className="healer-fleet-dot"
                        data-online={s.online || undefined}
                        aria-hidden="true"
                      />
                      <span className="healer-fleet-name">{s.name}</span>
                      <span className="healer-fleet-meta">
                        {s.os} · {s.online ? "online" : "offline"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="healer-card">
            <div className="healer-card-title">
              <ActivityLogIcon width={14} height={14} aria-hidden="true" /> Latest alerts
            </div>
            {unread.length === 0 ? (
              <p className="healer-card-description">You&apos;re all caught up.</p>
            ) : (
              <ul className="healer-fleet">
                {unread.slice(0, 4).map((n) => (
                  <li key={n.id} className="healer-alert-row">
                    <span>{n.message}</span>
                    <span className="healer-feed-time">{timeAgo(n.created_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function isRecent(iso: string): boolean {
  return Date.now() - new Date(iso).getTime() < 24 * 3600 * 1000;
}
