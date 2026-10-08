export type IncidentSeverity = "info" | "warning" | "critical";
export type IncidentStatus = "open" | "acknowledged" | "resolved";
export type IncidentResolution =
  | "auto_recovered"
  | "replaced"
  | "redeployed"
  | "manual"
  | "gave_up";

export interface Incident {
  id: string;
  application_id: string;
  application_name: string | null;
  instance_id: string | null;
  kind: string;
  severity: IncidentSeverity;
  status: IncidentStatus;
  title: string;
  summary: string | null;
  opened_at: string;
  acknowledged_at: string | null;
  resolved_at: string | null;
  resolution: IncidentResolution | null;
  auto_recovered: boolean;
  duration_seconds: number;
}

export interface IncidentEvent {
  id: string;
  occurred_at: string;
  event_type: string;
  message: string;
  detail: Record<string, unknown> | null;
  actor_username: string | null;
}

export interface IncidentDetail extends Incident {
  events: IncidentEvent[];
}

export interface IncidentList {
  items: Incident[];
  total: number;
}

export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  if (total < 60) return `${total}s`;
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return secs > 0 ? `${minutes}m ${secs}s` : `${minutes}m`;
}

/** "5m ago" style relative time. */
export function formatRelative(iso: string, now: number = Date.now()): string {
  const diff = Math.floor((now - new Date(iso).getTime()) / 1000);
  if (diff < 5) return "just now";
  return `${formatDuration(diff)} ago`;
}

export const SEVERITY_LABELS: Record<IncidentSeverity, string> = {
  info: "Info",
  warning: "Warning",
  critical: "Critical",
};

export const STATUS_LABELS: Record<IncidentStatus, string> = {
  open: "Open",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
};

export const RESOLUTION_LABELS: Record<IncidentResolution, string> = {
  auto_recovered: "Auto-recovered",
  replaced: "Instance replaced",
  redeployed: "Redeployed",
  manual: "Resolved manually",
  gave_up: "Healer gave up",
};

export function severityLabel(severity: string): string {
  return SEVERITY_LABELS[severity as IncidentSeverity] ?? severity;
}
export function statusLabel(status: string): string {
  return STATUS_LABELS[status as IncidentStatus] ?? status;
}
export function resolutionLabel(resolution: string | null): string {
  if (!resolution) return "—";
  return RESOLUTION_LABELS[resolution as IncidentResolution] ?? resolution;
}

/** Events performed by a person (as opposed to Healer acting on its own). */
export const HUMAN_EVENT_TYPES = new Set([
  "acknowledged",
  "comment",
  "resolved",
  "approval_approved",
  "approval_rejected",
]);

export function isHumanEvent(eventType: string): boolean {
  return HUMAN_EVENT_TYPES.has(eventType);
}
export function isAutomaticEvent(eventType: string): boolean {
  return !isHumanEvent(eventType);
}

export const EVENT_LABELS: Record<string, string> = {
  opened: "Opened",
  removed_from_routing: "Removed from routing",
  restart_attempted: "Restart attempted",
  restart_failed: "Restart failed",
  replaced: "Instance replaced",
  escalated: "Escalated",
  acknowledged: "Acknowledged",
  comment: "Comment",
  resolved: "Resolved",
  deployment_failed: "Deployment failed",
  approval_requested: "Approval requested",
  approval_approved: "Approval approved",
  approval_rejected: "Approval rejected",
  rollback_unavailable: "Rollback unavailable",
};

export function eventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? eventType.replace(/_/g, " ");
}

export type EventTone = "danger" | "warning" | "success" | "info" | "healing" | "neutral";

export const EVENT_META: Record<string, { icon: string; tone: EventTone }> = {
  opened: { icon: "!", tone: "danger" },
  removed_from_routing: { icon: "⏏", tone: "warning" },
  restart_attempted: { icon: "⟳", tone: "healing" },
  restart_failed: { icon: "✕", tone: "danger" },
  replaced: { icon: "⇄", tone: "healing" },
  escalated: { icon: "▲", tone: "danger" },
  acknowledged: { icon: "✓", tone: "info" },
  comment: { icon: "✎", tone: "neutral" },
  resolved: { icon: "✓", tone: "success" },
  deployment_failed: { icon: "✕", tone: "danger" },
  approval_requested: { icon: "?", tone: "warning" },
  approval_approved: { icon: "✓", tone: "success" },
  approval_rejected: { icon: "✕", tone: "danger" },
  rollback_unavailable: { icon: "⊘", tone: "warning" },
};

export function eventMeta(eventType: string): { icon: string; tone: EventTone } {
  return EVENT_META[eventType] ?? { icon: "●", tone: "neutral" };
}

export function approvalIdOf(event: IncidentEvent): string | null {
  const id = event.detail?.approval_id;
  return typeof id === "string" && id ? id : null;
}

export async function responseError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}));
  return typeof body?.detail === "string" ? body.detail : fallback;
}
