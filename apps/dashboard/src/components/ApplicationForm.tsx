"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { gitAddressProblem, gitOrigin } from "@/lib/git";
import { AGENT_STATUS_LABEL, agentStatus } from "@/lib/agentStatus";
import type { AdapterName, NativeSection, UptendYamlConfig, Server } from "@/lib/types";
import { StatusBadge, type HealthState } from "@/components/StatusBadge";
import { DEFAULT_MANAGED_PYTHON, MANAGED_PYTHON_VERSIONS, managedPythonLabel } from "@/lib/python";
import {
  DEFAULT_MANAGED_NODE,
  MANAGED_NODE_VERSIONS,
  managedNodeLabel,
  type NativeRuntimeName,
} from "@/lib/node";
import {
  MANAGED_DOTNET_VERSIONS,
  dotnetSourceOf,
  managedDotnetLabel,
  type DotnetHosting,
  type DotnetSource,
} from "@/lib/dotnet";
import {
  FolderAnalysis,
  applyEnvPlan,
  plannedSecretNames,
  type DetectedSettings,
  type EnvPlan,
  type FolderAnalysisResult,
} from "@/components/FolderAnalysis";

type NativeRuntime = NativeSection;

const DEFAULT_WINDOWS: NativeRuntime = {
  python_version: DEFAULT_MANAGED_PYTHON,
  python_executable: "",
  requirements_file: "requirements.txt",
  manage_py: "manage.py",
  wsgi_module: "",
  settings_module: "",
  node_version: DEFAULT_MANAGED_NODE,
  build_script: null,
  start_script: "start",
  start_file: "",
  start_args: [],
  output_dir: "dist",
  spa_fallback: false,
  // "": the .NET version the project targets.
  dotnet_version: "",
  project_file: "",
  entry_assembly: "",
  build_configuration: "",
  site_dir: "",
};

/** auto: "build" if package.json has it; none: no build; script: a named one. */
export type BuildMode = "auto" | "none" | "script";
/** script: `npm run <start_script>`; file: `node <start_file>`. */
export type StartMode = "script" | "file";

function buildModeOf(buildScript: string | null | undefined): BuildMode {
  if (buildScript === "") return "none";
  return buildScript ? "script" : "auto";
}

/**
 * The native section to save for the chosen kind of application: only the
 * settings that kind uses, so a Node.js application carries no Django
 * modules and a Django one no Node.js settings.
 */
export function nativeSectionToSave(
  kind: NativeRuntimeName,
  section: NativeRuntime,
  choices: {
    pythonSource: "managed" | "server";
    buildMode: BuildMode;
    startMode: StartMode;
    dotnetSource?: DotnetSource;
    /** Only a Windows server hosts under IIS; elsewhere it is a service. */
    dotnetHosting?: DotnetHosting;
  },
): NativeRuntime {
  const shared = {
    requirements_file: section.requirements_file,
    manage_py: section.manage_py,
    ...(section.log_dir ? { log_dir: section.log_dir } : {}),
  };
  if (kind === "dotnet") {
    const iis = choices.dotnetHosting === "iis";
    // A published site folder is only for IIS to serve.
    const site = iis && choices.dotnetSource === "site";
    const published = choices.dotnetSource === "published";
    const built = !published && !site;
    return {
      ...shared,
      runtime: "dotnet",
      dotnet_version: section.dotnet_version || null,
      project_file: built ? (section.project_file ?? "").trim() || null : null,
      entry_assembly: published ? (section.entry_assembly ?? "").trim() : null,
      build_configuration: built ? (section.build_configuration ?? "").trim() || null : null,
      hosting: iis ? "iis" : "service",
      site_dir: site ? (section.site_dir ?? "").trim() || "." : null,
      ...(section.media_dir ? { media_dir: section.media_dir } : {}),
    };
  }
  if (kind === "python") {
    return {
      ...shared,
      runtime: "python",
      python_version:
        choices.pythonSource === "managed"
          ? section.python_version || DEFAULT_MANAGED_PYTHON
          : null,
      python_executable: choices.pythonSource === "managed" ? null : section.python_executable,
      wsgi_module: section.wsgi_module,
      settings_module: section.settings_module,
      ...(section.static_dir ? { static_dir: section.static_dir } : {}),
      ...(section.media_dir ? { media_dir: section.media_dir } : {}),
    };
  }
  const build_script =
    choices.buildMode === "auto"
      ? null
      : choices.buildMode === "none"
        ? ""
        : (section.build_script ?? "").trim() || "build";
  if (kind === "node") {
    const byFile = choices.startMode === "file";
    return {
      ...shared,
      runtime: "node",
      node_version: section.node_version || DEFAULT_MANAGED_NODE,
      build_script,
      start_script: byFile ? null : (section.start_script ?? "").trim() || "start",
      start_file: byFile ? (section.start_file ?? "").trim() : null,
      start_args: byFile ? (section.start_args ?? []) : [],
    };
  }
  return {
    ...shared,
    runtime: "static",
    // No version: the folder already holds the site's files, nothing to build.
    node_version: section.node_version || null,
    build_script: section.node_version ? build_script : null,
    output_dir: (section.output_dir ?? "").trim() || ".",
    spa_fallback: Boolean(section.spa_fallback),
  };
}

// The native Linux adapter takes the same settings as the Windows one; only
// the suggested path of a Python already on the server differs.
const LINUX_SYSTEM_PYTHON = "/usr/bin/python3";

/**
 * Where the Python a release's virtualenv is built from comes from: a version
 * the Agent installs itself, or an interpreter already on the server.
 */
type PythonSource = "managed" | "server";

const DEFAULT_LINUX: NonNullable<UptendYamlConfig["linux"]> = {
  internal_port: 8000,
  env: {},
  cpu_limit: null,
  memory_limit_mb: null,
};

