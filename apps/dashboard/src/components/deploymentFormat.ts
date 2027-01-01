import type { DeploymentDetail, DeploymentStep } from "@/lib/types";

export type Tone = "success" | "danger" | "warning" | "info" | "muted";

export const TERMINAL_STATUSES = new Set(["succeeded", "failed", "rolled_back"]);

export const DEPLOYMENT_STATUS: Record<
  DeploymentDetail["status"],
  { label: string; icon: string; tone: Tone; spins?: boolean }
> = {
  pending: { label: "Queued", icon: "○", tone: "muted" },
  in_progress: { label: "In progress", icon: "⟳", tone: "info", spins: true },
  succeeded: { label: "Succeeded", icon: "✓", tone: "success" },
  failed: { label: "Failed", icon: "✕", tone: "danger" },
  rolled_back: { label: "Rolled back", icon: "↺", tone: "warning" },
};

export const STEP_ICON: Record<DeploymentStep["status"], string> = {
  pending: "",
  running: "⟳",
  succeeded: "✓",
  failed: "✕",
  skipped: "–",
};

export const INSTANCE_TONE: Record<string, Tone> = {
  running: "success",
  healthy: "success",
  starting: "info",
  stopped: "muted",
  failed: "danger",
  unhealthy: "danger",
};

const KIND_LABEL: Record<string, string> = {
  deploy: "Deploy",
  scale: "Scale",
  blue_green: "Blue-green switch",
  rollback: "Rollback",
};

/** Plain names for the Agent's step keys; unknown keys are tidied up instead. */
const STEP_LABEL: Record<string, string> = {
  checkout: "Fetch the code",
  snapshot: "Keep a copy for rollback",
  shared_dirs: "Link shared folders",
  node: "Prepare Node.js",
  dotnet: "Prepare .NET",
  restore: "Restore NuGet packages",
  publish: "Publish the .NET application",
  web_config: "Point web.config at .NET",
  iis_site: "Create the IIS site",
  iis_start: "Start the IIS site",
  iis_remove: "Remove the IIS site",
  python: "Prepare Python",
  venv: "Create the virtual environment",
  install: "Install dependencies",
  pip_install: "Install Python packages",
  build: "Build",
  build_or_pull: "Build or pull the image",
  django_check: "Check the Django project",
  migrate: "Run database migrations",
  collectstatic: "Collect static files",
  verify: "Verify the build",
  permissions: "Set file permissions",
  service_install: "Register the service",
  service_start: "Start the service",
  service_stop: "Stop the service",
  service_remove: "Remove the service",
  docker_check: "Check Docker",
  network: "Prepare the network",
  container_create: "Create the container",
  container_start: "Start the container",
  container_stop: "Stop the container",
  container_remove: "Remove the container",
  image_remove: "Remove the old image",
};

function tidy(key: string): string {
  const words = key.replace(/[_-]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? tidy(kind);
}

export function stepLabel(name: string): string {
  return STEP_LABEL[name] ?? tidy(name);
}

/** Milliseconds between two timestamps; `null` when either is missing or they run backwards. */
export function spanMs(started: string | null, finished: string | null): number | null {
  if (!started || !finished) return null;
  const ms = new Date(finished).getTime() - new Date(started).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = Math.round(seconds % 60);
  if (minutes < 60) return `${minutes}m ${rest}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** How long a step took, or has been running for when `now` is given. */
export function stepMs(step: DeploymentStep, now: number | null): number | null {
  const done = spanMs(step.started_at, step.finished_at);
  if (done !== null) return done;
  if (step.status === "running" && step.started_at && now !== null) {
    return Math.max(0, now - new Date(step.started_at).getTime());
  }
  return null;
}

/** Wall-clock length of the whole deployment, from the first step that started. */
export function totalMs(detail: DeploymentDetail, now: number | null): number | null {
  const starts = detail.steps
    .map((s) => s.started_at)
    .filter((v): v is string => Boolean(v))
    .map((v) => new Date(v).getTime());
  const start = starts.length ? Math.min(...starts) : new Date(detail.created_at).getTime();
  if (!TERMINAL_STATUSES.has(detail.status)) {
    return now === null ? null : Math.max(0, now - start);
  }
  const ends = detail.steps
    .map((s) => s.finished_at)
    .filter((v): v is string => Boolean(v))
    .map((v) => new Date(v).getTime());
  const end = ends.length ? Math.max(...ends) : new Date(detail.updated_at).getTime();
  return end >= start ? end - start : null;
}

export function startedAt(detail: DeploymentDetail): string {
  const first = detail.steps.find((s) => s.started_at);
  return first?.started_at ?? detail.created_at;
}
