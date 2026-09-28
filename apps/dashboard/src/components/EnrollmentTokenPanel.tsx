"use client";

import { useState } from "react";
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
  const isLocalControlPlaneUrl = /^(https?:\/\/)?(localhost|127\.0\.0\.1)([:/]|$)/i.test(CONTROL_PLANE_URL);
  // Same filename the "get the binary" step (1) points at — every later
  // step's commands must run against that exact file, not a renamed/generic
  // one, or `service install`/`start` fail with "not recognized" (as they
  // did when this used a placeholder ".\healer-agent.exe" that didn't
  // match the real dist/ filename).
  const binaryName = os === "windows" ? "healer-agent-windows-amd64.exe" : "healer-agent-linux-amd64";
  const runPrefix = os === "windows" ? `.\\${binaryName}` : `sudo ./${binaryName}`;
  const enrollCommand = `${runPrefix} enroll --control-plane ${CONTROL_PLANE_URL} --token ${issuedToken ?? "<token>"}`;
  const installCommand =
    os === "windows"
      ? `.\\${binaryName} service install\n.\\${binaryName} service start`
      : `sudo ./agent/systemd/install.sh ./${binaryName}`;
  const verifyCommand = os === "windows" ? "Get-Service HealerAgent" : "systemctl status healer-agent";
  const distPath = os === "windows" ? `agent\\dist\\${binaryName}` : `agent/dist/${binaryName}`;
  const buildCommand =
    os === "windows"
      ? `cd agent\ngo build -o dist\\${binaryName} .\\cmd\\healer-agent`
      : `cd agent\ngo build -o dist/${binaryName} ./cmd/healer-agent`;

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
      <div className="healer-card" style={{ maxWidth: 640, marginBottom: 16 }}>
        <div className="healer-card-title">Agent</div>

        {status === "connected" && (
          <>
            <span className="healer-badge healer-badge-ok">Agent connected</span>
            <p className="healer-card-description" style={{ marginBottom: 12 }}>
              Version {agentVersion} is running and reachable. The Control Plane can send it commands.
            </p>
            <button type="button" onClick={() => setShowSteps((v) => !v)}>
              {showSteps ? "Hide install instructions" : "Show install instructions"}
            </button>
          </>
        )}

        {status === "disconnected" && (
          <>
            <span className="healer-badge healer-badge-warning">Agent disconnected</span>
            <p className="healer-card-description" style={{ marginBottom: 12 }}>
              Version {agentVersion} was enrolled but hasn&apos;t sent a heartbeat recently — check that the
              service is still running on the server:
            </p>
            <div className="healer-code-block-row" style={{ marginBottom: 12 }}>
              <pre className="healer-code-block">{verifyCommand}</pre>
              <CopyButton text={verifyCommand} />
            </div>
            <button type="button" onClick={() => setShowSteps((v) => !v)}>
              {showSteps ? "Hide re-enroll instructions" : "Show re-enroll instructions"}
            </button>
          </>
        )}

        {status === "not_installed" && (
          <>
            <span className="healer-badge healer-badge-warning">Agent not installed</span>
            <p className="healer-card-description" style={{ marginBottom: 4 }}>
              This server can&apos;t be targeted by an application or controlled from the dashboard until
              the Agent is installed and connected. Follow the steps below.
            </p>
          </>
        )}

        {(status !== "connected" || showSteps) && (
          <div className="healer-install-steps">
            <div className="healer-install-step">
              <div className="healer-install-step-number">1</div>
              <div className="healer-install-step-body">
                <p>
                  Get the Agent binary. <strong>Testing locally against this repo?</strong> It&apos;s usually
                  already built at <code>{distPath}</code> — just use that, no separate download needed. If it&apos;s
                  missing (or you&apos;ve changed the agent&apos;s code since), build it yourself:
                </p>
                <div className="healer-code-block-row">
                  <pre className="healer-code-block">{buildCommand}</pre>
                  <CopyButton text={buildCommand} />
                </div>
                <p style={{ marginTop: 8 }}>
                  Installing on a real, separate server instead? Download the release binary and{" "}
                  <strong>verify its checksum</strong> before running anything — see{" "}
                  {os === "windows" ? "docs/windows-agent-install.md" : "docs/linux-agent-install.md"}. Either way,
                  place it somewhere permanent — it stays in place as the installed service&apos;s executable.
                </p>
              </div>
            </div>

            <div className="healer-install-step">
              <div className="healer-install-step-number">2</div>
              <div className="healer-install-step-body">
                <p>Issue a single-use enrollment token (expires in 60 minutes):</p>
                <button onClick={issueToken} disabled={issuing}>
                  {issuing ? "Issuing…" : "Issue enrollment token"}
                </button>
                {error && <div className="healer-error">{error}</div>}
                {issuedToken && (
                  <div className="healer-token-reveal">
                    <div>This token is shown once — copy it now:</div>
                    <code>{issuedToken}</code>
                  </div>
                )}
              </div>
            </div>

            <div className="healer-install-step">
              <div className="healer-install-step-number">3</div>
              <div className="healer-install-step-body">
                <p>
                  From {os === "windows" ? "an elevated PowerShell prompt" : "a root shell"} on the server, in the
                  directory holding the binary:
                </p>
                <div className="healer-code-block-row">
                  <pre className="healer-code-block">{enrollCommand}</pre>
                  <CopyButton text={enrollCommand} />
                </div>
                {isLocalControlPlaneUrl && (
                  <div className="healer-issue healer-issue-warning" style={{ marginTop: 8 }}>
                    This dashboard is configured with <code>{CONTROL_PLANE_URL}</code>, which only reaches the
                    Control Plane from <strong>this same machine</strong>. If this server is a different physical
                    or virtual machine, replace <code>localhost</code> in the command above with an address for
                    this host that <strong>the target server</strong> can actually reach (its LAN IP or hostname) —
                    otherwise enrollment will time out.
                  </div>
                )}
              </div>
            </div>

            <div className="healer-install-step">
              <div className="healer-install-step-number">4</div>
              <div className="healer-install-step-body">
                <p>Install and start it as a native {os === "windows" ? "Windows Service" : "systemd service"}:</p>
                <div className="healer-code-block-row">
                  <pre className="healer-code-block">{installCommand}</pre>
                  <CopyButton text={installCommand} />
                </div>
              </div>
            </div>

            <div className="healer-install-step">
              <div className="healer-install-step-number">5</div>
              <div className="healer-install-step-body">
                <p>Confirm it&apos;s running, then refresh this page — it should show as Agent connected:</p>
                <div className="healer-code-block-row">
                  <pre className="healer-code-block">{verifyCommand}</pre>
                  <CopyButton text={verifyCommand} />
                </div>
                <button type="button" onClick={() => router.refresh()}>
                  Refresh status
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="healer-card-title">Enrollment tokens</div>
      {tokens.length === 0 ? (
        <div className="healer-empty-state">No tokens issued yet.</div>
      ) : (
        <table className="healer-table">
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
                  <td><LocalDateTime value={token.created_at} /></td>
                  <td><LocalDateTime value={token.expires_at} /></td>
                  <td>{state}</td>
                  <td>
                    {state === "outstanding" && (
                      <button className="healer-btn-danger" onClick={() => revokeToken(token.id)}>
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