function envTextFrom(env: Record<string, string> | undefined): string {
  return Object.entries(env ?? {})
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

export function ApplicationForm({
  applicationId,
  initialConfig,
  sourceTokenSet = false,
}: {
  /** Present only in edit mode — PATCHes this application instead of POSTing a new one. */
  applicationId?: string;
  initialConfig?: UptendYamlConfig;
  /** Edit mode: the saved Git source already has an access token stored. */
  sourceTokenSet?: boolean;
}) {
  const router = useRouter();
  const isEdit = Boolean(applicationId);
  const [servers, setServers] = useState<Server[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [name, setName] = useState(initialConfig?.name ?? "");
  const [adapter, setAdapter] = useState<AdapterName>(
    initialConfig?.adapter ?? "windows-waitress-service",
  );
  const [serverIds, setServerIds] = useState<string[]>(
    initialConfig?.server_ids?.length
      ? initialConfig.server_ids
      : initialConfig?.server_id
        ? [initialConfig.server_id]
        : [],
  );
  const serverId = serverIds[0] ?? "";
  function toggleServer(id: string) {
    setServerIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
    setAcknowledgeNoAgent(false);
  }
  const [sourceType, setSourceType] = useState<"folder" | "git" | "dockerfile" | "image">(
    initialConfig?.source?.type ?? "folder",
  );
  const [sourceLocation, setSourceLocation] = useState(initialConfig?.source?.location ?? "");
  // Git sources: branch/tag/commit, the folder inside the repository, and
  // the access token. The token is write-only: typed here, sent once to
  // the Control Plane after the application is saved, never read back.
  const [sourceRef, setSourceRef] = useState(initialConfig?.source?.ref ?? "");
  const [sourceSubdirectory, setSourceSubdirectory] = useState(
    initialConfig?.source?.subdirectory ?? "",
  );
  const [sourceUsername, setSourceUsername] = useState(initialConfig?.source?.username ?? "");
  const [sourceToken, setSourceToken] = useState("");
  const [removeToken, setRemoveToken] = useState(false);
  // One state object for the native-Python settings of BOTH the Windows and
  // the Linux-systemd adapter (they are the same fields). It keeps both the
  // managed version and the server path, so switching between the two
  // choices loses neither; only the chosen one is saved.
  const savedRuntime = initialConfig?.windows ?? initialConfig?.linux_systemd ?? null;
  const [windows, setWindows] = useState<NativeRuntime>(() => {
    const base =
      savedRuntime ??
      (initialConfig?.adapter === "linux-systemd"
        ? { ...DEFAULT_WINDOWS, python_executable: LINUX_SYSTEM_PYTHON }
        : DEFAULT_WINDOWS);
    return {
      ...DEFAULT_WINDOWS,
      ...base,
      python_version: base.python_version || DEFAULT_MANAGED_PYTHON,
      python_executable: base.python_executable ?? "",
      // A saved static site without a Node.js version is plain files.
      node_version:
        savedRuntime?.runtime === "static"
          ? (base.node_version ?? null)
          : base.node_version || DEFAULT_MANAGED_NODE,
    };
  });
  const [runtimeKind, setRuntimeKind] = useState<NativeRuntimeName>(
    savedRuntime?.runtime ?? "python",
  );
  const [buildMode, setBuildMode] = useState<BuildMode>(buildModeOf(savedRuntime?.build_script));
  const [dotnetSource, setDotnetSource] = useState<DotnetSource>(
    dotnetSourceOf(savedRuntime ?? {}),
  );
  const [dotnetHosting, setDotnetHosting] = useState<DotnetHosting>(
    savedRuntime?.hosting === "iis" ? "iis" : "service",
  );
  const [startMode, setStartMode] = useState<StartMode>(
    savedRuntime?.start_file ? "file" : "script",
  );
  // Typed as one line; split into arguments when saved.
  const [startArgsText, setStartArgsText] = useState((savedRuntime?.start_args ?? []).join(" "));
  // A saved application that points at a server path keeps doing so;
  // everything else starts on an Uptend-managed Python.
  const [pythonSource, setPythonSource] = useState<PythonSource>(
    savedRuntime && !savedRuntime.python_version && savedRuntime.python_executable
      ? "server"
      : "managed",
  );
  const [linux, setLinux] = useState(initialConfig?.linux ?? DEFAULT_LINUX);
  const [envText, setEnvText] = useState(envTextFrom(initialConfig?.linux?.env));
  const [cpuLimit, setCpuLimit] = useState(initialConfig?.linux?.cpu_limit?.toString() ?? "");
  const [memoryLimitMb, setMemoryLimitMb] = useState(
    initialConfig?.linux?.memory_limit_mb?.toString() ?? "",
  );
  const [healthPath, setHealthPath] = useState(initialConfig?.health?.path ?? "/health/");
  const [healthIntervalSeconds, setHealthIntervalSeconds] = useState(
    initialConfig?.health?.interval_seconds ?? 10,
  );
  const [healthTimeoutSeconds, setHealthTimeoutSeconds] = useState(
    initialConfig?.health?.timeout_seconds ?? 5,
  );
  const [healthyThreshold, setHealthyThreshold] = useState(
    initialConfig?.health?.healthy_threshold ?? 2,
  );
  const [unhealthyThreshold, setUnhealthyThreshold] = useState(
    initialConfig?.health?.unhealthy_threshold ?? 3,
  );
  const [maxRestartAttempts, setMaxRestartAttempts] = useState(
    initialConfig?.recovery?.max_restart_attempts ?? 3,
  );
  const [restartCooldown, setRestartCooldown] = useState(
    initialConfig?.recovery?.restart_cooldown_seconds ?? 30,
  );
  const [replaceFailed, setReplaceFailed] = useState(
    initialConfig?.recovery?.replace_failed_instances ?? true,
  );
  const [portStart, setPortStart] = useState(initialConfig?.ports?.start ?? 9034);
  const [portEnd, setPortEnd] = useState(initialConfig?.ports?.end ?? 9039);
  const [minReplicas, setMinReplicas] = useState(initialConfig?.replicas?.min ?? 1);
  const [maxReplicas, setMaxReplicas] = useState(initialConfig?.replicas?.max ?? 1);
  const [hostname, setHostname] = useState(initialConfig?.domain?.hostname ?? "");
  const [certPath, setCertPath] = useState(initialConfig?.domain?.cert_path ?? "");
  const [keyPath, setKeyPath] = useState(initialConfig?.domain?.key_path ?? "");
  const [secretsText, setSecretsText] = useState((initialConfig?.secrets ?? []).join("\n"));
  const [acknowledgeNoAgent, setAcknowledgeNoAgent] = useState(false);
  const [serverFilter, setServerFilter] = useState("");
  // Result of "Analyze folder" and the user's choice for each environment
  // variable it found. Typed values live only in this component's memory
  // until the application is saved, then go straight to the secret store.
  const [analysis, setAnalysis] = useState<FolderAnalysisResult | null>(null);
  const [envPlan, setEnvPlan] = useState<EnvPlan>({});
  // Set once the application exists, so a retry after a secret failed PATCHes
  // it instead of creating a duplicate.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const savedId = applicationId ?? createdId;

  useEffect(() => {
    apiFetch("/servers").then(async (response) => {
      if (response.ok) setServers(await response.json());
    });
  }, []);

  function switchRuntime(next: NativeRuntimeName) {
    setRuntimeKind(next);
    // The suggested health path follows the kind of application, unless
    // the user already changed it.
    if (next !== "python" && healthPath === "/health/") setHealthPath("/");
    if (next === "python" && healthPath === "/") setHealthPath("/health/");
  }

  /** Takes what "Analyze folder" found into the form. */
  function applyDetected(settings: DetectedSettings) {
    const { runtime, spa_fallback, build_script, start_script, start_file, hosting, ...rest } =
      settings;
    if (runtime === "dotnet") {
      setDotnetSource(
        settings.entry_assembly ? "published" : settings.site_dir ? "site" : "source",
      );
      if (hosting === "iis" || hosting === "service") setDotnetHosting(hosting);
    }
    setWindows((current) => ({
      ...current,
      ...rest,
      ...(spa_fallback !== undefined ? { spa_fallback: spa_fallback === "true" } : {}),
      ...(start_script ? { start_script } : {}),
      ...(start_file ? { start_file } : {}),
      ...(build_script ? { build_script } : {}),
      // Plain static files: nothing to build, no Node.js needed.
      ...(runtime === "static" && !rest.node_version ? { node_version: null } : {}),
    }));
    if (
      runtime === "python" ||
      runtime === "node" ||
      runtime === "static" ||
      runtime === "dotnet"
    ) {
      switchRuntime(runtime);
    }
    if (start_file) setStartMode("file");
    else if (start_script) setStartMode("script");
    if (build_script) setBuildMode(build_script === "build" ? "auto" : "script");
    // No managed version fits the project (or the Agent is too old to
    // suggest one), or a server Python was picked: use the server's.
    if (settings.python_executable && !settings.python_version) setPythonSource("server");
  }

  function switchAdapter(next: AdapterName) {
    setAdapter(next);
    // A Git source stays one when moving between the two native adapters.
    setSourceType(next === "linux-docker" ? "dockerfile" : sourceType === "git" ? "git" : "folder");
    // Keep the interpreter field sensible for the OS without clobbering
    // anything the user typed themselves.
    if (next === "linux-systemd" && !windows.python_executable) {
      setWindows({ ...windows, python_executable: LINUX_SYSTEM_PYTHON });
    } else if (
      next === "windows-waitress-service" &&
      windows.python_executable === LINUX_SYSTEM_PYTHON
    ) {
      setWindows({ ...windows, python_executable: "" });
    }
  }

  const isNativePython = adapter !== "linux-docker";
  const isWindowsAdapter = adapter === "windows-waitress-service";
  const matchingServers = servers.filter((s) => s.os === (isWindowsAdapter ? "windows" : "linux"));
  const visibleServers = useMemo(() => {
    const needle = serverFilter.trim().toLowerCase();
    if (!needle) return matchingServers;
    return matchingServers.filter((s) => `${s.name} ${s.hostname}`.toLowerCase().includes(needle));
  }, [matchingServers, serverFilter]);
  const selectedServer =
    servers.find(
      (s) => serverIds.includes(s.id) && agentStatus(s.agent_version, s.online) !== "connected",
    ) ?? null;
  const selectedServerAgentStatus = selectedServer
    ? agentStatus(selectedServer.agent_version, selectedServer.online)
    : null;
  const needsAcknowledgement =
    selectedServerAgentStatus !== null && selectedServerAgentStatus !== "connected";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!serverIds.length) {
      setError("Select at least one target server from the table first.");
      return;
    }
    if (needsAcknowledgement && !acknowledgeNoAgent) {
      return;
    }
    setSubmitting(true);
    setError(null);

    // Only the settings of the chosen kind of application are saved, and
    // only the chosen Python; the Control Plane refuses both at once.
    const runtime = nativeSectionToSave(
      runtimeKind,
      { ...windows, start_args: startArgsText.split(/\s+/).filter(Boolean) },
      {
        pythonSource,
        buildMode,
        startMode,
        dotnetSource,
        dotnetHosting: isWindowsAdapter ? dotnetHosting : "service",
      },
    );

    const config: UptendYamlConfig = {
      version: 1,
      name,
      adapter,
      server_id: serverId || null,
      server_ids: serverIds,
      source:
        sourceType === "git"
          ? {
              type: "git",
              location: sourceLocation.trim(),
              ref: sourceRef.trim() || null,
              username: sourceUsername.trim() || null,
              subdirectory: sourceSubdirectory.trim() || null,
            }
          : { type: sourceType, location: sourceLocation },
      windows: adapter === "windows-waitress-service" ? runtime : null,
      linux_systemd: adapter === "linux-systemd" ? runtime : null,
      linux:
        adapter === "linux-docker"
          ? {
              internal_port: linux.internal_port,
              env: Object.fromEntries(
                envText
                  .split("\n")
                  .map((line) => line.trim())
                  .filter(Boolean)
                  .map((line) => {
                    const [key, ...rest] = line.split("=");
                    return [(key ?? "").trim(), rest.join("=").trim()];
                  }),
              ),
              cpu_limit: cpuLimit ? Number(cpuLimit) : null,
              memory_limit_mb: memoryLimitMb ? Number(memoryLimitMb) : null,
            }
          : null,
      health: {
        path: healthPath,
        interval_seconds: healthIntervalSeconds,
        timeout_seconds: healthTimeoutSeconds,
        healthy_threshold: healthyThreshold,
        unhealthy_threshold: unhealthyThreshold,
      },
      recovery: {
        max_restart_attempts: maxRestartAttempts,
        restart_cooldown_seconds: restartCooldown,
        replace_failed_instances: replaceFailed,
      },
      ports: { start: portStart, end: portEnd },
      replicas: { min: minReplicas, max: maxReplicas },
      domain: hostname
        ? { hostname, cert_path: certPath || null, key_path: keyPath || null }
        : null,
      secrets: Array.from(
        new Set([
          ...secretsText
            .split(/[\n,]/)
            .map((s) => s.trim())
            .filter(Boolean),
          ...plannedSecretNames(envPlan),
        ]),
      ),
    };

    const response = savedId
      ? await apiFetch(`/applications/${savedId}`, {
          method: "PATCH",
          body: JSON.stringify(config),
        })
      : await apiFetch("/applications", { method: "POST", body: JSON.stringify(config) });
    setSubmitting(false);

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(
        typeof body.detail === "string"
          ? body.detail
          : "Could not save the application — check the fields below.",
      );
      return;
    }

    const application = await response.json();
    setCreatedId(application.id);
    const failures: string[] = [];
    if (sourceType === "git") {
      const problem = await saveSourceToken(application.id);
      if (problem) failures.push(problem);
    }
    failures.push(...(await applyEnvPlan(application.id, envPlan)));
    if (failures.length) {
      // The application is saved; keep the form open so the secrets can be
      // fixed and saved again (the retry updates, it does not duplicate).
      setError(`Application saved, but some secrets need attention — ${failures.join("; ")}.`);
      return;
    }
    router.push(`/applications/${application.id}`);
    router.refresh();
  }

  /** Stores (or removes) the repository's access token once the application exists. */
  async function saveSourceToken(id: string): Promise<string | null> {
    const token = sourceToken.trim();
    if (token) {
      const response = await apiFetch(`/applications/${id}/source/token`, {
        method: "PUT",
        body: JSON.stringify({ token }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        return `access token: ${typeof body.detail === "string" ? body.detail : "could not be saved"}`;
      }
      setSourceToken("");
      return null;
    }
    if (removeToken) {
      const response = await apiFetch(`/applications/${id}/source/token`, { method: "DELETE" });
      if (!response.ok) return "access token: could not be removed";
    }
    return null;
  }

  // The saved token belongs to the repository's host; the Control Plane
  // forgets it when the address moves to another one.
  const tokenMoves =
    sourceTokenSet &&
    sourceType === "git" &&
    Boolean(sourceLocation.trim()) &&
    gitOrigin(sourceLocation) !== gitOrigin(initialConfig?.source?.location ?? "");
  const addressProblem =
    sourceType === "git"
      ? gitAddressProblem(
          sourceLocation,
          Boolean(sourceToken.trim()) || (sourceTokenSet && !removeToken && !tokenMoves),
        )
      : null;

  const agentState: Record<ReturnType<typeof agentStatus>, HealthState> = {
    connected: "healthy",
    disconnected: "degraded",
    not_installed: "unknown",
  };
  const osLabel = isWindowsAdapter ? "Windows" : "Linux";

  const basicsCard = (
    <section className="uptend-form-card" aria-labelledby="sec-basics">
      <h2 id="sec-basics">Basics</h2>
      <div className="uptend-form-grid">
        <label className="uptend-field span-2">
          Name
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        <fieldset className="uptend-choice-group span-2">
          <legend>Adapter</legend>
          {(
            [
              ["windows-waitress-service", "Windows — native service"],
              ["linux-systemd", "Linux — native (systemd)"],
              ["linux-docker", "Linux — Docker"],
            ] as const
          ).map(([value, text]) => (
            <label
              key={value}
              className="uptend-choice"
              data-checked={adapter === value || undefined}
            >
              <input
                type="radio"
                name="adapter"
                value={value}
                checked={adapter === value}
                onChange={() => {
                  switchAdapter(value);
                  setServerIds([]);
                  setAcknowledgeNoAgent(false);
                }}
              />
              {text}
            </label>
          ))}
        </fieldset>

        <div className="span-2">
          <div className="uptend-server-picker-head">
            <span className="uptend-field-title" id="server-picker-label">
              Target servers
            </span>
            <input
              type="search"
              className="uptend-server-filter"
              placeholder={`Filter ${osLabel} servers…`}
              aria-label="Filter servers"
              value={serverFilter}
              onChange={(e) => setServerFilter(e.target.value)}
            />
          </div>
          {matchingServers.length === 0 ? (
            <div className="uptend-empty-state" style={{ margin: 0 }}>
              No {osLabel} servers registered yet — add one and install the Agent on it first.
            </div>
          ) : (
            <div
              className="uptend-server-picker"
              role="group"
              aria-labelledby="server-picker-label"
            >
              <table className="uptend-table uptend-table-compact">
                <thead>
                  <tr>
                    <th aria-label="Select" style={{ width: 34 }} />
                    <th>Server</th>
                    <th>Hostname</th>
                    <th>Agent</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleServers.map((s) => (
                    <tr
                      key={s.id}
                      className="uptend-pick-row"
                      data-selected={serverIds.includes(s.id) || undefined}
                      onClick={() => toggleServer(s.id)}
                    >
                      <td>
                        <input
                          type="checkbox"
                          name="target-servers"
                          aria-label={`Target server ${s.name}`}
                          checked={serverIds.includes(s.id)}
                          onChange={() => {
                            toggleServer(s.id);
                          }}
                          onClick={(event) => event.stopPropagation()}
                        />
                      </td>
                      <td>{s.name}</td>
                      <td>{s.hostname}</td>
                      <td>
                        <StatusBadge
                          state={agentState[agentStatus(s.agent_version, s.online)]}
                          label={AGENT_STATUS_LABEL[agentStatus(s.agent_version, s.online)]}
                        />
                      </td>
                    </tr>
                  ))}
                  {visibleServers.length === 0 && (
                    <tr>
                      <td colSpan={4} style={{ textAlign: "center", opacity: 0.7 }}>
                        No server matches “{serverFilter}”.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {serverIds.length > 1 && (
          <p className="span-2" style={{ margin: 0, opacity: 0.8 }}>
            Replicas are spread across selected servers. Use the same source path and code on each
            server, or a pinned image for Docker. Each server needs a connected Agent.
          </p>
        )}

        {selectedServer && selectedServerAgentStatus !== "connected" && (
          <div className="uptend-issue uptend-issue-warning span-2">
            {selectedServerAgentStatus === "not_installed" ? (
              <>
                The Agent isn&apos;t installed on <strong>{selectedServer.name}</strong> yet — the
                Control Plane can&apos;t deploy or manage anything there until it is. Open{" "}
                <a href={`/servers/${selectedServer.id}`}>this server&apos;s page</a> for install
                steps.
              </>
            ) : (
              <>
                The Agent on <strong>{selectedServer.name}</strong> is installed but not currently
                connected. Check that its service is running — see{" "}
                <a href={`/servers/${selectedServer.id}`}>this server&apos;s page</a>.
              </>
            )}
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                marginTop: 8,
                fontWeight: 400,
              }}
            >
              <input
                type="checkbox"
                checked={acknowledgeNoAgent}
                onChange={(e) => setAcknowledgeNoAgent(e.target.checked)}
              />
              {isEdit ? "Save anyway" : "Save this application anyway"} — I&apos;ll get the Agent
              connected before deploying.
            </label>
          </div>
        )}
      </div>
    </section>
  );

  const sourceCard = (
    <section className="uptend-form-card" aria-labelledby="sec-source">
      <h2 id="sec-source">Source</h2>
      <div className="uptend-form-grid">
        <fieldset className="uptend-choice-group span-2">
          <legend>Source type</legend>
          {(isNativePython
            ? ([
                ["folder", "Folder on the server"],
                ["git", "Git repository"],
              ] as const)
            : ([
                ["dockerfile", "Dockerfile"],
                ["image", "Pre-built image"],
              ] as const)
          ).map(([value, text]) => (
            <label
              key={value}
              className="uptend-choice"
              data-checked={sourceType === value || undefined}
            >
              <input
                type="radio"
                name="source-type"
                value={value}
                checked={sourceType === value}
                onChange={() => setSourceType(value)}
              />
              {text}
            </label>
          ))}
        </fieldset>
        <label className="uptend-field span-2">
          {sourceType === "folder" && "Folder path"}
          {sourceType === "git" && "Repository address"}
          {sourceType === "dockerfile" && "Dockerfile path"}
          {sourceType === "image" && "Image reference (sha256 digest)"}
          <input
            required
            placeholder={
              sourceType === "folder"
                ? isWindowsAdapter
                  ? "C:\\apps\\erp"
                  : "/srv/erp"
                : sourceType === "image"
                  ? "myrepo/app@sha256:..."
                  : sourceType === "git"
                    ? "https://github.com/your-org/your-app.git"
                    : ""
            }
            value={sourceLocation}
            onChange={(e) => {
              setSourceLocation(e.target.value);
              if (sourceType === "git") setAnalysis(null);
            }}
          />
          {sourceType === "git" && (
            <span className="uptend-field-hint">
              Paste the repository&apos;s HTTPS link, the one you would use to clone it. On every
              deploy Uptend downloads the code straight onto the server, so you don&apos;t need to
              install Git there.
            </span>
          )}
        </label>
        {addressProblem && (
          <p className="span-2 uptend-issue uptend-issue-error" style={{ margin: 0 }}>
            {addressProblem}
          </p>
        )}
        {sourceType === "git" && (
          <>
            <label className="uptend-field">
              Branch, tag or commit
              <input
                placeholder="the default branch"
                value={sourceRef}
                onChange={(e) => setSourceRef(e.target.value)}
              />
              <span className="uptend-field-hint">
                Each deploy takes the latest commit of a branch; a tag or commit always gives the
                same code.
              </span>
            </label>
            <label className="uptend-field">
              Folder inside the repository
              <input
                placeholder="the repository root"
                value={sourceSubdirectory}
                onChange={(e) => setSourceSubdirectory(e.target.value)}
              />
              <span className="uptend-field-hint">
                For a repository with more than one project, e.g. <code>backend</code>.
              </span>
            </label>
            <label className="uptend-field">
              Access token
              <input
                type="password"
                autoComplete="new-password"
                placeholder={
                  sourceTokenSet && !tokenMoves
                    ? "saved — leave blank to keep it"
                    : "only for a private repository"
                }
                value={sourceToken}
                onChange={(e) => {
                  setSourceToken(e.target.value);
                  if (e.target.value) setRemoveToken(false);
                }}
              />
              <span className="uptend-field-hint">
                A read-only token: GitHub fine-grained token with Contents: read, GitLab
                read_repository, Bitbucket repository access token. Stored encrypted, never shown
                again, and only ever sent to this repository&apos;s host.
              </span>
            </label>
            <label className="uptend-field">
              Token username
              <input
                placeholder="x-access-token"
                value={sourceUsername}
                onChange={(e) => setSourceUsername(e.target.value)}
              />
              <span className="uptend-field-hint">
                Most hosts accept any; Bitbucket needs <code>x-token-auth</code>.
              </span>
            </label>
            {sourceTokenSet && !tokenMoves && !sourceToken && (
              <label className="span-2" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={removeToken}
                  onChange={(e) => setRemoveToken(e.target.checked)}
                />
                Remove the saved access token
              </label>
            )}
            {tokenMoves && (
              <p className="span-2 uptend-issue uptend-issue-warning" style={{ margin: 0 }}>
                The saved access token is for {gitOrigin(initialConfig?.source?.location ?? "")} and
                is removed when you save this address. Enter a token for the new address if the
                repository is private.
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );

  // Full width, straight under Source and only once a folder path (or a
  // repository address) is entered: it reads the project and fills in the
  // runtime settings below, so it comes before them.
  const analysisCard =
    isNativePython &&
    ((sourceType === "folder" && (sourceLocation.trim() || isEdit)) ||
      (sourceType === "git" && sourceLocation.trim() && !addressProblem)) ? (
      <section className="uptend-form-card uptend-form-wide" aria-labelledby="sec-analysis">
        <h2 id="sec-analysis">
          {sourceType === "git" ? "Repository analysis" : "Folder analysis"} &amp; environment
        </h2>
        <FolderAnalysis
          serverId={serverId}
          path={sourceLocation}
          analysis={analysis}
          plan={envPlan}
          onAnalysis={setAnalysis}
          onPlan={setEnvPlan}
          onApply={applyDetected}
          onUsePath={setSourceLocation}
          editing={Boolean(applicationId)}
          git={
            sourceType === "git"
              ? {
                  location: sourceLocation,
                  ref: sourceRef,
                  username: sourceUsername,
                  subdirectory: sourceSubdirectory,
                  token: sourceToken,
                  applicationId: savedId && !removeToken && !tokenMoves ? savedId : null,
                }
              : undefined
          }
          onUseSubdirectory={(folder) => {
            setSourceSubdirectory(folder);
            setAnalysis(null);
          }}
        />
      </section>
    ) : null;

  const buildFields = (
    <>
      <label className="uptend-field">
        Build step
        <select value={buildMode} onChange={(e) => setBuildMode(e.target.value as BuildMode)}>
          <option value="auto">Run &quot;build&quot; if package.json has it</option>
          <option value="script">Run another package.json script</option>
          <option value="none">No build step</option>
        </select>
      </label>
      {buildMode === "script" ? (
        <label className="uptend-field">
          Build script
          <input
            required
            placeholder="build:prod"
            value={windows.build_script ?? ""}
            onChange={(e) => setWindows({ ...windows, build_script: e.target.value })}
          />
        </label>
      ) : (
        <span />
      )}
    </>
  );

  const nodeFields = (
    <>
      <label className="uptend-field span-2">
        Node.js version
        <select
          required
          value={windows.node_version || DEFAULT_MANAGED_NODE}
          onChange={(e) => setWindows({ ...windows, node_version: e.target.value })}
        >
          {MANAGED_NODE_VERSIONS.map((version) => (
            <option key={version} value={version}>
              {managedNodeLabel(version)}
            </option>
          ))}
        </select>
      </label>
      <p className="span-2 uptend-field-hint">
        The Agent downloads this Node.js once per server (checksum-verified) and keeps it apart from
        any Node.js already there. Dependencies are installed with the project&apos;s own package
        manager (npm, pnpm or yarn) from its lock file, and the build runs with the
        application&apos;s secrets.
      </p>
      {buildFields}
      <fieldset className="uptend-choice-group span-2">
        <legend>Start with</legend>
        {(
          [
            ["script", "A package.json script"],
            ["file", "A file node runs"],
          ] as const
        ).map(([value, text]) => (
          <label
            key={value}
            className="uptend-choice"
            data-checked={startMode === value || undefined}
          >
            <input
              type="radio"
              name="start-mode"
              value={value}
              checked={startMode === value}
              onChange={() => setStartMode(value)}
            />
            {text}
          </label>
        ))}
      </fieldset>
      {startMode === "script" ? (
        <label className="uptend-field span-2">
          Start script
          <input
            required
            placeholder="start"
            value={windows.start_script ?? ""}
            onChange={(e) => setWindows({ ...windows, start_script: e.target.value })}
          />
        </label>
      ) : (
        <>
          <label className="uptend-field">
            Start file (relative to source)
            <input
              required
              placeholder="dist/server.js"
              value={windows.start_file ?? ""}
              onChange={(e) => setWindows({ ...windows, start_file: e.target.value })}
            />
          </label>
          <label className="uptend-field">
            Arguments (optional)
            <input
              placeholder="--trace-warnings"
              value={startArgsText}
              onChange={(e) => setStartArgsText(e.target.value)}
            />
          </label>
        </>
      )}
      <p className="span-2 uptend-field-hint">
        The server must listen on the port Uptend passes in <code>PORT</code>. <code>HOST</code> is
        set to 0.0.0.0 and <code>NODE_ENV</code> to production.
      </p>
    </>
  );

  const staticFields = (
    <>
      <label className="uptend-field span-2">
        Build with
        <select
          value={windows.node_version ?? ""}
          onChange={(e) => setWindows({ ...windows, node_version: e.target.value || null })}
        >
          <option value="">Nothing to build: the folder already holds the site</option>
          {MANAGED_NODE_VERSIONS.map((version) => (
            <option key={version} value={version}>
              {managedNodeLabel(version)}
            </option>
          ))}
        </select>
      </label>
      {windows.node_version ? buildFields : null}
      <label className="uptend-field">
        Site folder (relative to source)
        <input
          required
          placeholder="dist"
          value={windows.output_dir ?? ""}
          onChange={(e) => setWindows({ ...windows, output_dir: e.target.value })}
        />
      </label>
      <span />
      <label className="span-2" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
        <input
          type="checkbox"
          checked={Boolean(windows.spa_fallback)}
          onChange={(e) => setWindows({ ...windows, spa_fallback: e.target.checked })}
          style={{ marginTop: 3 }}
        />
        <span>
          Single-page app: answer paths that are not files with index.html, so the browser&apos;s
          router handles them
        </span>
      </label>
      <p className="span-2 uptend-field-hint">
        The Agent serves the site itself, with no web server to install. Common folders: Vite{" "}
        <code>dist</code>, Create React App <code>build</code>, Angular{" "}
        <code>dist/&lt;project&gt;/browser</code>, Next.js static export <code>out</code>, or{" "}
        <code>.</code> for plain files.
      </p>
    </>
  );

  const underIIS = isWindowsAdapter && dotnetHosting === "iis";
  const dotnetSources: [DotnetSource, string][] = [
    ["source", "Source code (built with dotnet publish)"],
    ["published", "Published output (run as it is)"],
    ...(underIIS
      ? ([["site", "Published site folder (IIS serves it as it is)"]] as [DotnetSource, string][])
      : []),
  ];
  const dotnetFields = (
    <>
      {isWindowsAdapter && (
        <fieldset className="uptend-choice-group span-2">
          <legend>Run under</legend>
          {(
            [
              ["service", "Windows service (Uptend runs it)"],
              ["iis", "IIS (a site per instance)"],
            ] as const
          ).map(([value, text]) => (
            <label
              key={value}
              className="uptend-choice"
              data-checked={dotnetHosting === value || undefined}
            >
              <input
                type="radio"
                name="dotnet-hosting"
                value={value}
                checked={dotnetHosting === value}
                onChange={() => {
                  setDotnetHosting(value);
                  // Only IIS serves a published site folder.
                  if (value === "service" && dotnetSource === "site") setDotnetSource("source");
                }}
              />
              {text}
            </label>
          ))}
        </fieldset>
      )}
      <fieldset className="uptend-choice-group span-2">
        <legend>Deploy from</legend>
        {dotnetSources.map(([value, text]) => (
          <label
            key={value}
            className="uptend-choice"
            data-checked={dotnetSource === value || undefined}
          >
            <input
              type="radio"
              name="dotnet-source"
              value={value}
              checked={dotnetSource === value}
              onChange={() => setDotnetSource(value)}
            />
            {text}
          </label>
        ))}
      </fieldset>
      <label className="uptend-field span-2">
        {dotnetSource === "site" ? ".NET version (ASP.NET Core sites only)" : ".NET version"}
        <select
          value={windows.dotnet_version ?? ""}
          onChange={(e) => setWindows({ ...windows, dotnet_version: e.target.value })}
        >
          <option value="">
            {dotnetSource === "site"
              ? "Windows' own .NET Framework, or the version the site was built for"
              : dotnetSource === "published"
                ? "The version it was built for (none for a self-contained build)"
                : "The version the project targets (its TargetFramework)"}
          </option>
          {MANAGED_DOTNET_VERSIONS.map((version) => (
            <option key={version} value={version}>
              {managedDotnetLabel(version)}
            </option>
          ))}
        </select>
      </label>
      {dotnetSource === "site" ? (
        <label className="uptend-field span-2">
          Site folder (relative to source)
          <input
            placeholder="publish"
            value={windows.site_dir ?? ""}
            onChange={(e) => setWindows({ ...windows, site_dir: e.target.value })}
          />
          <span className="uptend-field-hint">
            The folder with the site&apos;s <code>web.config</code>: for a .NET Framework site (Web
            Forms, MVC 5, Web API 2), what Visual Studio&apos;s Publish to Folder makes, with the
            assemblies in <code>bin</code>. Blank: the top of the source.
          </span>
        </label>
      ) : dotnetSource === "source" ? (
        <>
          <label className="uptend-field">
            Project file (optional)
            <input
              placeholder="src/Shop.Web/Shop.Web.csproj"
              value={windows.project_file ?? ""}
              onChange={(e) => setWindows({ ...windows, project_file: e.target.value })}
            />
            <span className="uptend-field-hint">
              Blank: the one project in the source, or its one web project.
            </span>
          </label>
          <label className="uptend-field">
            Build configuration (optional)
            <input
              placeholder="Release"
              value={windows.build_configuration ?? ""}
              onChange={(e) => setWindows({ ...windows, build_configuration: e.target.value })}
            />
          </label>
        </>
      ) : (
        <label className="uptend-field span-2">
          Application .dll (relative to source)
          <input
            required
            placeholder="publish/Shop.dll"
            value={windows.entry_assembly ?? ""}
            onChange={(e) => setWindows({ ...windows, entry_assembly: e.target.value })}
          />
          <span className="uptend-field-hint">
            The .dll <code>dotnet publish</code> made for the application, next to its{" "}
            <code>.runtimeconfig.json</code>.
          </span>
        </label>
      )}
      {underIIS && (
        <p className="span-2 uptend-field-hint">
          Each instance becomes an IIS site with its own application pool, bound to the
          instance&apos;s port, and the application&apos;s secrets become the pool&apos;s
          environment variables. The server needs IIS, with ASP.NET 4.8 for a .NET Framework site or
          the ASP.NET Core Hosting Bundle for ASP.NET Core (which still runs on the Uptend-managed
          .NET). A .NET Framework site reads secrets with{" "}
          <code>Environment.GetEnvironmentVariable</code>, or maps them onto{" "}
          <code>appSettings</code> and <code>connectionStrings</code> with the{" "}
          <code>Microsoft.Configuration.ConfigurationBuilders.Environment</code> package.
        </p>
      )}
      <p className="span-2 uptend-field-hint">
        The Agent downloads the .NET SDK once per server (SHA-512 verified) and keeps it apart from
        any .NET already installed. Each deploy runs <code>dotnet restore</code> and{" "}
        <code>dotnet publish</code> with the application&apos;s secrets, and each instance runs{" "}
        <code>dotnet</code> on the published .dll. ASP.NET Core listens on the address Uptend sets
        in <code>ASPNETCORE_URLS</code> by itself; <code>ASPNETCORE_ENVIRONMENT</code> is
        Production. Store connection strings as secrets named like{" "}
        <code>ConnectionStrings__Default</code>.
      </p>
    </>
  );

  const runtimeCard = isNativePython ? (
    <section className="uptend-form-card" aria-labelledby="sec-runtime">
      <h2 id="sec-runtime">{isWindowsAdapter ? "Windows runtime" : "Linux runtime (systemd)"}</h2>
      <div className="uptend-form-grid">
        <fieldset className="uptend-choice-group span-2">
          <legend>Application type</legend>
          {(
            [
              ["python", "Python (Django)"],
              ["node", "Node.js server"],
              ["static", "Static site"],
              [
                "dotnet",
                isWindowsAdapter ? ".NET (ASP.NET Core, .NET Framework)" : ".NET (ASP.NET Core)",
              ],
            ] as const
          ).map(([value, text]) => (
            <label
              key={value}
              className="uptend-choice"
              data-checked={runtimeKind === value || undefined}
            >
              <input
                type="radio"
                name="runtime"
                value={value}
                checked={runtimeKind === value}
                onChange={() => switchRuntime(value)}
              />
              {text}
            </label>
          ))}
        </fieldset>
        {runtimeKind === "node" && nodeFields}
        {runtimeKind === "static" && staticFields}
        {runtimeKind === "dotnet" && dotnetFields}
        {runtimeKind === "python" && (
          <>
            <fieldset className="uptend-choice-group span-2">
              <legend>Python</legend>
              {(
                [
                  ["managed", "Uptend-managed Python"],
                  ["server", "Python already on the server"],
                ] as const
              ).map(([value, text]) => (
                <label
                  key={value}
                  className="uptend-choice"
                  data-checked={pythonSource === value || undefined}
                >
                  <input
                    type="radio"
                    name="python-source"
                    value={value}
                    checked={pythonSource === value}
                    onChange={() => setPythonSource(value)}
                  />
                  {text}
                </label>
              ))}
            </fieldset>
            {pythonSource === "managed" ? (
              <>
                <label className="uptend-field span-2">
                  Python version
                  <select
                    required
                    value={windows.python_version || DEFAULT_MANAGED_PYTHON}
                    onChange={(e) => setWindows({ ...windows, python_version: e.target.value })}
                  >
                    {MANAGED_PYTHON_VERSIONS.map((version) => (
                      <option key={version} value={version}>
                        {managedPythonLabel(version)}
                      </option>
                    ))}
                  </select>
                </label>
                <p className="span-2 uptend-field-hint">
                  The Agent downloads this Python once per server (checksum-verified) and keeps it
                  apart from the server&apos;s own Python. Every release gets its own virtual
                  environment, so applications on one server can use different versions.
                </p>
              </>
            ) : (
              <label className="uptend-field span-2">
                Python executable
                <input
                  required
                  placeholder={
                    isWindowsAdapter
                      ? "C:\\apps\\erp\\venv\\Scripts\\python.exe"
                      : LINUX_SYSTEM_PYTHON
                  }
                  value={windows.python_executable ?? ""}
                  onChange={(e) => setWindows({ ...windows, python_executable: e.target.value })}
                />
              </label>
            )}
            <label className="uptend-field">
              Requirements file (relative to source)
              <input
                value={windows.requirements_file}
                onChange={(e) => setWindows({ ...windows, requirements_file: e.target.value })}
              />
            </label>
            <label className="uptend-field">
              manage.py (relative to source)
              <input
                value={windows.manage_py}
                onChange={(e) => setWindows({ ...windows, manage_py: e.target.value })}
              />
            </label>
            <label className="uptend-field">
              WSGI module
              <input
                required
                placeholder="erp.wsgi"
                value={windows.wsgi_module ?? ""}
                onChange={(e) => setWindows({ ...windows, wsgi_module: e.target.value })}
              />
            </label>
            <label className="uptend-field">
              Settings module
              <input
                required
                placeholder="erp.settings.production"
                value={windows.settings_module ?? ""}
                onChange={(e) => setWindows({ ...windows, settings_module: e.target.value })}
              />
            </label>
          </>
        )}
      </div>
    </section>
  ) : (
    <section className="uptend-form-card" aria-labelledby="sec-runtime">
      <h2 id="sec-runtime">Linux container</h2>
      <div className="uptend-form-grid">
        <label className="uptend-field">
          Internal container port
          <input
            type="number"
            required
            value={linux.internal_port}
            onChange={(e) => setLinux({ ...linux, internal_port: Number(e.target.value) })}
          />
        </label>
        <span />
        <label className="uptend-field">
          CPU limit (fractional CPUs, optional)
          <input
            type="number"
            step="0.1"
            min="0.1"
            placeholder="unlimited"
            value={cpuLimit}
            onChange={(e) => setCpuLimit(e.target.value)}
          />
        </label>
        <label className="uptend-field">
          Memory limit (MB, optional)
          <input
            type="number"
            min="16"
            placeholder="unlimited"
            value={memoryLimitMb}
            onChange={(e) => setMemoryLimitMb(e.target.value)}
          />
        </label>
        <label className="uptend-field span-2">
          Environment variables (one per line, KEY=value — literal, non-secret config only)
          <textarea
            rows={3}
            value={envText}
            onChange={(e) => setEnvText(e.target.value)}
            placeholder={"MODE=production\nLOG_LEVEL=info"}
          />
        </label>
      </div>
    </section>
  );

  const healthCard = (
    <section className="uptend-form-card" aria-labelledby="sec-health">
      <h2 id="sec-health">Health check</h2>
      <div className="uptend-form-grid">
        <label className="uptend-field span-2">
          Health check path
          <input required value={healthPath} onChange={(e) => setHealthPath(e.target.value)} />
        </label>
        <label className="uptend-field">
          Health check interval (seconds)
          <input
            type="number"
            min={1}
            required
            value={healthIntervalSeconds}
            onChange={(e) => setHealthIntervalSeconds(Number(e.target.value))}
          />
        </label>
        <label className="uptend-field">
          Health check timeout (seconds)
          <input
            type="number"
            min={1}
            required
            value={healthTimeoutSeconds}
            onChange={(e) => setHealthTimeoutSeconds(Number(e.target.value))}
          />
        </label>
        <label className="uptend-field">
          Healthy threshold (consecutive passes)
          <input
            type="number"
            min={1}
            required
            value={healthyThreshold}
            onChange={(e) => setHealthyThreshold(Number(e.target.value))}
          />
        </label>
        <label className="uptend-field">
          Unhealthy threshold (consecutive failures — allow more for a slow-starting app)
          <input
            type="number"
            min={1}
            required
            value={unhealthyThreshold}
            onChange={(e) => setUnhealthyThreshold(Number(e.target.value))}
          />
        </label>
      </div>
    </section>
  );

  const recoveryCard = (
    <section className="uptend-form-card" aria-labelledby="sec-recovery">
      <h2 id="sec-recovery">Automatic recovery</h2>
      <p className="uptend-card-description">
        What Uptend does by itself when an instance stops passing its health check.
      </p>
      <div className="uptend-form-grid">
        <label className="uptend-field">
          Restart attempts (0–10)
          <input
            type="number"
            min={0}
            max={10}
            required
            value={maxRestartAttempts}
            onChange={(e) => setMaxRestartAttempts(Number(e.target.value))}
          />
        </label>
        <label className="uptend-field">
          Cooldown between restarts (seconds, 0–3600)
          <input
            type="number"
            min={0}
            max={3600}
            required
            value={restartCooldown}
            onChange={(e) => setRestartCooldown(Number(e.target.value))}
          />
        </label>
        <label className="span-2" style={{ display: "flex", gap: 8, alignItems: "flex-start" }}>
          <input
            type="checkbox"
            checked={replaceFailed}
            onChange={(e) => setReplaceFailed(e.target.checked)}
            style={{ marginTop: 3 }}
          />
          <span>
            Replace an instance that cannot be restarted (starts a new one on another port)
          </span>
        </label>
      </div>
    </section>
  );

  const scalingCard = (
    <section className="uptend-form-card" aria-labelledby="sec-scaling">
      <h2 id="sec-scaling">Ports &amp; replicas</h2>
      <div className="uptend-form-grid">
        <label className="uptend-field">
          Port range start
          <input
            type="number"
            required
            value={portStart}
            onChange={(e) => setPortStart(Number(e.target.value))}
          />
        </label>
        <label className="uptend-field">
          Port range end
          <input
            type="number"
            required
            value={portEnd}
            onChange={(e) => setPortEnd(Number(e.target.value))}
          />
        </label>
        <label className="uptend-field">
          Minimum replicas
          <input
            type="number"
            min={1}
            required
            value={minReplicas}
            onChange={(e) => setMinReplicas(Number(e.target.value))}
          />
        </label>
        <label className="uptend-field">
          Maximum replicas
          <input
            type="number"
            min={minReplicas}
            required
            value={maxReplicas}
            onChange={(e) => setMaxReplicas(Number(e.target.value))}
          />
        </label>
      </div>
    </section>
  );

  const accessCard = (
    <section className="uptend-form-card" aria-labelledby="sec-access">
      <h2 id="sec-access">Domain &amp; secrets</h2>
      <div className="uptend-form-grid">
        <label className="uptend-field span-2">
          Domain hostname (optional)
          <input
            placeholder="erp.ritrjpm.edu.in"
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
          />
        </label>
        {hostname && (
          <>
            <label className="uptend-field">
              Existing certificate (.crt) path
              <input value={certPath ?? ""} onChange={(e) => setCertPath(e.target.value)} />
            </label>
            <label className="uptend-field">
              Existing key (.key) path
              <input value={keyPath ?? ""} onChange={(e) => setKeyPath(e.target.value)} />
            </label>
          </>
        )}
        <label className="uptend-field span-2">
          Secret keys needed (one per line — values are set afterward, never here)
          <textarea
            rows={3}
            value={secretsText}
            onChange={(e) => setSecretsText(e.target.value)}
            placeholder={"DB_PASSWORD\nDJANGO_SECRET_KEY"}
          />
        </label>
      </div>
    </section>
  );

  return (
    <div>
      <h1 className="uptend-page-title">{isEdit ? "Edit Application" : "Add Application"}</h1>
      <p className="uptend-page-description">
        Describe an application the way <code>uptend.yaml</code> would —{" "}
        {isEdit ? "changes are saved and can be re-validated" : "this saves and can be validated"},
        but does not deploy anything by itself.
      </p>

      <form onSubmit={handleSubmit}>
        <div className="uptend-form-shell">
          {basicsCard}
          {sourceCard}
          {analysisCard}
          <div className="uptend-form-col">
            {runtimeCard}
            {scalingCard}
          </div>
          <div className="uptend-form-col">
            {healthCard}
            {recoveryCard}
            {accessCard}
          </div>
        </div>

        <div className="uptend-form-actions">
          <div className="uptend-form-actions-status">
            {error && <span className="uptend-error">{error}</span>}
          </div>
          <Link
            className="uptend-ghost-button"
            href={isEdit ? `/applications/${applicationId}` : "/applications"}
          >
            Cancel
          </Link>
          <button
            type="submit"
            className="uptend-primary-button"
            disabled={submitting || (needsAcknowledgement && !acknowledgeNoAgent)}
          >
            {submitting ? "Saving…" : isEdit ? "Save changes" : "Save application"}
          </button>
        </div>
      </form>
    </div>
  );
}
