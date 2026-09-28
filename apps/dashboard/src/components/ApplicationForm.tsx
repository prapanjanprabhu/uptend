"use client";

import { type FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { AGENT_STATUS_LABEL, agentStatus } from "@/lib/agentStatus";
import type { AdapterName, HealerYamlConfig, Server } from "@/lib/types";

const DEFAULT_WINDOWS: NonNullable<HealerYamlConfig["windows"]> = {
  python_executable: "",
  requirements_file: "requirements.txt",
  manage_py: "manage.py",
  wsgi_module: "",
  settings_module: "",
};

const DEFAULT_LINUX: NonNullable<HealerYamlConfig["linux"]> = {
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
  initialConfig?: HealerYamlConfig;
}) {
  const router = useRouter();
  const isEdit = Boolean(applicationId);
  const [servers, setServers] = useState<Server[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [name, setName] = useState(initialConfig?.name ?? "");
  const [adapter, setAdapter] = useState<AdapterName>(initialConfig?.adapter ?? "windows-waitress-service");
  const [serverId, setServerId] = useState(initialConfig?.server_id ?? "");
  const [sourceType, setSourceType] = useState<"folder" | "git" | "dockerfile" | "image">(
    initialConfig?.source?.type ?? "folder",
  );
  const [sourceLocation, setSourceLocation] = useState(initialConfig?.source?.location ?? "");
  const [windows, setWindows] = useState(initialConfig?.windows ?? DEFAULT_WINDOWS);
  const [linux, setLinux] = useState(initialConfig?.linux ?? DEFAULT_LINUX);
  const [envText, setEnvText] = useState(envTextFrom(initialConfig?.linux?.env));
  const [cpuLimit, setCpuLimit] = useState(initialConfig?.linux?.cpu_limit?.toString() ?? "");
  const [memoryLimitMb, setMemoryLimitMb] = useState(initialConfig?.linux?.memory_limit_mb?.toString() ?? "");
  const [healthPath, setHealthPath] = useState(initialConfig?.health?.path ?? "/health/");
  const [healthIntervalSeconds, setHealthIntervalSeconds] = useState(initialConfig?.health?.interval_seconds ?? 10);
  const [healthTimeoutSeconds, setHealthTimeoutSeconds] = useState(initialConfig?.health?.timeout_seconds ?? 5);
  const [healthyThreshold, setHealthyThreshold] = useState(initialConfig?.health?.healthy_threshold ?? 2);
  const [unhealthyThreshold, setUnhealthyThreshold] = useState(initialConfig?.health?.unhealthy_threshold ?? 3);
  const [portStart, setPortStart] = useState(initialConfig?.ports?.start ?? 9034);
  const [portEnd, setPortEnd] = useState(initialConfig?.ports?.end ?? 9039);
  const [minReplicas, setMinReplicas] = useState(initialConfig?.replicas?.min ?? 1);
  const [maxReplicas, setMaxReplicas] = useState(initialConfig?.replicas?.max ?? 1);
  const [hostname, setHostname] = useState(initialConfig?.domain?.hostname ?? "");
  const [certPath, setCertPath] = useState(initialConfig?.domain?.cert_path ?? "");
  const [keyPath, setKeyPath] = useState(initialConfig?.domain?.key_path ?? "");
  const [secretsText, setSecretsText] = useState((initialConfig?.secrets ?? []).join("\n"));
  const [acknowledgeNoAgent, setAcknowledgeNoAgent] = useState(false);

  useEffect(() => {
    apiFetch("/servers").then(async (response) => {
      if (response.ok) setServers(await response.json());
    });
  }, []);

  function switchAdapter(next: AdapterName) {
    setAdapter(next);
    setSourceType(next === "windows-waitress-service" ? "folder" : "dockerfile");
  }

  const matchingServers = servers.filter((s) => s.os === (adapter === "windows-waitress-service" ? "windows" : "linux"));
  const selectedServer = servers.find((s) => s.id === serverId) ?? null;
  const selectedServerAgentStatus = selectedServer
    ? agentStatus(selectedServer.agent_version, selectedServer.online)
    : null;
  const needsAcknowledgement = selectedServerAgentStatus !== null && selectedServerAgentStatus !== "connected";

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (needsAcknowledgement && !acknowledgeNoAgent) {
      return;
    }
    setSubmitting(true);
    setError(null);

    const config: HealerYamlConfig = {
      version: 1,
      name,
      adapter,
      server_id: serverId || null,
      source: { type: sourceType, location: sourceLocation },
      windows: adapter === "windows-waitress-service" ? windows : null,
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
      ports: { start: portStart, end: portEnd },
      replicas: { min: minReplicas, max: maxReplicas },
      domain: hostname ? { hostname, cert_path: certPath || null, key_path: keyPath || null } : null,
      secrets: secretsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean),
    };

    const response = isEdit
      ? await apiFetch(`/applications/${applicationId}`, { method: "PATCH", body: JSON.stringify(config) })
      : await apiFetch("/applications", { method: "POST", body: JSON.stringify(config) });
    setSubmitting(false);

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(typeof body.detail === "string" ? body.detail : "Could not save the application — check the fields below.");
      return;
    }

    const application = await response.json();
    router.push(`/applications/${application.id}`);
    router.refresh();
  }

  return (
    <div>
      <h1 className="healer-page-title">{isEdit ? "Edit Application" : "Add Application"}</h1>
      <p className="healer-page-description">
        Describe an application the way <code>healer.yaml</code> would —{" "}
        {isEdit ? "changes are saved and can be re-validated" : "this saves and can be validated"}, but does not
        deploy anything by itself.
      </p>

      <form className="healer-card" style={{ maxWidth: 640 }} onSubmit={handleSubmit}>
        <label className="healer-field">
          Name
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        <label className="healer-field">
          Adapter
          <select value={adapter} onChange={(e) => switchAdapter(e.target.value as AdapterName)}>
            <option value="windows-waitress-service">Windows — Django/Waitress</option>
            <option value="linux-docker">Linux — Docker</option>
          </select>
        </label>

        <label className="healer-field">
          Target server
          <select
            required
            value={serverId}
            onChange={(e) => {
              setServerId(e.target.value);
              setAcknowledgeNoAgent(false);
            }}
          >
            <option value="" disabled>
              Select a {adapter === "windows-waitress-service" ? "Windows" : "Linux"} server…
            </option>
            {matchingServers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.hostname}) — {AGENT_STATUS_LABEL[agentStatus(s.agent_version, s.online)]}
              </option>
            ))}
          </select>
        </label>

        {matchingServers.length === 0 && (
          <div className="healer-empty-state" style={{ marginBottom: 12 }}>
            No {adapter === "windows-waitress-service" ? "Windows" : "Linux"} servers registered yet — add one and
            install the Agent on it first.
          </div>
        )}

        {selectedServer && selectedServerAgentStatus !== "connected" && (
          <div className="healer-issue healer-issue-warning" style={{ marginBottom: 12 }}>
            {selectedServerAgentStatus === "not_installed" ? (
              <>
                The Agent isn&apos;t installed on <strong>{selectedServer.name}</strong> yet — the Control Plane
                can&apos;t deploy or manage anything there until it is. Open{" "}
                <a href={`/servers/${selectedServer.id}`}>this server&apos;s page</a> for install steps.
              </>
            ) : (
              <>
                The Agent on <strong>{selectedServer.name}</strong> is installed but not currently connected. Check
                that its service is running — see <a href={`/servers/${selectedServer.id}`}>this server&apos;s page</a>.
              </>
            )}
            <label style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 8, fontWeight: 400 }}>
              <input
                type="checkbox"
                checked={acknowledgeNoAgent}
                onChange={(e) => setAcknowledgeNoAgent(e.target.checked)}
              />
              {isEdit ? "Save anyway" : "Save this application anyway"} — I&apos;ll get the Agent connected before
              deploying.
            </label>
          </div>
        )}

        <label className="healer-field">
          Source type
          <select value={sourceType} onChange={(e) => setSourceType(e.target.value as typeof sourceType)}>
            {adapter === "windows-waitress-service" ? (
              <>
                <option value="folder">Existing folder</option>
                <option value="git">Git repository</option>
              </>
            ) : (
              <>
                <option value="dockerfile">Dockerfile</option>
                <option value="image">Pre-built image</option>
              </>
            )}
          </select>
        </label>

        <label className="healer-field">
          {sourceType === "folder" && "Folder path"}
          {sourceType === "git" && "Git URL"}
          {sourceType === "dockerfile" && "Dockerfile path"}
          {sourceType === "image" && "Image reference (sha256 digest)"}
          <input
            required
            placeholder={sourceType === "folder" ? "C:\\apps\\erp" : sourceType === "image" ? "myrepo/app@sha256:..." : ""}
            value={sourceLocation}
            onChange={(e) => setSourceLocation(e.target.value)}
          />
        </label>

        {adapter === "windows-waitress-service" ? (
          <>
            <label className="healer-field">
              Python executable
              <input
                required
                placeholder="C:\apps\erp\venv\Scripts\python.exe"
                value={windows.python_executable}
                onChange={(e) => setWindows({ ...windows, python_executable: e.target.value })}
              />
            </label>
            <label className="healer-field">
              Requirements file (relative to source)
              <input
                value={windows.requirements_file}
                onChange={(e) => setWindows({ ...windows, requirements_file: e.target.value })}
              />
            </label>
            <label className="healer-field">
              manage.py (relative to source)
              <input value={windows.manage_py} onChange={(e) => setWindows({ ...windows, manage_py: e.target.value })} />
            </label>
            <label className="healer-field">
              WSGI module
              <input
                required
                placeholder="erp.wsgi"
                value={windows.wsgi_module}
                onChange={(e) => setWindows({ ...windows, wsgi_module: e.target.value })}
              />
            </label>
            <label className="healer-field">
              Settings module
              <input
                required
                placeholder="erp.settings.production"
                value={windows.settings_module}
                onChange={(e) => setWindows({ ...windows, settings_module: e.target.value })}
              />
            </label>
          </>
        ) : (
          <>
            <label className="healer-field">
              Internal container port
              <input
                type="number"
                required
                value={linux.internal_port}
                onChange={(e) => setLinux({ ...linux, internal_port: Number(e.target.value) })}
              />
            </label>
            <label className="healer-field">
              Environment variables (one per line, KEY=value — literal, non-secret config only)
              <textarea
                rows={3}
                value={envText}
                onChange={(e) => setEnvText(e.target.value)}
                placeholder={"MODE=production\nLOG_LEVEL=info"}
              />
            </label>
            <div className="healer-field-row">
              <label className="healer-field">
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
              <label className="healer-field">
                Memory limit (MB, optional)
                <input
                  type="number"
                  min="16"
                  placeholder="unlimited"
                  value={memoryLimitMb}
                  onChange={(e) => setMemoryLimitMb(e.target.value)}
                />
              </label>
            </div>
          </>
        )}

        <label className="healer-field">
          Health check path
          <input required value={healthPath} onChange={(e) => setHealthPath(e.target.value)} />
        </label>

        <div className="healer-field-row">
          <label className="healer-field">
            Health check interval (seconds)
            <input
              type="number"
              min={1}
              required
              value={healthIntervalSeconds}
              onChange={(e) => setHealthIntervalSeconds(Number(e.target.value))}
            />
          </label>
          <label className="healer-field">
            Health check timeout (seconds)
            <input
              type="number"
              min={1}
              required
              value={healthTimeoutSeconds}
              onChange={(e) => setHealthTimeoutSeconds(Number(e.target.value))}
            />
          </label>
        </div>

        <div className="healer-field-row">
          <label className="healer-field">
            Healthy threshold (consecutive passes)
            <input
              type="number"
              min={1}
              required
              value={healthyThreshold}
              onChange={(e) => setHealthyThreshold(Number(e.target.value))}
            />
          </label>
          <label className="healer-field">
            Unhealthy threshold (consecutive failures — allow more for a
            slow-starting app)
            <input
              type="number"
              min={1}
              required
              value={unhealthyThreshold}
              onChange={(e) => setUnhealthyThreshold(Number(e.target.value))}
            />
          </label>
        </div>

        <div className="healer-field-row">
          <label className="healer-field">
            Port range start
            <input type="number" required value={portStart} onChange={(e) => setPortStart(Number(e.target.value))} />
          </label>
          <label className="healer-field">
            Port range end
            <input type="number" required value={portEnd} onChange={(e) => setPortEnd(Number(e.target.value))} />
          </label>
        </div>

        <div className="healer-field-row">
          <label className="healer-field">
            Minimum replicas
            <input
              type="number"
              min={1}
              required
              value={minReplicas}
              onChange={(e) => setMinReplicas(Number(e.target.value))}
            />
          </label>
          <label className="healer-field">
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

        <label className="healer-field">
          Domain hostname (optional)
          <input placeholder="erp.ritrjpm.edu.in" value={hostname} onChange={(e) => setHostname(e.target.value)} />
        </label>
        {hostname && (
          <>
            <label className="healer-field">
              Existing certificate (.crt) path
              <input value={certPath ?? ""} onChange={(e) => setCertPath(e.target.value)} />
            </label>
            <label className="healer-field">
              Existing key (.key) path
              <input value={keyPath ?? ""} onChange={(e) => setKeyPath(e.target.value)} />
            </label>
          </>
        )}

        <label className="healer-field">
          Secret keys needed (one per line — values are set afterward, never here)
          <textarea
            rows={3}
            value={secretsText}
            onChange={(e) => setSecretsText(e.target.value)}
            placeholder={"DB_PASSWORD\nDJANGO_SECRET_KEY"}
          />
        </label>

        {error && <div className="healer-error">{error}</div>}

        <button type="submit" disabled={submitting || (needsAcknowledgement && !acknowledgeNoAgent)}>
          {submitting ? "Saving…" : isEdit ? "Save changes" : "Save application"}
        </button>
      </form>
    </div>
  );
}
