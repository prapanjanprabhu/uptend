"use client";

import { type FormEvent, useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useHasPermission } from "@/components/CurrentUserProvider";

type License = {
  state: "community" | "active" | "expired" | "invalid";
  edition: string;
  max_servers: number;
  servers_in_use: number;
  free_server_limit: number;
  license_id: string | null;
  customer: string | null;
  issued_on: string | null;
  expires_on: string | null;
  problem: string | null;
};

const STATE_LABEL: Record<License["state"], string> = {
  community: "Community edition (no licence)",
  active: "Active",
  expired: "Expired",
  invalid: "Not valid",
};

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

async function errorText(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}));
  return typeof body.detail === "string" ? capitalise(body.detail) : fallback;
}

export default function LicensePage() {
  const canManage = useHasPermission("manage_license");
  const [license, setLicense] = useState<License | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const response = await apiFetch("/license");
    if (!response.ok) {
      setLoadError(await errorText(response, "Could not load the licence."));
      return;
    }
    setLoadError(null);
    setLicense(await response.json());
  }, []);

  useEffect(() => {
    if (canManage) void load();
  }, [canManage, load]);

  async function activate(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const response = await apiFetch("/license", {
      method: "PUT",
      body: JSON.stringify({ key }),
    });
    setBusy(false);
    if (!response.ok) {
      setError(await errorText(response, "Could not activate this licence key."));
      return;
    }
    setKey("");
    setLicense(await response.json());
  }

  async function remove() {
    if (
      !confirm(
        "Remove the licence? Servers already registered keep running, but no new server can be added beyond the Community limit.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const response = await apiFetch("/license", { method: "DELETE" });
    setBusy(false);
    if (!response.ok) {
      setError(await errorText(response, "Could not remove the licence."));
      return;
    }
    await load();
  }

  if (!canManage) {
    return (
      <div>
        <h1 className="uptend-page-title">Licence</h1>
        <div className="uptend-error">
          Only the platform&apos;s Administrators manage the licence.
        </div>
      </div>
    );
  }

  const full = license !== null && license.servers_in_use >= license.max_servers;

  return (
    <div>
      <h1 className="uptend-page-title">Licence</h1>
      <p className="uptend-page-description">
        The licence sets how many servers this installation can manage. Without one, Uptend runs as
        the Community edition with up to {license?.free_server_limit ?? 3} servers. The limit only
        applies when adding a server: servers and applications already running are never stopped.
      </p>

      {loadError && <div className="uptend-error">{loadError}</div>}

      <div className="uptend-settings-grid">
        <div className="uptend-card">
          <div className="uptend-card-title">Current licence</div>
          {license === null ? (
            !loadError && <p className="uptend-card-description">Loading…</p>
          ) : (
            <>
              <dl className="uptend-definition-list">
                <dt>Status</dt>
                <dd>{STATE_LABEL[license.state]}</dd>
                <dt>Edition</dt>
                <dd>{capitalise(license.edition)}</dd>
                <dt>Servers</dt>
                <dd>
                  {license.servers_in_use} of {license.max_servers} in use
                  {full && " (limit reached)"}
                </dd>
                {license.customer && (
                  <>
                    <dt>Licensed to</dt>
                    <dd>{license.customer}</dd>
                  </>
                )}
                {license.license_id && (
                  <>
                    <dt>Licence ID</dt>
                    <dd>{license.license_id}</dd>
                  </>
                )}
                {license.license_id && (
                  <>
                    <dt>Expires</dt>
                    <dd>{license.expires_on ?? "Never"}</dd>
                  </>
                )}
              </dl>
              {license.problem && (
                <div className="uptend-error" style={{ marginTop: 12 }}>
                  {capitalise(license.problem)}. The Community limit applies until a valid licence
                  is added.
                </div>
              )}
              {license.state !== "community" && (
                <button
                  type="button"
                  className="uptend-btn-danger"
                  style={{ marginTop: 16 }}
                  onClick={remove}
                  disabled={busy}
                >
                  Remove licence
                </button>
              )}
            </>
          )}
        </div>

        <div className="uptend-card">
          <div className="uptend-card-title">
            {license?.state === "active" ? "Replace licence key" : "Add licence key"}
          </div>
          <form onSubmit={activate}>
            <label className="uptend-field">
              Licence key
              <textarea
                required
                rows={5}
                spellCheck={false}
                placeholder="UPTEND1.…"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                style={{ fontFamily: "var(--font-mono), ui-monospace, monospace" }}
              />
            </label>
            {error && <div className="uptend-error">{error}</div>}
            <button type="submit" disabled={busy || key.trim() === ""}>
              {busy ? "Checking…" : "Activate"}
            </button>
          </form>
          <p className="uptend-card-description" style={{ marginTop: 8 }}>
            Paste the key exactly as you received it; line breaks are ignored. The key is checked on
            this server and nothing is sent anywhere else.
          </p>
        </div>
      </div>
    </div>
  );
}
