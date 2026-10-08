export type JobType =
  | "backup_check"
  | "digest"
  | "deploy"
  | "release"
  | "scale"
  | "rolling_restart";

export type JobStatus = "ok" | "failed" | "waiting_approval" | "started";

export interface JobTypeInfo {
  job_type: JobType;
  label: string;
  needs_application: boolean;
  description: string;
  params: Record<string, string>;
}

export interface Job {
  id: string;
  name: string;
  job_type: JobType;
  application_id: string | null;
  application_name: string | null;
  params: Record<string, unknown>;
  cron: string;
  timezone: string;
  enabled: boolean;
  next_run_at: string | null;
  upcoming: string[];
  last_run_at: string | null;
  last_status: JobStatus | null;
  last_message: string | null;
}

export interface JobCreate {
  name: string;
  job_type: JobType;
  application_id?: string;
  params: Record<string, unknown>;
  cron: string;
  timezone: string;
  enabled: boolean;
}

export interface JobUpdate {
  name?: string;
  params?: Record<string, unknown>;
  cron?: string;
  timezone?: string;
  enabled?: boolean;
}

export interface JobRun {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: string;
  message: string | null;
  result: Record<string, unknown> | null;
  triggered_by: string;
}

export interface CronPreview {
  valid: boolean;
  error: string | null;
  next_runs: string[];
}

export type ChannelType = "email" | "webhook" | "slack" | "teams";
export type Severity = "info" | "warning" | "critical";

export interface Channel {
  id: string;
  name: string;
  channel_type: ChannelType;
  enabled: boolean;
  config: Record<string, unknown>;
  last_status: string | null;
  last_error: string | null;
  last_sent_at: string | null;
  created_at: string;
}

export interface Rule {
  id: string;
  channel_id: string;
  channel_name: string;
  event_pattern: string;
  min_severity: Severity;
  application_id: string | null;
  enabled: boolean;
}

export interface EventInfo {
  event: string;
  meaning: string;
}

export interface Delivery {
  id: string;
  channel_id: string;
  channel_name: string;
  event: string;
  subject: string;
  status: "pending" | "sent" | "failed";
  attempts: number;
  created_at: string;
  sent_at: string | null;
  error: string | null;
}

export interface AppRef {
  id: string;
  name: string;
}

export const CHANNEL_TYPES: ChannelType[] = ["email", "webhook", "slack", "teams"];

export const CHANNEL_TYPE_LABELS: Record<ChannelType, string> = {
  email: "Email",
  webhook: "Webhook",
  slack: "Slack",
  teams: "Microsoft Teams",
};

export function channelTypeLabel(type: string): string {
  return CHANNEL_TYPE_LABELS[type as ChannelType] ?? type;
}

export const SEVERITIES: Severity[] = ["info", "warning", "critical"];

export const JOB_STATUS_LABELS: Record<string, string> = {
  ok: "Succeeded",
  failed: "Failed",
  waiting_approval: "Waiting for approval",
  started: "Started",
};

export function jobStatusLabel(status: string | null | undefined): string {
  if (!status) return "Never run";
  return JOB_STATUS_LABELS[status] ?? status;
}

export const SCHEDULE_PRESETS: { label: string; cron: string }[] = [
  { label: "Every 15 minutes", cron: "*/15 * * * *" },
  { label: "Every 6 hours", cron: "0 */6 * * *" },
  { label: "Every night at 02:00", cron: "0 2 * * *" },
  { label: "Every weekday at 08:00", cron: "0 8 * * 1-5" },
  { label: "Every Monday at 09:00", cron: "0 9 * * 1" },
  { label: "First of the month at 03:00", cron: "0 3 1 * *" },
];

export const COMMON_TIMEZONES = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Los_Angeles",
  "America/Sao_Paulo",
  "Europe/London",
  "Europe/Paris",
  "Europe/Berlin",
  "Europe/Moscow",
  "Africa/Johannesburg",
  "Asia/Dubai",
  "Asia/Kolkata",
  "Asia/Singapore",
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Australia/Sydney",
  "Pacific/Auckland",
];

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isInt(s: string): boolean {
  return /^\d+$/.test(s);
}

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

/** Plain-English summary of common 5-field cron expressions. Anything it
 * does not recognise is "Custom schedule" (the raw cron is shown beside it). */
export function describeCron(expression: string): string {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 5) return "Custom schedule";
  const [min, hour, dom, mon, dow] = parts as [string, string, string, string, string];

  const every = /^\*\/(\d+)$/;
  if (mon === "*" && dom === "*" && dow === "*") {
    if (min === "*" && hour === "*") return "Every minute";
    const m = every.exec(min);
    if (m && hour === "*") {
      const n = Number(m[1]);
      if (n >= 1) return n === 1 ? "Every minute" : `Every ${n} minutes`;
    }
    const h = every.exec(hour);
    if (h && isInt(min)) {
      const n = Number(h[1]);
      if (n >= 1) {
        const base = n === 1 ? "Every hour" : `Every ${n} hours`;
        return Number(min) === 0 ? base : `${base} at minute ${Number(min)}`;
      }
    }
    if (hour === "*" && isInt(min)) {
      return Number(min) === 0 ? "Every hour" : `Every hour at minute ${Number(min)}`;
    }
  }

  if (isInt(min) && isInt(hour) && Number(min) < 60 && Number(hour) < 24 && mon === "*") {
    const at = `${pad(Number(hour))}:${pad(Number(min))}`;
    if (dom === "*" && dow === "*") return `Daily at ${at}`;
    if (dom === "*" && (dow === "1-5" || dow === "MON-FRI")) return `Weekdays at ${at}`;
    if (dom === "*" && (dow === "0,6" || dow === "6,0")) return `Weekends at ${at}`;
    if (dom === "*" && isInt(dow) && Number(dow) <= 7) {
      return `Weekly on ${DAYS[Number(dow) % 7]} at ${at}`;
    }
    if (dow === "*" && isInt(dom) && Number(dom) >= 1 && Number(dom) <= 31) {
      return `Monthly on the ${ordinal(Number(dom))} at ${at}`;
    }
  }
  return "Custom schedule";
}

/** Reads a readable message from an error response (FastAPI `detail` may be
 * a string or a list of validation errors). */
export async function readError(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}));
  const detail = body?.detail;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0];
    if (first && typeof first.msg === "string") return first.msg;
  }
  return fallback;
}

export function approvalIdOf(result: Record<string, unknown> | null | undefined): string | null {
  const id = result?.approval_id;
  return typeof id === "string" && id ? id : null;
}
