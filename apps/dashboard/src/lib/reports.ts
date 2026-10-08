// Types and formatters for the Operations reports page (see /reports/* in the Control Plane).

export interface ReportSummary {
  period: { days: number; from: string; to: string };
  overall_availability_pct: number | null;
  incidents: {
    total: number;
    open: number;
    by_severity: { info: number; warning: number; critical: number };
    resolved: number;
    auto_recovered: number;
    auto_recovery_rate_pct: number | null;
    mttr_seconds: number | null;
    longest_seconds: number | null;
    mtbf_seconds: number | null;
  };
  deployments: {
    total: number;
    succeeded: number;
    failed: number;
    failure_rate_pct: number | null;
    avg_duration_seconds: number | null;
    by_kind: Record<string, { succeeded: number; failed: number }>;
  };
  approvals: {
    total: number;
    by_status: Record<string, number>;
    avg_wait_seconds: number | null;
  };
  applications: ApplicationReport[];
}

export interface ApplicationReport {
  id: string;
  name: string;
  availability_pct: number | null;
  checks: number;
  avg_response_ms: number | null;
  incidents: number;
  open_incidents: number;
  mttr_seconds: number | null;
  deployments: number;
  failed_deployments: number;
}

export interface AvailabilityDay {
  day: string;
  availability_pct: number | null;
  checks: number;
}

export interface AvailabilityEntry {
  checks: number;
  healthy: number;
  availability_pct: number | null;
  avg_response_ms: number | null;
  series: AvailabilityDay[];
}

export type AvailabilityReport = Record<string, AvailabilityEntry>;

export interface CapacityDay {
  day: string;
  cpu_avg: number | null;
  cpu_max: number | null;
  memory_avg: number | null;
  memory_max: number | null;
  disk_avg: number | null;
  disk_max: number | null;
}

export interface ServerCapacity {
  server_id: string;
  name: string;
  latest: CapacityDay | null;
  series: CapacityDay[];
  cpu_trend_per_day: number | null;
  memory_trend_per_day: number | null;
  disk_trend_per_day: number | null;
  disk_days_to_full: number | null;
  warnings: string[];
}

export interface CostServer {
  server_id: string;
  name: string;
  monthly_cost: number | null;
  currency: string | null;
  running_instances: number;
  idle: boolean;
}

export interface CostReport {
  currency: string | null;
  mixed_currencies: boolean;
  servers: CostServer[];
  applications: { id: string; name: string; monthly_cost: number | null }[];
  total_monthly_cost: number | null;
}

export const PERIODS = [7, 30, 90] as const;

export function formatDurationShort(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "n/a";
  if (seconds < 60) return `${Math.round(seconds)} s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86400) return `${trim(seconds / 3600)} h`;
  return `${trim(seconds / 86400)} d`;
}

function trim(n: number): string {
  return String(Math.round(n * 10) / 10);
}

export function formatPct(value: number | null | undefined, digits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(digits)}%`;
}

export function formatMoney(value: number | null | undefined, currency: string | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (currency && /^[A-Za-z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: currency.toUpperCase(),
      }).format(value);
    } catch {
      /* fall through */
    }
  }
  return value.toFixed(2) + (currency ? ` ${currency}` : "");
}

export function formatMs(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return `${Math.round(value)} ms`;
}

export type Tone = "good" | "warn" | "bad" | "none";

export function availabilityTone(pct: number | null | undefined): Tone {
  if (pct === null || pct === undefined) return "none";
  if (pct >= 99.9) return "good";
  if (pct >= 99) return "warn";
  return "bad";
}

export const TONE_LABEL: Record<Tone, string> = {
  good: "Good",
  warn: "Degraded",
  bad: "Poor",
  none: "No data",
};

/** Describe a capacity trend in words. */
export function trendText(
  resource: string,
  perDay: number | null,
  daysToFull: number | null = null,
): string {
  if (perDay === null || perDay === undefined) return `${resource}: not enough data for a trend`;
  const abs = Math.abs(perDay);
  if (abs < 0.05) return `${resource} is stable`;
  const dir = perDay > 0 ? "growing" : "shrinking";
  let text = `${resource} ${dir} ${abs.toFixed(1)} points/day`;
  if (perDay > 0 && daysToFull !== null && daysToFull !== undefined) {
    text += ` — about ${Math.round(daysToFull)} days until full`;
  }
  return text;
}

/** Escape one CSV field (RFC 4180) and neutralise spreadsheet formulas. */
export function csvEscape(value: unknown): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+@]/.test(s) || (/^-/.test(s) && !/^-?\d+(\.\d+)?$/.test(s))) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvEscape).join(",")).join("\r\n") + "\r\n";
}

export function summaryCsv(summary: ReportSummary): string {
  return toCsv(
    [
      "application",
      "availability_pct",
      "checks",
      "avg_response_ms",
      "incidents",
      "open_incidents",
      "mttr_seconds",
      "deployments",
      "failed_deployments",
    ],
    summary.applications.map((a) => [
      a.name,
      a.availability_pct,
      a.checks,
      a.avg_response_ms,
      a.incidents,
      a.open_incidents,
      a.mttr_seconds,
      a.deployments,
      a.failed_deployments,
    ]),
  );
}

export function costCsv(report: CostReport): string {
  const servers = report.servers.map((s) => [
    "server",
    s.name,
    s.monthly_cost,
    s.currency ?? report.currency ?? "",
    s.running_instances,
    s.idle ? "idle" : "",
  ]);
  const apps = report.applications.map((a) => [
    "application",
    a.name,
    a.monthly_cost,
    report.currency ?? "",
    "",
    "",
  ]);
  return toCsv(
    ["type", "name", "monthly_cost", "currency", "running_instances", "flag"],
    [...servers, ...apps],
  );
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
