# Installing the Agent on a Windows server

This is the exact sequence used to enroll every real Windows server verified
throughout this project (see the live-verification notes in
`docs/app-deployment.md`, `docs/self-healing.md`, `docs/blue-green-deployment.md`).

## Prerequisites

- Windows 10/11 or Windows Server, Administrator access.
- Outbound network access to the Control Plane's WebSocket port (see
  `docs/firewall-and-network.md` — no inbound rule is ever needed).
- Nothing for Python: an application set to an Uptend-managed Python
  (`windows.python_version`) gets that version installed by the Agent under
  `C:\ProgramData\Uptend\python\` on its first deploy (outbound HTTPS to
  `github.com` needed once per version). An application can instead point
  `windows.python_executable` at a Python already installed on the server.
  See [`docs/uptend-yaml.md`](uptend-yaml.md#python-uptend-managed-or-one-already-on-the-server).
- Nothing for Node.js either: a Node.js application or built static site
  (`windows.node_version`) gets that version installed under
  `C:\ProgramData\Uptend\node\` on its first deploy (outbound HTTPS to
  `nodejs.org` once per version, and to the npm registry for dependencies).
  See [`docs/uptend-yaml.md`](uptend-yaml.md#nodejs-applications-and-static-sites).

## 1. Get the binary and its checksum

Download `uptend-agent-windows-amd64.exe` and
`uptend-agent-windows-amd64.exe.sha256` for the release you're installing
(built by `make release-agent` — see `docs/release.md`). Verify it before
running anything:

```powershell
Get-FileHash uptend-agent-windows-amd64.exe -Algorithm SHA256
# compare against the .sha256 file's value
```

Place the binary somewhere permanent — it keeps running as the installed
service's executable, so don't delete or move it after installing.

## 2. Register the server and get an enrollment token

In the dashboard: **Servers -> Add Server**, OS = Windows. Then open that
server's detail page and issue an enrollment token (Administrator role
required) — it's single-use and expires (60 minutes by default).

## 3. Enroll

From an elevated PowerShell prompt, in the directory holding the binary:

```powershell
.\uptend-agent.exe enroll --control-plane https://<your-control-plane-host>:18081 --token <the-token-you-just-issued>
```

This saves a config file and a long-lived connection credential under the
Agent's data directory (`%ProgramData%\Uptend` by default — see
`agent/internal/config`). The raw enrollment token is single-use; the
credential this step receives is what the Agent reconnects with from then
on.

## 4. Install and start the Windows Service

```powershell
.\uptend-agent.exe service install
.\uptend-agent.exe service start
```

Confirm it's running:

```powershell
Get-Service UptendAgent
```

...and confirm it shows as **online** on the server's dashboard page —
that's the real signal the enrollment/service install worked end to end
(the Agent completed its WebSocket handshake and sent its first
heartbeat).

## Verifying it's really working

`uptend-agent.exe -version` prints the build version. Application
instances this Agent will manage run as their own separate Windows
Services (named `Uptend-<app-slug>-<port>`, installed under the
low-privilege `NT AUTHORITY\LocalService` account — see
`docs/app-deployment.md`) — the Agent itself typically runs as
LocalSystem so it can install/manage those.

## Uninstalling

```powershell
.\uptend-agent.exe service stop
.\uptend-agent.exe service uninstall
```

This removes the `UptendAgent` Windows Service only. It does **not**:
- Remove any application instance services the Agent installed
  (`Uptend-<app-slug>-<port>`) — stop/remove those first via the dashboard
  (scale to 0, or delete the application) so Uptend's own bookkeeping
  stays consistent; removing them out from under a live Instance row
  leaves the Control Plane thinking they still exist.
- Delete the Agent's data directory (journal, credential, logs) — remove
  `%ProgramData%\Uptend` by hand for a truly clean slate.
- Revoke the server's enrollment on the Control Plane side — do that from
  the dashboard (`POST /servers/{id}/agent/revoke`, Administrator role) if
  you're decommissioning the server for good, so its credential can never
  be used to reconnect.

## Re-installing / upgrading in place

The simple way: issue a new token on the server's dashboard page and run the
install command again. It downloads the new Agent and checks it before it
stops the running one, then swaps the file, re-enrolls and restarts the
service. If the swap fails it starts the old Agent again, so a failed update
never leaves the server without one.

By hand: stop the service, put the new version's binary at the same path,
start the service again — no re-enrollment needed, the saved credential and
config are untouched by a binary swap. Every application instance runs as a
service of that same file (`uptend-agent.exe instance-host ...`), so while
any of them runs Windows refuses to overwrite or delete it ("Cannot create a
file when that file already exists"). Rename the old file aside instead
(`Rename-Item uptend-agent.exe uptend-agent.exe.old`), which Windows allows,
then copy the new one in. Running instances keep the old file until their
service next starts; delete the `.old` copy once none uses it. See
`docs/upgrade-and-rollback.md`.
