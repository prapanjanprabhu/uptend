"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { responseError } from "@/lib/incidents";
import { useHasPermission } from "@/components/CurrentUserProvider";
import styles from "./ai.module.css";

export interface AiSettings {
  enabled: boolean;
  provider: "anthropic" | "openai_compatible";
  providers: string[];
  base_url: string | null;
  model: string;
  has_api_key: boolean;
  include_logs: boolean;
  max_log_lines: number;
  updated_at: string | null;
}

const PROVIDER_INFO: Record<
  AiSettings["provider"],
  { label: string; urlPlaceholder: string; urlHelp: string; models: string[] }
> = {
  anthropic: {
    label: "Anthropic (Claude)",
    urlPlaceholder: "https://api.anthropic.com (default)",
    urlHelp: "Leave blank to use Anthropic's public API.",
    models: ["claude-sonnet-4-5", "claude-opus-4-1", "claude-haiku-4-5"],
  },
  openai_compatible: {
    label: "OpenAI-compatible (OpenAI, Ollama, local models)",
    urlPlaceholder: "https://api.openai.com/v1",
    urlHelp:
      "Any server that speaks the OpenAI chat API. For Ollama on this machine use http://localhost:11434/v1 (no API key needed).",
    models: ["gpt-4o-mini", "gpt-4o", "llama3.1", "qwen2.5"],
  },
};

