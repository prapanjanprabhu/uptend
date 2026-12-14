"use client";

import { useState } from "react";
import { apiFetch } from "@/lib/api";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { StatusBadge } from "@/components/StatusBadge";
import type { SecretKey, ValidationResponse } from "@/lib/types";

export function ValidatePanel({
  applicationId,
  secretNames,
  initialSecrets,
}: {
  applicationId: string;
  secretNames: string[];
  initialSecrets: SecretKey[];
}) {
  const canManageSecrets = useHasPermission("manage_applications");
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState<ValidationResponse | null>(null);
  const [secrets, setSecrets] = useState(initialSecrets);
  const [secretKey, setSecretKey] = useState(secretNames[0] ?? "");
  const [secretValue, setSecretValue] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);

  async function runValidate() {
    setValidating(true);
    const response = await apiFetch(`/applications/${applicationId}/validate`, { method: "POST" });
    setValidating(false);
    if (response.ok) {
      setResult(await response.json());
    }
  }

  async function saveSecret(event: React.FormEvent) {
    event.preventDefault();
    if (!secretKey) return;
    setSavingSecret(true);
    const response = await apiFetch(`/applications/${applicationId}/secrets`, {
      method: "POST",
      body: JSON.stringify({ key: secretKey, value: secretValue }),
    });
    setSavingSecret(false);
    if (response.ok) {
      setSecretValue("");
      const listed = await apiFetch(`/applications/${applicationId}/secrets`);
      if (listed.ok) setSecrets(await listed.json());
    }
  }

  async function deleteSecret(key: string) {
    if (!confirm(`Delete the stored value for "${key}"? The application will read it as unset.`))
      return;
    const response = await apiFetch(`/applications/${applicationId}/secrets/${key}`, {
      method: "DELETE",
    });
    if (response.ok) {
      const listed = await apiFetch(`/applications/${applicationId}/secrets`);
      if (listed.ok) setSecrets(await listed.json());
    }
  }

  const knownKeys = new Set(secrets.map((s) => s.key));

  return (
    <div>
      <div className="uptend-card" style={{ maxWidth: 640, marginBottom: 20 }}>
        <div className="uptend-card-title">Validate</div>
        <p className="uptend-card-description" style={{ marginBottom: 12 }}>
          Checks paths, the interpreter, Docker, port availability, the certificate pair, domain
          uniqueness, and secret references. Never deploys, migrates, or touches Nginx.
        </p>
        <button onClick={runValidate} disabled={validating}>
          {validating ? "Validating…" : "Run validation"}
        </button>

        {result && (
          <ul className="uptend-issue-list" style={{ marginTop: 16 }}>
            {result.issues.length === 0 ? (
              <li className="uptend-issue uptend-issue-info">No issues found.</li>
            ) : (
              result.issues.map((issue, index) => (
                <li key={index} className={`uptend-issue uptend-issue-${issue.severity}`}>
                  <span className="uptend-issue-field">{issue.field}</span>
                  {issue.message}
                </li>
              ))
            )}
          </ul>
        )}
      </div>

      {secretNames.length > 0 && (
        <div className="uptend-card" style={{ maxWidth: 640 }}>
          <div className="uptend-card-title">Secrets</div>
          <div style={{ maxHeight: 360, overflowY: "auto", marginBottom: 12 }}>
            <table className="uptend-table">
              <caption className="uptend-visually-hidden">
                Secret keys and whether a value is stored
              </caption>
              <thead>
                <tr>
                  <th>Key</th>
                  <th>Status</th>
                  {canManageSecrets && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {secretNames.map((name) => {
                  const isSet = knownKeys.has(name);
                  return (
                    <tr key={name}>
                      <td className="uptend-mono">{name}</td>
                      <td>
                        <StatusBadge
                          state={isSet ? "healthy" : "unknown"}
                          label={isSet ? "set" : "not set"}
                        />
                      </td>
                      {canManageSecrets && (
                        <td>
                          {isSet && (
                            <button
                              type="button"
                              className="uptend-btn-danger"
                              onClick={() => deleteSecret(name)}
                            >
                              Delete
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {canManageSecrets ? (
            <form onSubmit={saveSecret}>
              <label className="uptend-field">
                Key
                <select value={secretKey} onChange={(e) => setSecretKey(e.target.value)}>
                  {secretNames.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="uptend-field">
                Value
                <input
                  type="password"
                  value={secretValue}
                  onChange={(e) => setSecretValue(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <button type="submit" disabled={savingSecret || !secretValue}>
                {savingSecret ? "Saving…" : "Set secret"}
              </button>
            </form>
          ) : (
            <p className="uptend-card-description">
              Managing secrets requires the Operator or Administrator role.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
