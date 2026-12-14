"use client";

import { type FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { AGENT_STATUS_LABEL, agentStatus } from "@/lib/agentStatus";
import type { AdapterName, UptendYamlConfig, Server } from "@/lib/types";
import { StatusBadge, type HealthState } from "@/components/StatusBadge";
import { DEFAULT_MANAGED_PYTHON, MANAGED_PYTHON_VERSIONS, managedPythonLabel } from "@/lib/python";
import {
  FolderAnalysis,
  applyEnvPlan,
  plannedSecretNames,
  type EnvPlan,
  type FolderAnalysisResult,
} from "@/components/FolderAnalysis";

type NativeRuntime = NonNullable<UptendYamlConfig["windows"]>;

const DEFAULT_WINDOWS: NativeRuntime = {
  python_version: DEFAULT_MANAGED_PYTHON,
  python_executable: "",
  requirements_file: "requirements.txt",
  manage_py: "manage.py",
  wsgi_module: "",
  settings_module: "",
};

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
}: {
  /** Present only in edit mode — PATCHes this application instead of POSTing a new one. */
  applicationId?: string;
  initialConfig?: UptendYamlConfig;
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
      ...base,
      python_version: base.python_version || DEFAULT_MANAGED_PYTHON,
      python_executable: base.python_executable ?? "",
    };
  });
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

  function switchAdapter(next: AdapterName) {
    setAdapter(next);
    setSourceType(next === "linux-docker" ? "dockerfile" : "folder");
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

    // Only the chosen Python is saved; the Control Plane refuses both at once.
    const runtime: NativeRuntime =
      pythonSource === "managed"
        ? {
            ...windows,
            python_version: windows.python_version || DEFAULT_MANAGED_PYTHON,
            python_executable: null,
          }
        : { ...windows, python_version: null };

    const config: UptendYamlConfig = {
      version: 1,
      name,
      adapter,
      server_id: serverId || null,
      server_ids: serverIds,
      source: { type: sourceType, location: sourceLocation },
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
    const failures = await applyEnvPlan(application.id, envPlan);
    if (failures.length) {
      // The application is saved; keep the form open so the secrets can be
      // fixed and saved again (the retry updates, it does not duplicate).
      setError(`Application saved, but some secrets need attention — ${failures.join("; ")}.`);
      return;
    }
    router.push(`/applications/${application.id}`);
    router.refresh();
  }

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
              ["windows-waitress-service", "Windows — Django/Waitress"],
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
                ["folder", "Existing folder"],
                ["git", "Git repository (not yet deployable)"],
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
        {sourceType === "git" && (
          <p className="span-2 uptend-issue uptend-issue-warning" style={{ margin: 0 }}>
            The Agent does not deploy Git sources yet. Use an existing folder on each selected
            server for a native Django application.
          </p>
        )}
        <label className="uptend-field span-2">
          {sourceType === "folder" && "Folder path"}
          {sourceType === "git" && "Git URL"}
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
                  : ""
            }
            value={sourceLocation}
            onChange={(e) => setSourceLocation(e.target.value)}
          />
        </label>
      </div>
    </section>
  );

  // Full width, straight under Source and only once a folder path is entered: it
  // reads that folder and fills in the runtime settings below, so it comes before them.
  const analysisCard =
    isNativePython && sourceType === "folder" && (sourceLocation.trim() || isEdit) ? (
      <section className="uptend-form-card uptend-form-wide" aria-labelledby="sec-analysis">
        <h2 id="sec-analysis">Folder analysis &amp; environment</h2>
        <FolderAnalysis
          serverId={serverId}
          path={sourceLocation}
          analysis={analysis}
          plan={envPlan}
          onAnalysis={setAnalysis}
          onPlan={setEnvPlan}
          onApply={(settings) => {
            setWindows((current) => ({ ...current, ...settings }));
            // No managed version fits the project (or the Agent is too old to
            // suggest one), or a server Python was picked: use the server's.
            if (settings.python_executable && !settings.python_version) setPythonSource("server");
          }}
          onUsePath={setSourceLocation}
          editing={Boolean(applicationId)}
        />
      </section>
    ) : null;

  const runtimeCard = isNativePython ? (
    <section className="uptend-form-card" aria-labelledby="sec-runtime">
      <h2 id="sec-runtime">{isWindowsAdapter ? "Windows runtime" : "Linux runtime (systemd)"}</h2>
      <div className="uptend-form-grid">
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
              The Agent downloads this Python once per server (checksum-verified) and keeps it apart
              from the server&apos;s own Python. Every release gets its own virtual environment, so
              applications on one server can use different versions.
            </p>
          </>
        ) : (
          <label className="uptend-field span-2">
            Python executable
            <input
              required
              placeholder={
                isWindowsAdapter ? "C:\\apps\\erp\\venv\\Scripts\\python.exe" : LINUX_SYSTEM_PYTHON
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
            value={windows.wsgi_module}
            onChange={(e) => setWindows({ ...windows, wsgi_module: e.target.value })}
          />
        </label>
        <label className="uptend-field">
          Settings module
          <input
            required
            placeholder="erp.settings.production"
            value={windows.settings_module}
            onChange={(e) => setWindows({ ...windows, settings_module: e.target.value })}
          />
        </label>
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
