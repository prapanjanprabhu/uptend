# Notes: agent-as-a-service model (dashboard-controlled clients)

Question raised: can Uptend work like a client running as a service on
Ubuntu/Windows, installed once, then fully controlled from the dashboard
(including installing dependencies)?

## Answer: this already exists, in progress

[`agent/`](agent/) is a Go binary built for exactly this:

- Enrolls once against the control-plane (one-time token from the
  dashboard's server detail page), then holds a persistent outbound
  WebSocket connection back to it (reconnect w/ backoff, heartbeats).
- Installs as a native OS service:
  - Windows: `uptend-agent service install` uses the Windows SCM.
  - Linux: `uptend-agent service install` uses systemd (or the
    standalone `agent/systemd/install.sh` for tarball bootstraps).
- Docs: [`agent/README.md`](agent/README.md),
  [`docs/windows-agent-install.md`](docs/windows-agent-install.md),
  [`docs/linux-agent-install.md`](docs/linux-agent-install.md),
  [`docs/agent-protocol.md`](docs/agent-protocol.md),
  [`docs/agent-runtime.md`](docs/agent-runtime.md).

Once installed, the dashboard drives it entirely by pushing commands over
that persistent connection, with offline queuing (`pending` commands
delivered the moment the agent reconnects).

## Important tradeoff: NOT a free-form/arbitrary-shell agent, by design

Commands are a closed set of exactly **ten** types, enforced by a Pydantic
enum (`app/db/models/enums.py:AgentCommandType`) — anything else is a 422
before it reaches the DB:

`inspect_host`, `validate_app`, `deploy_release`, `start_instance`,
`stop_instance`, `restart_instance`, `inspect_instance`, `collect_logs`,
`collect_metrics`, `update_proxy`.

Per [`docs/agent-protocol.md:38-47`](docs/agent-protocol.md#L38-L47):
> there is no shell/free-form command message anywhere in this protocol —
> by construction, not by convention.

So "install any and all dependency" as literal arbitrary remote shell
access is **not** how this is meant to work. Dependency/package
installation would need to go through `deploy_release` (structured app
deployment), not a raw exec command. Safer, but less flexible than a
generic remote-shell agent (e.g. SSH-based tools or a full RCE-style
agent).

## Current implementation status (as of 2026-09-28)

- Service install/start/stop/uninstall plumbing: **implemented** on both
  Windows and Linux (`internal/service`).
- Dispatcher recognizes all ten command types but only **`inspect_host`**
  is actually implemented. `deploy_release`, `start_instance`,
  `stop_instance`, `restart_instance`, `collect_logs`, `collect_metrics`,
  `update_proxy`, `validate_app`, `inspect_instance` are recognized and
  explicitly rejected as "not implemented" — scaffolded, not functional.
- Metrics collection (CPU/RAM/disk via gopsutil) exists in
  `internal/metrics` but isn't wired to a command handler yet
  (`collect_metrics` unimplemented).

So: "control everything from the dashboard once the client service is
installed" is the intended end state and the transport/service layer for
it is done — the actual command handlers (deploy, start/stop, logs,
metrics, proxy update) are the next phase of work.
