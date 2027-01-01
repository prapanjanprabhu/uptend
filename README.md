<div align="center">

# Uptend

**Deploy, scale and heal your applications from one place.**

A self-hosted deployment and application-management platform for Windows and Linux servers.

[![CI](https://github.com/prapanjanprabhu/uptend/actions/workflows/ci.yml/badge.svg)](https://github.com/prapanjanprabhu/uptend/actions/workflows/ci.yml)
[![End-to-end demo](https://github.com/prapanjanprabhu/uptend/actions/workflows/demo.yml/badge.svg)](https://github.com/prapanjanprabhu/uptend/actions/workflows/demo.yml)
[![Release](https://img.shields.io/github/v/release/prapanjanprabhu/uptend)](https://github.com/prapanjanprabhu/uptend/releases/latest)

</div>

---

Register your servers, connect application code, deploy it, control how many instances run, route
traffic through one central Nginx gateway, watch health, and roll back bad releases, all from one web
dashboard.

> **Uptend is the management system. It never sits in the normal application request path.** If the
> control plane goes offline, applications that are already deployed keep serving traffic.

<p align="center">
  <a href="https://github.com/prapanjanprabhu/uptend/releases/download/v1.0.0/Uptend-demo.mp4"><img src="docs/images/self-heal.gif" alt="An application's container is stopped on purpose: Uptend marks it unhealthy, restarts it, and it is healthy again" width="100%"></a>
</p>
<p align="center"><sub>A container is stopped on purpose and Uptend heals it by itself. <a href="https://github.com/prapanjanprabhu/uptend/releases/download/v1.0.0/Uptend-demo.mp4">Watch the full demo video</a>.</sub></p>

<p align="center">
  <img src="docs/images/landing-page.png" alt="Uptend's landing page" width="100%">
</p>

| The console | Windows and Linux servers, both online |
|---|---|
| <img src="docs/images/console-overview.png" alt="Uptend console overview with two servers online and recent deployments"> | <img src="docs/images/servers.png" alt="Servers page with a Windows and a Linux server online"> |
| **Every deployment, scale and rollback** | **Adding a .NET application hosted under IIS** |
| <img src="docs/images/deployments.png" alt="Deployments page with three successful deployments"> | <img src="docs/images/new-dotnet-application.png" alt="Add Application form with .NET selected and IIS hosting"> |

## Contents

1. [Architecture](#architecture)
2. [Agents](#agents)
3. [How a deployment flows](#how-a-deployment-flows)
4. [Components](#components)
5. [Repository structure](#repository-structure)
6. [Technology](#technology)
7. [Quickstart](#quickstart)
8. [End-to-end demo](#end-to-end-demo)
9. [Ports](#ports)
10. [Security model](#security-model)
11. [Deploy one application on multiple servers](#deploy-one-application-on-multiple-servers)
12. [Documentation](#documentation)
13. [License](#license)
14. [Build history](#build-history)

## Architecture

Two paths run side by side and never mix: the **management path** (how Uptend decides and acts) and
the **user-traffic path** (how your users reach your applications).

```mermaid
flowchart TB
    ADMIN(["Administrator"])
    USER(["End user"])

    subgraph PLATFORM["Uptend platform (your server) - management path"]
        direction TB
        DASH["Dashboard<br/>Next.js"]
        CP["Control Plane API<br/>FastAPI"]
        DB[("PostgreSQL<br/>state, audit log, job queue")]
        WORKER["Worker<br/>Celery"]
        GM["Gateway Manager<br/>restricted, local only"]
        DASH --> CP
        CP <--> DB
        WORKER <--> DB
        CP --> GM
    end

    subgraph GATE["Public gateway - user-traffic path"]
        NGINX["Central Nginx<br/>least_conn, healthy instances only"]
    end

    subgraph SERVER["Each managed server (Windows or Linux)"]
        direction TB
        AGENT["Agent<br/>Go, outbound-only"]
        INST["Application instances<br/>Waitress, systemd or Docker"]
        AGENT -- "structured commands only" --> INST
    end

    ADMIN --> DASH
    USER ==> NGINX
    GM -- "writes config, nginx -t, reloads" --> NGINX
    AGENT -- "outbound WebSocket<br/>no inbound port needed" --> CP
    NGINX ==> INST

    classDef mgmt fill:#efe8fb,stroke:#6633cc,color:#1b1233
    classDef traffic fill:#dcfce7,stroke:#15803d,color:#14532d
    class DASH,CP,DB,WORKER,GM,AGENT mgmt
    class NGINX,INST,USER traffic
```

**What the diagram says**

- Agents only ever open an *outbound* connection to the control plane, so a managed server needs no
  inbound firewall rule.
- The control plane never runs a shell on a server. It sends one of a fixed set of structured commands
  and the agent runs the matching built-in handler.
- Only the Gateway Manager touches the Nginx config. It renders, validates (`nginx -t`), activates
  atomically and restores the last working config if anything fails.
- User traffic goes `User → Nginx → instance`. PostgreSQL and the control plane are not on that path.

## Agents

The work on each server is done by Uptend's agents, written in Go. They run next to your
applications, take orders from the control plane and report back. Three agents ship with Uptend:

| Agent | Program | Runs on | Purpose |
|---|---|---|---|
| **Windows Agent** | `uptend-agent-windows-amd64.exe` | Windows Server and Windows 10/11, as a Windows Service | Deploys and runs applications as Windows Services or IIS sites: Python (Django on Waitress), Node.js, .NET (ASP.NET Core and .NET Framework) and static sites. |
| **Linux Agent** | `uptend-agent-linux-amd64` | Linux x64, as a systemd unit | Deploys and runs applications as Docker containers or systemd services: Python (Django on Waitress), Node.js, ASP.NET Core and static sites. |
| **Platform Setup** | `uptend-platform-setup` | Windows or Linux | Installs the Uptend platform itself (control plane, worker, dashboard, PostgreSQL) as native OS services, with no Docker. |

What the Windows and Linux agents do:

- **Enrol once, then connect outbound only.** A single-use token from the dashboard becomes a
  long-lived credential. The agent keeps one outbound WebSocket to the control plane and reconnects
  with backoff, so a managed server needs no inbound port.
- **Run structured commands, never a shell.** A fixed set: inspect the host, analyse an application,
  validate it, deploy a release, start, stop, check health and collect logs.
- **Recognise applications.** Point one at a folder or Git repository and it detects the framework
  (Django, Node.js, .NET, static) and suggests the settings.
- **Build and deploy releases.** Each release is fetched, built with an Uptend-managed runtime (Python,
  Node.js or the .NET SDK, installed per server and checksum-pinned) and kept in its own folder, so a
  rollback is quick.
- **Keep applications healthy.** They report health, CPU, RAM, disk and logs. When an instance fails,
  the control plane's self-healing has the agent restart or recreate it.

**.NET on Windows.** The Windows Agent hosts ASP.NET Core and .NET Framework applications under IIS,
Microsoft's web server: it creates the site and its application pool, passes the application's
secrets as the pool's environment variables, gives IIS access to the application's folder, and
removes it all cleanly. ASP.NET Core can also run as a Windows Service. See
[`docs/dotnet-applications.md`](docs/dotnet-applications.md).

## How a deployment flows

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Administrator
    participant D as Dashboard
    participant C as Control Plane
    participant A as Agent (on the server)
    participant G as Gateway Manager
    participant N as Nginx

    Admin->>D: Deploy release
    D->>C: POST /applications/{id}/releases
    C->>A: deploy_release (structured command)
    A-->>C: Release built on reserved ports
    C->>A: start_instance (new release)
    A-->>C: Instances up
    loop Health gate
        C->>A: Check each new instance
        A-->>C: Healthy or not
    end
    alt Every new instance is healthy
        C->>G: Switch upstream to the new release
        G->>N: Render, nginx -t, atomic reload
        N-->>G: OK
        C->>A: Drain and stop the old release
        C-->>D: Deployment succeeded
    else Any check or the Nginx test fails
        C-->>D: Deployment failed
        Note over N: Traffic never left the active release
    end
```

Rollback uses the same health-gated switch, restoring a previous successful release from its
already-built code.

## Components

| Component | Path | Role |
|---|---|---|
| **Dashboard** | `apps/dashboard` | Public website (landing, sign in, sign up) and the signed-in console for servers, applications, deployments, certificates, reports, audit log and users. |
| **Control Plane** | `services/control-plane` | FastAPI API. Authentication, roles and permissions, the data model, deployment, scaling and self-healing logic, and the agent WebSocket. |
| **Worker** | `services/worker` | Celery worker with a PostgreSQL broker and result backend. Wired in and connected, with only a health-ping task so far; deployments, health checks and self-healing run inside the Control Plane. |
| **Gateway Manager** | `services/gateway-manager` | Restricted service that owns the central Nginx config (templates, validation, atomic activation, restore). |
| **Agent** | prebuilt binaries | Go agent on each managed server. Enrols once, keeps an outbound WebSocket, runs structured commands, reports CPU, RAM, disk, health and logs. Runs as a Windows Service or a systemd unit. See [Agents](#agents); its source code is not in this repository ([agent binaries](#agent-binaries)). |
| **Platform setup** | prebuilt binaries | Installer that stands up the whole platform natively (no Docker) as OS services. Distributed with the Agent. |
| **Protocols** | `protocols` | Versioned JSON schemas for control-plane and agent messages. |
| **Deploy** | `deploy` | Docker Compose stack and release compose file. |

## Repository structure

```text
.
├── apps/
│   └── dashboard/                 Next.js 14 + TypeScript web app
│       ├── src/app/               routes: welcome, login, signup and the (dashboard) console
│       ├── src/components/        UI components and their tests
│       ├── src/lib/               API client, auth and config helpers
│       ├── src/middleware.ts      public pages vs. sign-in required
│       ├── public/                favicon and static assets
│       └── e2e/                   Playwright end-to-end specs
├── services/
│   ├── control-plane/             FastAPI API
│   │   ├── app/api/routes/        auth, servers, agents, applications, deployments,
│   │   │                          logs, metrics, reports, users, audit, notifications, ws
│   │   ├── app/services/          deployment, release, scale, self-healing, health,
│   │   │                          gateway, mfa, audit, secrets, reconcile
│   │   ├── app/domain/            permissions, state machines, command permissions
│   │   ├── app/repositories/      database access (routes hold no raw queries)
│   │   ├── app/schemas/           request and response models
│   │   ├── app/ws/                agent WebSocket handling
│   │   ├── migrations/            Alembic migrations
│   │   └── tests/
│   ├── worker/                    Celery worker
│   └── gateway-manager/           restricted Nginx config owner
│       └── app/templates/         Nginx config templates (Jinja2)
├── protocols/                     versioned JSON schemas (v1, v2)
├── deploy/                        docker-compose.yml, docker-compose.release.yml, certs
├── scripts/                       backup and restore rehearsal, load test
├── docs/                          architecture, security, install and operations guides
├── docker-compose.yml             root entry point that includes deploy/docker-compose.yml
├── Makefile                       setup, up, down, test, lint, migrate, backup, build-agent
├── .env.example                   configuration template
└── VERSION
```

## Technology

| Layer | Choice |
|---|---|
| Dashboard | Next.js 14, React, TypeScript, Vitest, Playwright |
| Control Plane | FastAPI, SQLAlchemy, Alembic |
| Persistence and queue | PostgreSQL 16 and Celery (Postgres broker, no Redis) |
| Agent | Go, outbound secure WebSocket, Windows and Linux |
| Public gateway | One central Nginx behind the restricted Gateway Manager |
| Windows adapter | A Windows Service: Django on Waitress, a Node.js server, a .NET application, or a static site; or an IIS site for ASP.NET Core and .NET Framework applications |
| Linux adapters | Docker containers, or a systemd service: Django on Waitress, a Node.js server, a .NET application, or a static site |
| Runtimes | Uptend-managed Python, Node.js and .NET, installed per server by the Agent and checksum-pinned |
| Metrics and logs | Agent snapshots pushed to the control plane; log tail in the dashboard |
| Certificates | Existing CRT and KEY file paths only |

Not in V1: Prometheus, Loki, Grafana, ACME, Kubernetes, remote shell.

## Quickstart

```bash
cp .env.example .env
make setup
make up
```

- Dashboard: <http://localhost:3000>
- Control Plane health check: <http://localhost:18081/health>

Create the first administrator with `make bootstrap-admin`, then open the dashboard and sign in.
Useful targets: `make down`, `make logs`, `make ps`, `make migrate`, `make test`, `make lint`.
Full instructions: [`docs/development.md`](docs/development.md).

Prefer no Docker? [`docs/native-install.md`](docs/native-install.md) installs the platform as native
Windows or Linux services.

### Agent binaries

The [agents](#agents)' source code is kept in a private repository. Prebuilt binaries are attached
to each [release](https://github.com/prapanjanprabhu/uptend/releases/latest), with a `SHA256SUMS.txt` file to check them against. To
register servers, put them in `agent/bin/`, where the control plane serves them to the install
command each new server runs:

```bash
mkdir -p agent/bin && cd agent/bin
base=https://github.com/prapanjanprabhu/uptend/releases/download/v1.0.0
curl -fL -O "$base/uptend-agent-linux-amd64" -O "$base/uptend-agent-windows-amd64.exe" -O "$base/SHA256SUMS.txt"
sha256sum -c SHA256SUMS.txt
```

On Windows, compare the output of `Get-FileHash .\uptend-agent-windows-amd64.exe` with its line in
`SHA256SUMS.txt`. The Windows binary is not code-signed, so SmartScreen may warn about an unknown
publisher.

```text
agent/bin/
├── uptend-agent-windows-amd64.exe
└── uptend-agent-linux-amd64
```

Without them the dashboard, the control plane and everything else still run, but no server can
enrol. The guides below that build the Agent from source (`make build-agent`, `go build`) apply to
its private repository.

## End-to-end demo

`scripts/demo.sh` (or `make demo`) shows the whole loop on one machine in a few minutes. It:

1. starts Uptend with Docker Compose, creating `.env` with random secrets if there is none;
2. downloads the Linux agent from the v1.0.0 release and checks its SHA-256 checksum;
3. registers a server and runs the agent in a container;
4. deploys a small web application and checks that it answers;
5. stops the application's container on purpose and waits until Uptend has healed it.

```text
==> Stopping hello-uptend on purpose
    stopped container Uptend-hello-uptend-9400

==> Waiting for Uptend to heal it
    +0s  9400 running True
    +7s  9400 running False
    +9s  9400 restarting False
    healed in 10s: hello-uptend answers again on http://localhost:9400
```

It needs Docker with Compose v2.20 or later, curl and Python 3, on Linux or on Docker Desktop with
host networking turned on. `scripts/demo.sh --clean` removes the demo agent and application.

Two GitHub Actions workflows run on every push to `main`: [CI](.github/workflows/ci.yml) runs the
linters and tests of the control plane, the worker, the gateway manager and the dashboard, and
[End-to-end demo](.github/workflows/demo.yml) runs this script on a fresh machine.

## Ports

| Port | Service | Exposure |
|---|---|---|
| 3000 | Dashboard | Administrators' browsers |
| 8000 | Control Plane (API and agent WebSocket) | Administrators and every managed server's agent. Put TLS in front in real deployments. |
| 8080 / 8443 | Central Nginx gateway (HTTP / HTTPS) | Your users |
| 8100 | Gateway Manager | **Local only** (bound to 127.0.0.1). Never expose it. |
| 15432 | PostgreSQL (host mapping) | **Local only** (bound to 127.0.0.1). Never expose it. |

Managed servers need **no inbound rule**: only outbound access to the control plane's port. See
[`docs/firewall-and-network.md`](docs/firewall-and-network.md).

## Security model

- **Sessions:** short-lived signed access cookie plus a revocable, rotating, database-backed refresh
  session. Reusing a revoked refresh token signs the user out everywhere.
- **CSRF:** double-submit token on every mutating request.
- **Roles:** Administrator, Operator, Viewer, enforced on every route; buttons a role can't use are hidden.
- **Two-step sign-in:** standard TOTP with single-use recovery codes, optionally mandatory per role.
- **Brute-force protection:** failed-sign-in lockout that doesn't reveal which usernames exist.
- **Audit log:** every sign-in and permission-gated action, hash-chained so tampering is detectable.
- **Secrets:** application secrets encrypted at rest; log lines are redacted before they leave the control plane.
- **No shell, ever:** agents accept a fixed set of structured commands only.
- **Isolation:** Gateway Manager and PostgreSQL are never exposed; agents connect outbound only.

Details: [`docs/security.md`](docs/security.md), [`docs/auth.md`](docs/auth.md),
[`docs/security-boundaries.md`](docs/security-boundaries.md).

## Deploy one application on multiple servers

Register and connect each server, then select multiple target servers in the application form. Set the
replica bounds and use **Scale** to choose the live replica count. Uptend places replicas across the
selected servers, builds the release on each host that needs one, and routes healthy instances through
the same gateway. Release updates and rollbacks use the selected hosts too. Existing single-server
applications continue to work without configuration changes.

For local-folder or Dockerfile sources, the same source path and code must be available on each
selected server. Docker image references must be pullable by each selected server. Selected servers
must use the operating system the adapter requires and have connected agents. See
[`docs/scaling.md`](docs/scaling.md).

## Documentation

| Topic | Guide |
|---|---|
| Architecture and data | [architecture](docs/architecture.md), [data model](docs/data-model.md), [API reference](docs/api-reference.md) |
| Installing | [native install](docs/native-install.md), [Windows agent](docs/windows-agent-install.md), [Linux agent](docs/linux-agent-install.md), [firewall and network](docs/firewall-and-network.md) |
| Deploying | [app deployment](docs/app-deployment.md), [.NET applications](docs/dotnet-applications.md), [validation](docs/app-validation.md), [blue-green and rollback](docs/blue-green-deployment.md), [scaling](docs/scaling.md), [self-healing](docs/self-healing.md) |
| Adapters | [Linux Docker](docs/linux-docker-adapter.md), [Linux native](docs/linux-native-adapter.md), [gateway routing](docs/gateway-routing.md) |
| Operating | [runbook](docs/operations-runbook.md), [metrics and logs](docs/metrics-and-logs.md), [backup and restore](docs/backup-and-restore.md), [upgrade and rollback](docs/upgrade-and-rollback.md), [troubleshooting](docs/troubleshooting.md) |
| Security | [security](docs/security.md), [auth](docs/auth.md), [security boundaries](docs/security-boundaries.md) |
| Developing | [development guide](docs/development.md), [dashboard](docs/dashboard.md), [design system](docs/design-system.md), [release](docs/release.md) |

## License

Uptend is licensed under the [Elastic License 2.0](LICENSE). You may use, copy, modify and
redistribute it, but you may not provide it to others as a hosted or managed service, and you may not
move, change, disable or circumvent its license-key functionality. The full terms are in
[`LICENSE`](LICENSE).

## Build history

V1 is feature-complete per the master plan. The phase-by-phase record is below.

<details>
<summary>Show the phase-by-phase status</summary>


- **Phase 1 — done:** monorepo foundation and architecture contract. `/health`
  works, the dashboard shows placeholder navigation, Celery connects to
  Postgres (its broker/result backend — no Redis anywhere in the stack), and
  the Go agent builds and prints its version.
- **Phase 2 — done:** PostgreSQL persistence layer. Full schema (users/roles,
  servers/agents, applications/releases/instances, deployments,
  domains/routing, health checks, secrets, metrics, audit log,
  notifications) via typed SQLAlchemy models and Alembic migrations, a
  repository/service layer so API routes stay free of raw DB logic, and
  validated state machines for deployment/instance/agent-command status. See
  [`docs/data-model.md`](docs/data-model.md).
- **Phase 3 — done:** authentication, roles, audit. Short-lived JWT access
  cookies + revocable, rotating, DB-backed refresh sessions; double-submit
  CSRF protection; Administrator/Operator/Viewer permission gating on
  routes; login/refresh/logout/me endpoints; an Administrator-bootstrap CLI;
  a dashboard login page, protected layout, and logout action; and audit
  logging for every login attempt, logout, and permission-gated mutation
  (never a password, token, or secret value). See
  [`docs/auth.md`](docs/auth.md).
- **Phase 4 — done:** server registration and the Agent protocol. Server
  create/list/view APIs; single-use, revocable, expiring enrollment tokens;
  an `/agents/enroll` REST call that exchanges a token for a long-lived
  connection credential; the Agent's outbound `/ws/agent` WebSocket
  (hello/heartbeat/command-event); heartbeat-based online/offline detection;
  a command envelope (idempotency key, expiry, correlation id) restricted to
  ten structured command types — no shell/free-form command exists anywhere
  in the protocol; commands queued while an agent is offline and delivered
  on reconnect; a fake Agent simulator (both in-process, for tests, and a
  standalone script for real-network manual testing); and dashboard screens
  for adding a server, enrollment instructions, and connection status. See
  [`docs/agent-protocol.md`](docs/agent-protocol.md).
- **Phase 5 — done:** the real cross-platform Go Agent. Enrollment CLI with
  secure local credential storage; a persistent WebSocket with
  reconnect/exponential-backoff, heartbeat, and a protocol-version
  compatibility check; real CPU/RAM/disk collection; a durable local
  command journal so a redelivered command is never executed twice; a
  restricted dispatcher (only `inspect_host` implemented — the other nine
  structured types are safely rejected as not-yet-implemented, never as
  arbitrary commands); safe per-command timeouts/cancellation; redacted
  structured logging; Windows Service install/start/stop
  (`golang.org/x/sys/windows/svc`) and a Linux systemd unit + install
  scripts. Verified against the real Control Plane on both a real Windows
  11 machine (installed and ran as an actual Windows Service) and a real
  Linux container (systemd-style `SIGTERM` shutdown). See
  [`docs/agent-runtime.md`](docs/agent-runtime.md).
- **Phase 6 — done:** application validation. `POST /applications/{id}/validate`
  runs domain-uniqueness, secret-existence, port-bookkeeping, certificate-pair
  (via the Gateway Manager), and live filesystem/interpreter/Docker/port
  checks on the target Agent — all through the existing structured command
  protocol, never a shell command. See [`docs/app-validation.md`](docs/app-validation.md).
- **Phase 7 — done:** the Windows Django/Waitress deployment adapter.
  `POST /applications/{id}/deploy` snapshots a release, creates a
  release-scoped venv, installs requirements, runs Django check/migrate/
  collectstatic, allocates one free port transactionally, and creates a
  low-privilege Windows Service running Waitress — every step recorded as a
  `DeploymentStep`/`DeploymentLog`. See [`docs/app-deployment.md`](docs/app-deployment.md).
- **Phase 8 — done:** the restricted Gateway Manager and central Nginx
  routing. One upstream per application (`least_conn`, keepalive, standard
  proxy headers) rendered from existing CRT/KEY paths and the application's
  currently-healthy instances; `nginx -t`-validated, atomically activated,
  and automatically restored to the last working config on any validation or
  reload failure. See [`docs/gateway-routing.md`](docs/gateway-routing.md).
- **Phase 9 — done:** manual replica scaling. `POST /applications/{id}/scale`
  reconciles the running instance count to a desired target within
  administrator-set `[min_replicas, max_replicas]` bounds: scale-up
  transactionally allocates ports, starts and health-checks each new
  instance before adding it to the gateway; scale-down drains (removes from
  the gateway), waits, then stops excess instances — never dropping active
  traffic. A race-safe per-application operation lock serializes
  deploy/scale/restart. See [`docs/scaling.md`](docs/scaling.md).
- **Phase 10 — done:** active health checks and bounded self-healing. A
  continuous background loop HTTP-polls every running instance at its
  configured cadence; a run of consecutive failures removes it from Nginx,
  attempts a controlled restart with health verification, and — if that
  fails — creates a replacement instance instead, bounded by a
  configurable attempt limit and cooldown (never an infinite loop) with an
  administrator notification once the limit is reached. See
  [`docs/self-healing.md`](docs/self-healing.md).
- **Phase 11 — done:** blue-green deployment and rollback.
  `POST /applications/{id}/releases` builds a new release on separately
  reserved ports, requires every new instance to pass its health gate
  before atomically switching Nginx, then drains and stops the previous
  release — a failed build, failed health check, or rejected Nginx config
  never touches the currently active release's traffic.
  `POST /applications/{id}/rollback` restores a previous successful release
  through the same health-gated switch, reusing its already-built code.
  Release retention, a fixed expand/migrate/contract advisory on every
  deploy, and a per-deployment timeline/failure reason round it out. See
  [`docs/blue-green-deployment.md`](docs/blue-green-deployment.md).
- **Phase 12 — done:** metrics and logs, without Prometheus, Loki, or
  Grafana. Short-term PostgreSQL retention (default seven days) and
  scheduled cleanup for the Agent's existing CPU/RAM/disk heartbeat
  snapshots, plus a bounded read API and dashboard summary cards/
  sparklines. A new `collect_logs` Agent command reads an instance's
  stdout/stderr with a byte- and line-bounded tail; a log-source registry,
  a bounded recent-log endpoint, and a Server-Sent-Events live tail expose
  it to the dashboard, with every line redacted for secrets/credentials
  before it leaves the Control Plane. Local instance logs rotate at each
  service start rather than growing unbounded forever. See
  [`docs/metrics-and-logs.md`](docs/metrics-and-logs.md).
- **Phase 13 — done:** the Linux Docker adapter. `deploy_release` builds a
  tagged image from a Dockerfile or pulls an immutable image reference;
  `start_instance` runs it as a container on a shared bridge network with
  administrator-set environment/resource limits and the application's
  secrets injected at start time; `stop_instance` stops and removes it. The
  same blue-green deploy/rollback, scaling, self-healing, and Nginx gateway
  routing every Windows application already gets, now adapter-agnostic
  across both. The Agent talks to the local Docker daemon directly over its
  Unix socket — fixed, structured Engine API calls, never a shelled-out
  `docker` command. See
  [`docs/linux-docker-adapter.md`](docs/linux-docker-adapter.md).
- **Linux native adapter — available:** `linux-systemd` deploys a Django app
  from a local folder into a release-specific Python virtual environment and
  runs each instance as an unprivileged systemd service. It supports the same
  scaling, health checks, blue-green releases and rollback flow. Each replica
  keeps its own port and log configuration, and the configured settings module
  is used during deployment and at runtime. After
  upgrading an existing native installation, recreate its instances so their
  units use the per-instance launch files. See
  [`docs/linux-native-adapter.md`](docs/linux-native-adapter.md).
- **Node.js applications and static sites — available:** both native
  adapters also deploy Node.js servers (Express, NestJS, Next.js, Nuxt,
  SvelteKit, ...) on an Uptend-managed Node.js, and static sites (Vite,
  React, Angular, Astro, plain HTML) that the Agent serves itself. Folder
  analysis recognises the framework and fills in the settings. See
  [`docs/uptend-yaml.md`](docs/uptend-yaml.md#nodejs-applications-and-static-sites).
- **Phase 14 — done:** the dashboard, complete. Every implemented workflow
  is reachable without a direct API call: a real Overview, Deployments list
  and Deployment Details timeline, Certificates, Audit Log, and a new
  Administrator-only Users page, plus per-instance restart/stop buttons and
  a confirm-gated `[-]`/`[+]` scaling control on Application Details.
  Buttons a user's role doesn't permit are hidden, not just server-side
  rejected. Component tests (Vitest + React Testing Library) and an
  end-to-end suite (Playwright, run against the real dev stack) exist for
  the first time. See [`docs/dashboard.md`](docs/dashboard.md).
- **Phase 15 — done:** hardening, testing, packaging, release. Real
  encryption at rest for application secrets (Fernet, replacing a
  plaintext gap tracked since Phase 6); Agent credential revocation
  (previously only pre-enrollment tokens could be revoked); Control Plane
  restart recovery — a deployment or instance genuinely stuck mid-
  transition when the process died is reconciled to a clean failed state
  at the next startup (a real orphaned-state bug, found live during this
  phase, is fixed by this). A real concurrency test proves the operation
  lock is genuinely race-safe under simultaneous access; new CSRF/expired-
  token tests close a gap where only auth routes were checked. A real
  `make backup`/`make restore` rehearsal round-tripped the live database;
  a real concurrent load test sustained peak traffic with every instance
  staying healthy, while confirming user traffic never touches Uptend's
  own database (the "two paths, kept separate" design, observed under
  load, not just asserted). Versioned, checksummed Agent release binaries
  for both platforms. Full install/uninstall, firewall, upgrade/rollback,
  troubleshooting, and operations-runbook docs, an API reference, and an
  explicit, re-verifiable confirmation that Prometheus/Grafana/Loki/ACME/
  Kubernetes/Buildpacks/remote-shell are all genuinely absent. See
  [`docs/release.md`](docs/release.md).

V1 is feature-complete per the master plan.

</details>
