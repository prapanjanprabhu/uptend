export interface CurrentUser {
  id: string;
  username: string;
  roles: string[];
  email?: string | null;
  organisation_id?: string | null;
  organisation_name?: string | null;
  /** True for platform staff (sees every organisation); false for a customer. */
  is_platform?: boolean;
}

export interface Server {
  id: string;
  name: string;
  hostname: string;
  os: "windows" | "linux";
  status: string;
  online: boolean;
  agent_version: string | null;
  last_seen_at: string | null;
  created_at: string;
}

export interface EnrollmentToken {
  id: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export type AdapterName = "windows-waitress-service" | "linux-docker" | "linux-systemd";

/**
 * The settings of a native application (the Windows service and Linux
 * systemd adapters). `runtime` says what it is: a Django project (python,
 * the default), a Node.js server (node), a static site the Agent serves
 * itself (static), or a .NET application such as ASP.NET Core (dotnet).
 * Only the fields of that runtime matter.
 */
export interface NativeSection {
  runtime?: "python" | "node" | "static" | "dotnet";
  // python: exactly one names the Python, an Uptend-managed version
  // ("3.12") the Agent installs, or the path of a Python on the server.
  python_version?: string | null;
  python_executable?: string | null;
  requirements_file: string;
  manage_py: string;
  wsgi_module?: string | null;
  settings_module?: string | null;
  static_dir?: string;
  media_dir?: string;
  log_dir?: string;
  // node / static: an Uptend-managed Node.js major version ("22").
  node_version?: string | null;
  /** null: run "build" if package.json has one; "": no build step. */
  build_script?: string | null;
  // node: `npm run <start_script>`, or `node <start_file> <start_args>`.
  start_script?: string | null;
  start_file?: string | null;
  start_args?: string[];
  // static: the folder holding index.html after the build.
  output_dir?: string | null;
  spa_fallback?: boolean;
  // dotnet: an Uptend-managed .NET channel ("10.0"); null: the one the
  // project targets. project_file: the project to publish (null: found in
  // the source); entry_assembly: a published .dll to run instead.
  dotnet_version?: string | null;
  project_file?: string | null;
  entry_assembly?: string | null;
  build_configuration?: string | null;
  // dotnet on Windows: "iis" runs each instance as an IIS site, serving
  // site_dir (a published site folder, such as a .NET Framework site's)
  // when set.
  hosting?: "service" | "iis";
  site_dir?: string | null;
}

export interface UptendYamlConfig {
  version: 1;
  name: string;
  adapter: AdapterName;
  server_id: string | null;
  server_ids?: string[];
  // Optional, not just in the type sense: the Control Plane falls back to
  // `{}` for a row whose stored config is missing/corrupted (see
  // ApplicationOut.from_model, `config=application.config or {}`), so a
  // real API response can omit every field below this line.
  source?: {
    type: "folder" | "git" | "dockerfile" | "image";
    location: string;
    // git: a branch, tag or full commit hash (empty: the default branch).
    ref?: string | null;
    // git only: sent with the access token; most hosts accept any.
    username?: string | null;
    // git only: the project's folder inside the repository.
    subdirectory?: string | null;
  };
  windows?: NativeSection | null;
  // Native Linux adapter (no Docker): same shape as `windows`, run as a
  // systemd service.
  linux_systemd?: NativeSection | null;
  linux?: {
    internal_port: number;
    env?: Record<string, string>;
    cpu_limit?: number | null;
    memory_limit_mb?: number | null;
  } | null;
  health?: {
    path: string;
    interval_seconds: number;
    timeout_seconds: number;
    healthy_threshold: number;
    unhealthy_threshold: number;
  };
  ports?: { start: number; end: number };
  replicas?: { min: number; max: number };
  domain?: { hostname: string; cert_path?: string | null; key_path?: string | null } | null;
  secrets?: string[];
  // Automatic recovery policy; the Control Plane applies defaults when absent.
  recovery?: RecoveryConfig;
}

export interface RecoveryConfig {
  max_restart_attempts: number;
  restart_cooldown_seconds: number;
  replace_failed_instances: boolean;
}

export interface Application {
  id: string;
  name: string;
  slug: string;
  adapter_type: AdapterName;
  server_id: string | null;
  config: UptendYamlConfig;
  port_range_start: number | null;
  port_range_end: number | null;
  min_replicas: number;
  max_replicas: number;
  desired_replicas: number;
  active_release_id: string | null;
  release_retention_count: number;
  created_at: string;
  updated_at: string;
  /** A Git source has an access token stored (the token itself is write-only). */
  source_token_set?: boolean;
}

export interface ValidationIssue {
  field: string;
  severity: "error" | "warning" | "info";
  message: string;
}

export interface ValidationResponse {
  ok: boolean;
  issues: ValidationIssue[];
}

export interface SecretKey {
  key: string;
  created_at: string;
  updated_at: string;
}

export interface DeployTriggerResponse {
  deployment_id: string;
  release_id: string;
  instance_id: string;
  port: number;
  service_name: string;
}

export interface DeploymentStep {
  name: string;
  status: "pending" | "running" | "succeeded" | "failed" | "skipped";
  started_at: string | null;
  finished_at: string | null;
}

export interface DeploymentLogEntry {
  step_id: string | null;
  level: string;
  message: string;
  created_at: string;
}

export interface DeploymentInstance {
  id: string;
  server_id: string;
  port: number;
  service_name: string | null;
  status: string;
}

export interface DeploymentDetail {
  id: string;
  application_id: string;
  release_id: string;
  release_version: string;
  status: "pending" | "in_progress" | "succeeded" | "failed" | "rolled_back";
  kind: string;
  failure_reason: string | null;
  instances: DeploymentInstance[];
  steps: DeploymentStep[];
  logs: DeploymentLogEntry[];
  created_at: string;
  updated_at: string;
}

export interface GatewaySyncResponse {
  ok: boolean;
  message: string;
}

export interface ScaleTriggerResponse {
  deployment_id: string;
  desired_replicas: number;
}

export interface Notification {
  id: string;
  notification_type: string;
  message: string;
  read_at: string | null;
  created_at: string;
}

/** GET /notifications/stats: counts over every notification, not just the newest 100. */
export interface NotificationStats {
  total: number;
  unread: number;
}

export interface ReleaseTriggerResponse {
  deployment_id: string;
  warnings: string[];
}

export interface Release {
  id: string;
  ref: string;
  status: string;
  is_active: boolean;
  created_at: string;
  /** Git sources: the commit the release was built from. */
  source_commit?: string | null;
}

export interface MetricsSnapshot {
  server_id: string;
  cpu_percent: number;
  memory_percent: number;
  disk_percent: number;
  recorded_at: string;
}

/** GET /metrics/servers: recent snapshots for every visible server, oldest first. */
export interface ServerMetrics {
  server_id: string;
  snapshots: MetricsSnapshot[];
}

export interface LogSource {
  id: string;
  type: "stdout" | "stderr" | "deployment";
  label: string;
  instance_id: string | null;
}

export interface LogChunk {
  lines: string[];
  size: number;
  end_offset: number;
  truncated: boolean;
  not_found: boolean;
}

export interface DeploymentSummary {
  id: string;
  application_id: string;
  application_name: string;
  release_version: string | null;
  status: string;
  kind: string;
  created_at: string;
  updated_at: string;
}

/** GET /deployments/stats: counts over every deployment, not just the newest 200. */
export interface DeploymentStats {
  total: number;
  by_status: Record<string, number>;
}

export interface UserSummary {
  id: string;
  username: string;
  email?: string | null;
  organisation_name?: string | null;
  roles: string[];
  is_active: boolean;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor_id: string | null;
  actor_username: string | null;
  action: string;
  target_type: string;
  target_id: string;
  detail: Record<string, unknown> | null;
  occurred_at: string;
}

export interface DBColumnInfo {
  name: string;
  type: string;
  nullable: boolean;
  primary_key: boolean;
  sensitive: boolean;
}

export interface DBEditableColumn {
  name: string;
  kind: "text" | "optional_text" | "select" | "boolean" | "json";
  multiline: boolean;
  choices: string[] | null;
}

export interface DBTableInfo {
  name: string;
  row_count: number;
  editable: boolean;
  deletable: boolean;
  single_column_pk: string | null;
  columns: DBColumnInfo[];
  editable_columns: DBEditableColumn[];
}

export interface DBRowsResponse {
  rows: Record<string, unknown>[];
  total: number;
  limit: number;
  offset: number;
}

export interface Instance {
  id: string;
  port: number;
  server_id: string;
  server_name: string;
  status: string;
  release_version: string;
  service_name: string | null;
  healthy: boolean | null;
  response_time_ms: number | null;
  last_checked_at: string | null;
  failure_reason: string | null;
  healing_attempts: number;
  created_at: string;
}
