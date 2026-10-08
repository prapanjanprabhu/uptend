export type ApprovalAction = "deploy" | "release" | "rollback" | "scale" | "restart" | "stop";
export type ApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "cancelled"
  | "failed";
export type ApprovalOrigin = "user" | "self_healing" | "ai" | "schedule";

export interface Approval {
  id: string;
  action: ApprovalAction;
  application_id: string;
  application_name: string | null;
  summary: string;
  payload: Record<string, unknown>;
  origin: ApprovalOrigin;
  reason: string | null;
  status: ApprovalStatus;
  requested_by_username: string | null;
  requested_at: string;
  expires_at: string;
  decided_by_username: string | null;
  decided_at: string | null;
  decision_note: string | null;
  result: Record<string, unknown> | null;
  incident_id: string | null;
}

export interface ApprovalList {
  items: Approval[];
  total: number;
}

export interface ApprovalPolicy {
  id: string;
  action: ApprovalAction;
  application_id: string | null;
  required: boolean;
  allow_self_approval: boolean;
  expires_minutes: number;
}

export interface ApprovalRequiredBody {
  approval_required: true;
  approval_id: string;
  message: string;
}

export const APPROVAL_ACTIONS: ApprovalAction[] = [
  "deploy",
  "release",
  "rollback",
  "scale",
  "restart",
  "stop",
];

export const ACTION_LABELS: Record<ApprovalAction, string> = {
  deploy: "Deploy",
  release: "Blue-green release",
  rollback: "Roll back",
  scale: "Scale",
  restart: "Restart instance",
  stop: "Stop instance",
};

export const STATUS_LABELS: Record<ApprovalStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  expired: "Expired",
  cancelled: "Cancelled",
  failed: "Failed",
};

export const ORIGIN_LABELS: Record<ApprovalOrigin, string> = {
  user: "Requested by a user",
  self_healing: "Proposed by automatic recovery",
  ai: "Suggested by the AI assistant",
  schedule: "Scheduled",
};

export function actionLabel(action: string): string {
  return ACTION_LABELS[action as ApprovalAction] ?? action;
}

export function statusLabel(status: string): string {
  return STATUS_LABELS[status as ApprovalStatus] ?? status;
}

export function originLabel(origin: string): string {
  return ORIGIN_LABELS[origin as ApprovalOrigin] ?? origin;
}

/** Type guard for the HTTP 202 body an action endpoint returns when an
 * approval policy covers the action (nothing has run yet). */
export function isApprovalPending(body: unknown): body is ApprovalRequiredBody {
  return (
    typeof body === "object" &&
    body !== null &&
    (body as { approval_required?: unknown }).approval_required === true &&
    typeof (body as { approval_id?: unknown }).approval_id === "string"
  );
}

export function approvalNotice(body: ApprovalRequiredBody): string {
  const message = (body.message ?? "").trim();
  return `${message || "This action needs approval before it runs."} Waiting for approval.`;
}

/** "in 5 min", "in 2 h 10 min", or "expired". */
export function expiresIn(expiresAt: string, now: number = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (Number.isNaN(ms)) return "—";
  if (ms <= 0) return "expired";
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours < 48) return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`;
  return `in ${Math.round(hours / 24)} days`;
}

export async function errorText(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}));
  return typeof body?.detail === "string" ? body.detail : fallback;
}