export function AiSettingsView() {
  const canManage = useHasPermission("manage_ai");
  const [settings, setSettings] = useState<AiSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<AiSettings["provider"]>("anthropic");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [includeLogs, setIncludeLogs] = useState(true);
  const [maxLogLines, setMaxLogLines] = useState(100);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);

  const apply = useCallback((s: AiSettings) => {
    setSettings(s);
    setEnabled(s.enabled);
    setProvider(s.provider);
    setBaseUrl(s.base_url ?? "");
    setModel(s.model);
    setIncludeLogs(s.include_logs);
    setMaxLogLines(s.max_log_lines);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await apiFetch("/ai/settings");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as AiSettings;
        if (!cancelled) apply(body);
      } catch {
        if (!cancelled) setLoadError("Could not load the AI settings.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apply]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    setMessage(null);
    const body: Record<string, unknown> = {
      enabled,
      provider,
      model: model.trim(),
      include_logs: includeLogs,
      max_log_lines: maxLogLines,
    };
    if (baseUrl.trim()) body.base_url = baseUrl.trim();
    if (apiKey) body.api_key = apiKey;
    try {
      const response = await apiFetch("/ai/settings", {
        method: "PUT",
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        setError(await responseError(response, "Could not save the settings."));
        return;
      }
      apply((await response.json()) as AiSettings);
      setApiKey("");
      setMessage("Settings saved.");
    } catch {
      setError("Could not reach the Control Plane.");
    } finally {
      setSaving(false);
    }
  }

  async function removeKey() {
    setError(null);
    setMessage(null);
    try {
      const response = await apiFetch("/ai/settings/api-key", { method: "DELETE" });
      if (!response.ok) {
        setError(await responseError(response, "Could not remove the key."));
        return;
      }
      setSettings((s) => (s ? { ...s, has_api_key: false } : s));
      setMessage("The stored API key was removed.");
    } catch {
      setError("Could not reach the Control Plane.");
    }
  }

  async function testConnection() {
    setTesting(true);
    setTestResult(null);
    try {
      const response = await apiFetch("/ai/settings/test", { method: "POST" });
      if (!response.ok) {
        setTestResult({ ok: false, text: await responseError(response, "The test failed.") });
        return;
      }
      const body = (await response.json()) as {
        ok: boolean;
        reply: string | null;
        error: string | null;
      };
      setTestResult(
        body.ok
          ? { ok: true, text: body.reply ?? "The provider answered." }
          : { ok: false, text: body.error ?? "The provider did not answer." },
      );
    } catch {
      setTestResult({ ok: false, text: "Could not reach the Control Plane." });
    } finally {
      setTesting(false);
    }
  }

  if (loadError && !settings) {
    return (
      <div className="healer-error" role="alert">
        {loadError}
      </div>
    );
  }
  if (!settings) {
    return (
      <p className="healer-card-description" role="status">
        Loading…
      </p>
    );
  }

  const info = PROVIDER_INFO[provider];
  const readOnly = !canManage;

  return (
    <div className={styles.settings}>
      {readOnly && (
        <p className={styles.note}>
          You can view these settings, but only an administrator can change them.
        </p>
      )}

      <form className="healer-card" onSubmit={save} aria-label="AI assistant settings">
        <div className="healer-card-title">AI assistant</div>
        <div className={styles.form}>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={enabled}
              disabled={readOnly}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>Enable the AI assistant on incidents</span>
          </label>

          <label className="healer-field">
            Provider
            <select
              value={provider}
              disabled={readOnly}
              onChange={(e) => setProvider(e.target.value as AiSettings["provider"])}
            >
              {(Object.keys(PROVIDER_INFO) as AiSettings["provider"][]).map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_INFO[p].label}
                </option>
              ))}
            </select>
          </label>

          <label className="healer-field">
            Base URL (optional)
            <input
              value={baseUrl}
              disabled={readOnly}
              placeholder={info.urlPlaceholder}
              aria-describedby="ai-url-help"
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            <span id="ai-url-help" className={styles.help}>
              {info.urlHelp}
            </span>
          </label>

          <label className="healer-field">
            Model
            <input
              value={model}
              required
              disabled={readOnly}
              list="ai-model-suggestions"
              onChange={(e) => setModel(e.target.value)}
            />
            <datalist id="ai-model-suggestions">
              {info.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>

          <div className="healer-field">
            <label htmlFor="ai-api-key">API key</label>
            {settings.has_api_key && (
              <div className={styles.keyRow}>
                <span>A key is stored</span>
                {!readOnly && (
                  <button
                    type="button"
                    className="healer-ghost-button"
                    onClick={() => void removeKey()}
                  >
                    Remove key
                  </button>
                )}
              </div>
            )}
            <input
              id="ai-api-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              disabled={readOnly}
              placeholder={settings.has_api_key ? "Leave blank to keep the stored key" : ""}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <span className={styles.help}>
              Write-only: the key is encrypted at rest and never shown again.
            </span>
          </div>

          <label className={styles.check}>
            <input
              type="checkbox"
              checked={includeLogs}
              disabled={readOnly}
              onChange={(e) => setIncludeLogs(e.target.checked)}
            />
            <span>Include recent log lines (redacted) in what is sent</span>
          </label>

          <label className="healer-field">
            Maximum log lines (10–500)
            <input
              type="number"
              min={10}
              max={500}
              value={maxLogLines}
              disabled={readOnly || !includeLogs}
              onChange={(e) => setMaxLogLines(Number(e.target.value))}
            />
          </label>
        </div>

        {error && (
          <div className="healer-error" role="alert">
            {error}
          </div>
        )}
        {message && (
          <p role="status" className={styles.sent}>
            {message}
          </p>
        )}

        <div className={styles.row}>
          {!readOnly && (
            <button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save"}
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              className="healer-ghost-button"
              disabled={testing}
              onClick={() => void testConnection()}
            >
              {testing ? "Testing…" : "Test connection"}
            </button>
          )}
        </div>
        <p className={styles.help} style={{ marginTop: 8 }}>
          Test connection uses the saved settings — save first if you changed anything.
        </p>
        {testResult && (
          <div
            role={testResult.ok ? "status" : "alert"}
            className={`${styles.result} ${testResult.ok ? styles.resultOk : "healer-error"}`}
          >
            {testResult.ok ? `Connected. Reply: ${testResult.text}` : testResult.text}
          </div>
        )}
      </form>

      <section className="healer-card" aria-label="Privacy">
        <div className="healer-card-title">What is sent to the provider</div>
        <div className={styles.privacy}>
          <div>
            <strong>Sent, after redaction</strong>
            <ul>
              <li>The incident timeline and summary</li>
              <li>Application name, adapter and replica counts</li>
              <li>Recent health check results and metrics</li>
              <li>Recent log lines, if enabled above (secrets and tokens masked)</li>
            </ul>
          </div>
          <div>
            <strong>Never sent</strong>
            <ul>
              <li>Secret values, passwords or API tokens</li>
              <li>Environment variable values</li>
              <li>Source code or files from your servers</li>
              <li>User accounts or sign-in details</li>
            </ul>
          </div>
        </div>
        <p className={styles.help} style={{ marginTop: 10 }}>
          The assistant is advisory only. It cannot run anything; every suggested action becomes an
          approval request that a person must approve.
        </p>
      </section>
    </div>
  );
}
