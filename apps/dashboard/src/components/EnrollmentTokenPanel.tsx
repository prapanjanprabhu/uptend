"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch } from "@/lib/api";
import { CONTROL_PLANE_URL } from "@/lib/config";
import { CopyButton } from "@/components/CopyButton";
import { LocalDateTime } from "@/components/LocalDateTime";
import { agentStatus } from "@/lib/agentStatus";
import type { EnrollmentToken } from "@/lib/types";

export function EnrollmentTokenPanel({
  serverId,
  os,
  online,
  agentVersion,
  initialTokens,
}: {
  serverId: string;
  os: "windows" | "linux";
  online: boolean;
  agentVersion: string | null;
  initialTokens: EnrollmentToken[];
}) {
  const router = useRouter();
  const [tokens, setTokens] = useState(initialTokens);
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSteps, setShowSteps] = useState(false);

  const status = agentStatus(agentVersion, online);
  const verifyCommand =
    os === "windows" ? "Get-Service UptendAgent" : "systemctl status uptend-agent";
  // The target machine must reach the Control Plane, so a localhost URL is
  // swapped for the address this dashboard was opened with.
  const [cpUrl, setCpUrl] = useState(CONTROL_PLANE_URL);
  useEffect(() => {
    const isLocal = (u: string) => /^(https?:\/\/)?(localhost|127\.0\.0\.1)([:/]|$)/i.test(u);
    if (!isLocal(CONTROL_PLANE_URL)) return;
    const browserHost = window.location.hostname;
    if (browserHost && !isLocal(browserHost)) {
      setCpUrl(CONTROL_PLANE_URL.replace(/localhost|127\.0\.0\.1/i, browserHost));
      return;
    }
    // Opened as localhost: ask the Control Plane for its LAN address instead.
    void apiFetch("/servers/control-plane-address").then(async (response) => {
      if (!response.ok) return;
      const { host } = await response.json();
      if (host) setCpUrl(CONTROL_PLANE_URL.replace(/localhost|127\.0\.0\.1/i, host));
    });
  }, []);
  const installCommand = issuedToken
    ? os === "windows"
      ? `irm "${cpUrl}/install/agent.ps1?token=${issuedToken}" | iex`
      : `curl -fsSL "${cpUrl}/install/agent.sh?token=${issuedToken}" | sudo sh`
    : "";

  // Issue the one-time install command automatically for a server with no
  // Agent, and keep checking so the page flips to "connected" by itself.
  useEffect(() => {
    if (status === "not_installed" && !issuedToken && !issuing) {
      void issueToken();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (status === "connected") return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [status, router]);

  async function issueToken() {
    setIssuing(true);
    setError(null);

    const response = await apiFetch(`/servers/${serverId}/enrollment-tokens`, { method: "POST" });
    setIssuing(false);

    if (!response.ok) {
      setError("Could not issue an enrollment token.");
      return;
    }

    const body = await response.json();
    setIssuedToken(body.token);
    router.refresh();

    const refreshed = await apiFetch(`/servers/${serverId}/enrollment-tokens`);
    if (refreshed.ok) {
      setTokens(await refreshed.json());
    }
  }

  async function revokeToken(tokenId: string) {
    const response = await apiFetch(`/servers/${serverId}/enrollment-tokens/${tokenId}`, {
      method: "DELETE",
    });
    if (response.ok) {
      setTokens((current) =>
        current.map((t) => (t.id === tokenId ? { ...t, revoked_at: new Date().toISOString() } : t)),
      );
    }
  }

  return (
    <div>
      <div className="uptend-card" style={{ maxWidth: 640, marginBottom: 16 }}>
        <div className="uptend-card-title">Agent</div>

        {status === "connected" && (
          <>
            <span className="uptend-badge uptend-badge-ok">Agent connected</span>
            <p className="uptend-card-description" style={{ marginBottom: 12 }}>
              Version {agentVersion} is running and reachable. The Control Plane can send it
              commands.
            </p>
            <button type="button" onClick={() => setShowSteps((v) => !v)}>
              {showSteps ? "Hide install command" : "Re-install / move this Agent"}
            </button>
          </>
        )}

        {status === "disconnected" && (
          <>
            <span className="uptend-badge uptend-badge-warning">Agent disconnected</span>
            <p className="uptend-card-description" style={{ marginBottom: 12 }}>
              Version {agentVersion} was enrolled but hasn&apos;t sent a heartbeat recently — check
              that the service is still running on the server:
            </p>
            <div className="uptend-code-block-row" style={{ marginBottom: 12 }}>
              <pre className="uptend-code-block">{verifyCommand}</pre>
              <CopyButton text={verifyCommand} />
            </div>
            <button type="button" onClick={() => setShowSteps((v) => !v)}>
              {showSteps ? "Hide install command" : "Re-install this Agent"}
            </button>
          </>
        )}

        {status === "not_installed" && (
          <>
            <span className="uptend-badge uptend-badge-warning">Agent not installed</span>
            <p className="uptend-card-description" style={{ marginBottom: 4 }}>
              This server can&apos;t be targeted by an application or controlled from the dashboard
              until the Agent is installed and connected.
            </p>
          </>
        )}

        {(status !== "connected" || showSteps) && (
          <div style={{ marginTop: 12 }}>
            <p className="uptend-card-description" style={{ marginBottom: 8 }}>
              Run this one command {os === "windows" ? "in an elevated PowerShell" : "as root"} on
              the server. It downloads the Agent, enrolls it and starts the service — nothing else
              to do.
            </p>
            <label
              className="uptend-card-description"
              style={{ display: "block", marginBottom: 8 }}
            >
              Control Plane address the server will use:{" "}
              <input
                value={cpUrl}
                onChange={(event) => setCpUrl(event.target.value.trim())}
                style={{ width: 260 }}
                aria-label="Control Plane address"
              />
            </label>
            {issuedToken ? (
              <>
                <div className="uptend-code-block-row">
                  <pre className="uptend-code-block">{installCommand}</pre>
                  <CopyButton text={installCommand} />
                </div>
                <p className="uptend-card-description" style={{ marginTop: 8 }}>
                  Single-use, valid for 60 minutes. Waiting for the Agent to connect — this page
                  updates by itself.
                </p>
              </>
            ) : (
              <button onClick={issueToken} disabled={issuing}>
                {issuing ? "Preparing…" : "Get install command"}
              </button>
            )}
            {error && <div className="uptend-error">{error}</div>}
            {cpUrl !== CONTROL_PLANE_URL || !/localhost|127\.0\.0\.1/i.test(cpUrl) ? null : (
              <div className="uptend-issue uptend-issue-warning" style={{ marginTop: 8 }}>
                This command points at <code>{cpUrl}</code>, which only works on this same machine.
                For another server, open the dashboard using this machine&apos;s LAN address and get
                the command again.
              </div>
            )}
            <p className="uptend-card-description" style={{ marginTop: 8 }}>
              Check the service later with <code>{verifyCommand}</code>.
            </p>
          </div>
        )}
      </div>

      <div className="uptend-card-title">Enrollment tokens</div>
      {tokens.length === 0 ? (
        <div className="uptend-empty-state">No tokens issued yet.</div>
      ) : (
        <table className="uptend-table">
          <thead>
            <tr>
              <th>Issued</th>
              <th>Expires</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {tokens.map((token) => {
              const state = token.used_at ? "used" : token.revoked_at ? "revoked" : "outstanding";
              return (
                <tr key={token.id}>
                  <td>
                    <LocalDateTime value={token.created_at} />
                  </td>
                  <td>
                    <LocalDateTime value={token.expires_at} />
                  </td>
                  <td>{state}</td>
                  <td>
                    {state === "outstanding" && (
                      <button className="uptend-btn-danger" onClick={() => revokeToken(token.id)}>
                        Revoke
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
