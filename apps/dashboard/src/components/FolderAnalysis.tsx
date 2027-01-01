"use client";

import { useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";

export type FieldStatus = "detected" | "guess" | "missing";

export interface AnalyzedField {
  value: string;
  status: FieldStatus;
  note?: string;
}

export interface AnalyzedEnvVar {
  name: string;
  required: boolean;
  conditional?: boolean;
  has_default: boolean;
  secret_like: boolean;
  generatable: boolean;
  in_dotenv: boolean;
  in_example: boolean;
}

export interface FolderAnalysisResult {
  /**
   * "django", "node" for a package.json project or plain static files, or
   * "dotnet" for a .NET project or published output (newer Agents).
   */
  kind?: "django" | "node" | "dotnet";
  /** The recognised framework ("next", "vite", ...) and its display name. */
  framework?: string;
  framework_label?: string;
  path: string;
  project_dir: string;
  nested: boolean;
  fields: Record<string, AnalyzedField>;
  env_vars: AnalyzedEnvVar[];
  python_candidates: { path: string; version: string }[];
  /** The Django release series the requirements ask for, e.g. "4.2" (newer Agents). */
  django_version?: string;
  has_dotenv: boolean;
  warnings: string[] | null;
  /** Git sources: what was checked out ("checked out branch main at …"). */
  checkout?: string;
  source_commit?: string;
  /** Git sources: the folder holding the project, when it is not the root. */
  subdirectory?: string;
}

/** A Git repository to analyze instead of a folder on the server. */
export interface GitAnalysisSource {
  location: string;
  ref: string;
  username: string;
  subdirectory: string;
  /** Typed into the form and not saved yet. */
  token: string;
  /** The saved application, whose stored token is used when none is typed. */
  applicationId?: string | null;
}

export type EnvAction = "skip" | "generate" | "import" | "value";
export type EnvPlan = Record<string, { action: EnvAction; value: string }>;

const SETTING_KEYS = [
  "python_version",
  "python_executable",
  "requirements_file",
  "manage_py",
  "wsgi_module",
  "settings_module",
  "static_dir",
  "media_dir",
  "log_dir",
  "runtime",
  "node_version",
  "build_script",
  "start_script",
  "start_file",
  "output_dir",
  "spa_fallback",
  "dotnet_version",
  "project_file",
  "entry_assembly",
  "build_configuration",
  "hosting",
  "site_dir",
] as const;

/**
 * The settings the application form can take from an analysis, as the
 * analysis reports them (spa_fallback is "true" or "false").
 */
export type DetectedSettings = Partial<Record<(typeof SETTING_KEYS)[number], string>>;

const DJANGO_FIELD_LABELS: [string, string][] = [
  ["manage_py", "manage.py"],
  ["settings_module", "Settings module"],
  ["wsgi_module", "WSGI module"],
  ["requirements_file", "Requirements"],
  ["python_version", "Uptend-managed Python"],
  ["python_executable", "Python on the server"],
  ["static_dir", "Static folder"],
  ["media_dir", "Media folder"],
  ["log_dir", "Log folder"],
];

const NODE_FIELD_LABELS: [string, string][] = [
  ["runtime", "Runs as"],
  ["node_version", "Uptend-managed Node.js"],
  ["package_manager", "Package manager"],
  ["build_script", "Build script"],
  ["start_script", "Start script"],
  ["start_file", "Start file"],
  ["output_dir", "Site folder"],
  ["spa_fallback", "Single-page app"],
];

const DOTNET_FIELD_LABELS: [string, string][] = [
  ["runtime", "Runs as"],
  ["project_file", "Project"],
  ["entry_assembly", "Published application"],
  ["site_dir", "Published site"],
  ["hosting", "Hosted by"],
  ["dotnet_version", "Uptend-managed .NET"],
  ["build_configuration", "Build configuration"],
];

const RUNTIME_LABEL: Record<string, string> = {
  node: "Node.js server",
  static: "Static site",
  dotnet: ".NET application",
};

/** Sensible starting choice for each variable the project reads. */
export function defaultEnvPlan(vars: AnalyzedEnvVar[]): EnvPlan {
  const plan: EnvPlan = {};
  for (const v of vars) {
    let action: EnvAction = "skip";
    if (v.required && v.generatable) action = "generate";
    else if (v.in_dotenv) action = "import";
    else if (v.required) action = "value";
    plan[v.name] = { action, value: "" };
  }
  return plan;
}

/** Names the application must list as required secrets. */
export function plannedSecretNames(plan: EnvPlan): string[] {
  return Object.entries(plan)
    .filter(([, p]) => p.action !== "skip")
    .map(([name]) => name);
}

/**
 * Stores the planned secrets for a saved application. Values never come back
 * from the server; `import` and `generate` are resolved server-side. Returns
 * human-readable failures (empty when everything worked).
 */
export async function applyEnvPlan(applicationId: string, plan: EnvPlan): Promise<string[]> {
  const failures: string[] = [];
  const toImport: string[] = [];
  for (const [name, p] of Object.entries(plan)) {
    if (p.action === "generate") {
      const response = await apiFetch(`/applications/${applicationId}/secrets/generate`, {
        method: "POST",
        body: JSON.stringify({ key: name }),
      });
      if (!response.ok) failures.push(`${name}: could not generate`);
    } else if (p.action === "value") {
      if (!p.value) {
        failures.push(`${name}: no value entered`);
        continue;
      }
      const response = await apiFetch(`/applications/${applicationId}/secrets`, {
        method: "POST",
        body: JSON.stringify({ key: name, value: p.value }),
      });
      if (!response.ok) failures.push(`${name}: could not be saved`);
    } else if (p.action === "import") {
      toImport.push(name);
    }
  }
  if (toImport.length) {
    const response = await apiFetch(`/applications/${applicationId}/secrets/import-env`, {
      method: "POST",
      body: JSON.stringify({ keys: toImport }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      failures.push(
        `import from .env failed${typeof body.detail === "string" ? `: ${body.detail}` : ""}`,
      );
    } else {
      const body = await response.json();
      for (const name of body.missing ?? []) failures.push(`${name}: not found in the .env file`);
    }
  }
  return failures;
}

function EnvRow({
  v,
  entry,
  hasDotenv,
  onPlan,
}: {
  v: AnalyzedEnvVar;
  entry: { action: EnvAction; value: string } | undefined;
  hasDotenv: boolean;
  onPlan: (next: { action: EnvAction; value: string }) => void;
}) {
  const current = entry ?? { action: "skip" as EnvAction, value: "" };
  return (
    <div className="uptend-env-row">
      <div className="uptend-env-name">
        <code title={v.name}>{v.name}</code>
        <span className="uptend-env-tags">
          {v.required ? (
            <span className="uptend-badge uptend-badge-warning">
              {v.conditional ? "required in production" : "required"}
            </span>
          ) : (
            <span className="uptend-env-tag">optional</span>
          )}
          {v.in_dotenv && <span className="uptend-env-tag">in .env</span>}
        </span>
      </div>
      <div className="uptend-env-action">
        <select
          aria-label={`Action for ${v.name}`}
          value={current.action}
          onChange={(e) => onPlan({ action: e.target.value as EnvAction, value: current.value })}
        >
          <option value="skip">Skip</option>
          {v.generatable && <option value="generate">Generate</option>}
          {hasDotenv && v.in_dotenv && <option value="import">Import from .env</option>}
          <option value="value">Enter value</option>
        </select>
        {current.action === "value" && (
          <input
            type="password"
            autoComplete="new-password"
            aria-label={`Value for ${v.name}`}
            placeholder="value (stored encrypted)"
            value={current.value}
            onChange={(e) => onPlan({ action: "value", value: e.target.value })}
          />
        )}
      </div>
    </div>
  );
}

const STATUS_MARK: Record<FieldStatus, { mark: string; className: string }> = {
  detected: { mark: "✓ found", className: "uptend-badge uptend-badge-ok" },
  guess: { mark: "! check", className: "uptend-badge uptend-badge-warning" },
  missing: { mark: "✗ not found", className: "uptend-badge uptend-badge-off" },
};

export function FolderAnalysis({
  serverId,
  path,
  analysis,
  plan,
  onAnalysis,
  onPlan,
  onApply,
  onUsePath,
  editing = false,
  git,
  onUseSubdirectory,
}: {
  serverId: string;
  path: string;
  analysis: FolderAnalysisResult | null;
  plan: EnvPlan;
  onAnalysis: (result: FolderAnalysisResult | null) => void;
  onPlan: (plan: EnvPlan) => void;
  onApply: (settings: DetectedSettings) => void;
  onUsePath: (path: string) => void;
  /** Editing a saved application: analyze on its own, but keep its settings. */
  editing?: boolean;
  /** Analyze this Git repository (checked out on the server) instead of path. */
  git?: GitAnalysisSource;
  onUseSubdirectory?: (subdirectory: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canAnalyze = Boolean(serverId && (git ? git.location.trim() : path.trim())) && !busy;

  function requestBody() {
    if (!git) return { server_id: serverId, path: path.trim() };
    const token = git.token.trim();
    return {
      server_id: serverId,
      git: {
        type: "git",
        location: git.location.trim(),
        ref: git.ref.trim() || null,
        username: git.username.trim() || null,
        subdirectory: git.subdirectory.trim() || null,
      },
      ...(token ? { token } : {}),
      ...(!token && git.applicationId ? { application_id: git.applicationId } : {}),
    };
  }

  async function analyze(automatic = false) {
    setBusy(true);
    setError(null);
    const response = await apiFetch("/applications/analyze", {
      method: "POST",
      body: JSON.stringify(requestBody()),
    });
    setBusy(false);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      setError(
        typeof body.detail === "string"
          ? body.detail
          : git
            ? "Could not analyze the repository — is the Agent connected?"
            : "Could not analyze the folder — is the Agent connected?",
      );
      return;
    }
    const result: FolderAnalysisResult = await response.json();
    onAnalysis(result);
    onPlan(defaultEnvPlan(result.env_vars));
    const settings: DetectedSettings = {};
    for (const key of SETTING_KEYS) {
      const field = result.fields[key];
      if (field?.value && field.status !== "missing") settings[key] = field.value;
    }
    // A Django project (older Agents analyze nothing else) runs on Python.
    if (!result.kind || result.kind === "django") settings.runtime = "python";
    if (!(automatic && editing)) onApply(settings);
  }

  // Automatic: once a server and folder are known, read the folder without
  // waiting for a click (once per server + folder, after typing settles).
  // A repository is only read on a click: each read downloads it.
  const autoKey = useRef("");
  useEffect(() => {
    const key = `${serverId}|${path.trim()}`;
    if (git || !serverId || !path.trim() || analysis || autoKey.current === key) return;
    const timer = setTimeout(() => {
      autoKey.current = key;
      void analyze(true);
    }, 700);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverId, path, analysis]);

  function setAction(name: string, action: EnvAction) {
    onPlan({ ...plan, [name]: { action, value: plan[name]?.value ?? "" } });
  }

  const isNode = analysis?.kind === "node";
  const isDotnet = analysis?.kind === "dotnet";
  // A Django setting read without a default is required, so it is already
  // listed; JavaScript and .NET code read settings without saying whether
  // they must be there, and a read with no fallback is worth showing.
  const shownVars = analysis
    ? analysis.env_vars.filter(
        (v) =>
          v.required || v.in_dotenv || v.in_example || ((isNode || isDotnet) && !v.has_default),
      )
    : [];
  const hiddenCount = analysis ? analysis.env_vars.length - shownVars.length : 0;
  // The ones that matter come first; plain optional settings sit in a
  // collapsed group so a project with dozens of them stays readable.
  const isMain = (v: AnalyzedEnvVar) =>
    v.required || (v.secret_like && v.in_dotenv) || (plan[v.name]?.action ?? "skip") !== "skip";
  const mainVars = shownVars.filter(isMain);
  const otherVars = shownVars.filter((v) => !isMain(v));

  function setAll(vars: AnalyzedEnvVar[], action: EnvAction) {
    const next = { ...plan };
    for (const v of vars) next[v.name] = { action, value: next[v.name]?.value ?? "" };
    onPlan(next);
  }

  return (
    <div className="span-2 uptend-analysis" data-testid="folder-analysis">
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button
          type="button"
          className="uptend-ghost-button"
          onClick={() => analyze()}
          disabled={!canAnalyze}
        >
          {busy
            ? git
              ? "Downloading and analyzing…"
              : "Analyzing…"
            : analysis
              ? "Analyze again"
              : git
                ? "Analyze repository"
                : "Analyze folder"}
        </button>
        <span style={{ opacity: 0.75, fontSize: 13 }}>
          {!serverId
            ? git
              ? "Select a target server first — the repository is downloaded on that server."
              : "Select a target server first — the folder is read on that server."
            : git
              ? "Downloads the repository on the selected server, reads it, deletes the copy and fills in the settings below."
              : "Reads the folder on the selected server and fills in the settings below."}
        </span>
      </div>
      {error && (
        <div className="uptend-issue uptend-issue-error" style={{ marginTop: 8 }}>
          {error}
        </div>
      )}

      {analysis && (
        <div style={{ marginTop: 10 }}>
          {analysis.checkout && (
            <p style={{ margin: "0 0 8px" }}>
              {analysis.checkout.charAt(0).toUpperCase() + analysis.checkout.slice(1)}.
            </p>
          )}
          {analysis.framework_label && (
            <p style={{ margin: "0 0 8px" }}>
              Recognised a <strong>{analysis.framework_label}</strong> project.
            </p>
          )}
          {analysis.nested &&
            (git ? (
              <div className="uptend-issue uptend-issue-warning" style={{ marginBottom: 8 }}>
                {isNode ? "package.json" : "manage.py"} is in the repository&apos;s{" "}
                <code>{analysis.subdirectory ?? analysis.project_dir}</code> folder.{" "}
                <button
                  type="button"
                  onClick={() => onUseSubdirectory?.(analysis.subdirectory ?? analysis.project_dir)}
                >
                  Deploy that folder
                </button>
              </div>
            ) : (
              <div className="uptend-issue uptend-issue-warning" style={{ marginBottom: 8 }}>
                {isNode ? "package.json" : "manage.py"} is inside{" "}
                <code>{analysis.project_dir}</code>.{" "}
                <button type="button" onClick={() => onUsePath(analysis.project_dir)}>
                  Use that folder as the source path
                </button>
              </div>
            ))}
          <table className="uptend-table uptend-table-compact">
            <tbody>
              {(isDotnet
                ? DOTNET_FIELD_LABELS
                : isNode
                  ? NODE_FIELD_LABELS
                  : DJANGO_FIELD_LABELS
              ).map(([key, label]) => {
                const field = analysis.fields[key];
                if (!field) return null;
                const mark = STATUS_MARK[field.status];
                const shown =
                  key === "runtime"
                    ? (RUNTIME_LABEL[field.value] ?? field.value)
                    : key === "spa_fallback"
                      ? field.value === "true"
                        ? "yes"
                        : "no"
                      : field.value;
                return (
                  <tr key={key}>
                    <td style={{ whiteSpace: "nowrap" }}>{label}</td>
                    <td>
                      <code>{shown || "—"}</code>
                      {field.note && <div style={{ opacity: 0.7, fontSize: 12 }}>{field.note}</div>}
                    </td>
                    <td style={{ whiteSpace: "nowrap" }}>
                      <span className={mark.className}>{mark.mark}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {analysis.python_candidates.length > 1 && (
            <label className="uptend-field" style={{ marginTop: 8 }}>
              Python on the server to use
              <select
                value={analysis.fields.python_executable?.value ?? ""}
                onChange={(e) => onApply({ python_executable: e.target.value })}
              >
                {analysis.python_candidates.map((p) => (
                  <option key={p.path} value={p.path}>
                    {p.version} — {p.path}
                  </option>
                ))}
              </select>
            </label>
          )}

          <h3 className="uptend-env-title">Environment variables &amp; secrets</h3>
          {git ? (
            <p className="uptend-env-hint">
              Stored encrypted and never shown. <strong>Generate</strong> creates a strong random
              value. Values in a repository are never imported: enter them here instead.
            </p>
          ) : (
            <p className="uptend-env-hint">
              Stored encrypted and never shown. <strong>Import</strong> reads the value from the
              project&apos;s <code>.env</code> on the server; <strong>Generate</strong> creates a
              strong random one.
            </p>
          )}
          {mainVars.length === 0 ? (
            <div className="uptend-empty-state" style={{ margin: 0 }}>
              No required environment variables were found.
            </div>
          ) : (
            <div className="uptend-env-list">
              {mainVars.map((v) => (
                <EnvRow
                  key={v.name}
                  v={v}
                  entry={plan[v.name]}
                  hasDotenv={analysis.has_dotenv}
                  onPlan={(next) => onPlan({ ...plan, [v.name]: next })}
                />
              ))}
            </div>
          )}
          {otherVars.length > 0 && (
            <details className="uptend-env-more" open>
              <summary>
                {otherVars.length} other setting{otherVars.length === 1 ? "" : "s"} found in your
                .env <small>(skipped by default)</small>
              </summary>
              {analysis.has_dotenv && (
                <div className="uptend-env-bulk">
                  <button type="button" onClick={() => setAll(otherVars, "import")}>
                    Import all from .env
                  </button>
                  <button type="button" onClick={() => setAll(otherVars, "skip")}>
                    Skip all
                  </button>
                </div>
              )}
              <div className="uptend-env-list">
                {otherVars.map((v) => (
                  <EnvRow
                    key={v.name}
                    v={v}
                    entry={plan[v.name]}
                    hasDotenv={analysis.has_dotenv}
                    onPlan={(next) => onPlan({ ...plan, [v.name]: next })}
                  />
                ))}
              </div>
            </details>
          )}
          {hiddenCount > 0 && (
            <p className="uptend-env-hint" style={{ marginTop: 6 }}>
              {hiddenCount} optional variable{hiddenCount === 1 ? "" : "s"} with{" "}
              {isNode ? "fallbacks in your code" : "defaults in your settings"} are not listed.
            </p>
          )}
          {analysis.warnings?.map((w) => (
            <div key={w} className="uptend-issue uptend-issue-warning" style={{ marginTop: 8 }}>
              {w}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
