"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { CONTROL_PLANE_URL } from "@/lib/config";
import { errorDetail, formatExpiry, type ApiToken, type CreatedApiToken } from "@/lib/security";
import { CopyButton } from "@/components/CopyButton";
import { LocalDateTime } from "@/components/LocalDateTime";
import styles from "./security.module.css";

const EXPIRY_OPTIONS: { label: string; value: string }[] = [
  { label: "30 days", value: "30" },
  { label: "90 days", value: "90" },
  { label: "1 year", value: "365" },
  { label: "2 years", value: "730" },
  { label: "No expiry", value: "never" },
];

export function ApiTokensView() {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [scopes, setScopes] = useState<string[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [created, setCreated] = useState<CreatedApiToken | null>(null);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [expiry, setExpiry] = useState("90");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [tokenResponse, scopeResponse] = await Promise.all([
        apiFetch("/api-tokens"),
        apiFetch("/api-tokens/scopes"),
      ]);
      if (!tokenResponse.ok || !scopeResponse.ok) {
        setLoadError(true);
        return;
      }
      setLoadError(false);
      setTokens(await tokenResponse.json());
      setScopes(await scopeResponse.json());
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function toggleScope(scope: string) {
    setChosen((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    const response = await apiFetch("/api-tokens", {
      method: "POST",
      body: JSON.stringify({
        name: name.trim(),
        scopes: chosen,
        expires_in_days: expiry === "never" ? null : Number(expiry),
      }),
    });
    setBusy(false);
    if (!response.ok) {
      setError(await errorDetail(response, "Could not create the token."));
      return;
    }
    setCreated(await response.json());
    setName("");
    setChosen([]);
    await load();
  }

  async function revoke(token: ApiToken) {
    const response = await apiFetch(`/api-tokens/${token.id}`, { method: "DELETE" });
    setRevoking(null);
    if (!response.ok) {
      setError(await errorDetail(response, "Could not revoke the token."));
      return;
    }
    setNotice(`Revoked token "${token.name}".`);
    await load();
  }

  if (loadError) {
    return (
      <div className="healer-error" role="alert">
        Could not load API tokens.
      </div>
    );
  }
  if (tokens === null) return <p className="healer-card-description">Loading…</p>;

  const showOwner = tokens.some((t) => t.owner_username);

  return (
    <div className={`${styles.page} ${styles.wide}`}>
      {notice && (
        <div className="healer-issue healer-issue-success" role="status">
          {notice}
        </div>
      )}

      {created && (
        <div className="healer-card">
          <div className="healer-card-title">Token created: {created.name}</div>
          <div className="healer-issue healer-issue-warning" role="alert">
            Copy this token now. It is shown only once and cannot be retrieved later.
          </div>
          <div className={styles.copyBox}>
            <code aria-label="New API token">{created.token}</code>
            <CopyButton text={created.token} label="Copy token" />
          </div>
          <button type="button" className="healer-ghost-button" onClick={() => setCreated(null)}>
            I have copied it
          </button>
        </div>
      )}

      <div className="healer-card">
        <div className="healer-card-title">Create a token</div>
        <form onSubmit={create}>
          <label className="healer-field">
            Name
            <input
              type="text"
              required
              maxLength={80}
              placeholder="e.g. CI deploy"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <fieldset className={styles.scopes}>
            <legend className="healer-field-label">Permissions</legend>
            {scopes.map((scope) => (
              <label key={scope}>
                <input
                  type="checkbox"
                  checked={chosen.includes(scope)}
                  onChange={() => toggleScope(scope)}
                />
                {scope}
              </label>
            ))}
          </fieldset>
          <label className="healer-field">
            Expires
            <select value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              {EXPIRY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <div className="healer-error" role="alert" hidden={!error}>
            {error}
          </div>
          <button type="submit" disabled={busy || !name.trim() || chosen.length === 0}>
            {busy ? "Creating…" : "Create token"}
          </button>
        </form>
      </div>

      <div className="healer-card">
        <div className="healer-card-title">Using a token</div>
        <p className="healer-card-description">
          Send it as a bearer token. Tokens act with only the permissions you gave them.
        </p>
        <div className={styles.copyBox}>
          <code>{`curl -H "Authorization: Bearer hlr_..." ${CONTROL_PLANE_URL}/servers`}</code>
        </div>
      </div>

      <div className={styles.tableWrap}>
        <table className="healer-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Token</th>
              {showOwner && <th>Owner</th>}
              <th>Permissions</th>
              <th>Expires</th>
              <th>Last used</th>
              <th>
                <span className="healer-visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {tokens.length === 0 && (
              <tr>
                <td colSpan={showOwner ? 7 : 6}>No API tokens yet.</td>
              </tr>
            )}
            {tokens.map((t) => (
              <tr key={t.id}>
                <td>{t.name}</td>
                <td>
                  <code>{t.prefix}…</code>
                </td>
                {showOwner && <td>{t.owner_username ?? "—"}</td>}
                <td>{t.scopes.join(", ")}</td>
                <td>{t.revoked_at ? "Revoked" : formatExpiry(t.expires_at)}</td>
                <td>{t.last_used_at ? <LocalDateTime value={t.last_used_at} /> : "Never"}</td>
                <td>
                  {!t.revoked_at && (
                    <button
                      type="button"
                      className="healer-btn-danger"
                      aria-label={`Revoke token ${t.name}`}
                      onClick={() => setRevoking(t)}
                    >
                      Revoke
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {revoking && (
        <div className="healer-modal-overlay" role="presentation" onClick={() => setRevoking(null)}>
          <div
            className="healer-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="revoke-title"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === "Escape") setRevoking(null);
            }}
          >
            <h3 id="revoke-title">Revoke this token?</h3>
            <p className="healer-card-description">
              Anything using &ldquo;{revoking.name}&rdquo; will stop working immediately.
            </p>
            <div className="healer-modal-actions">
              <button
                type="button"
                className="healer-ghost-button"
                autoFocus
                onClick={() => setRevoking(null)}
              >
                Cancel
              </button>
              <button type="button" className="healer-btn-danger" onClick={() => revoke(revoking)}>
                Revoke
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
