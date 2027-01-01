# Firewall and network checklist

Uptend's traffic flows are deliberately asymmetric — see
`docs/security-boundaries.md` §2 and the README's "Two paths, kept
separate." This checklist follows directly from that shape; nothing here
is a new rule, just what it implies for firewall configuration.

## Inbound to the Uptend server (where control-plane/dashboard/gateway-manager run)

| Port | From | Purpose |
|---|---|---|
| 443 (or your `GATEWAY_HTTPS_PORT`) | The public internet / your users | The one central Nginx gateway — real application traffic. |
| 80 (or `GATEWAY_HTTP_PORT`) | The public internet | Only if you serve plain HTTP (e.g. to redirect to HTTPS) — optional. |
| 18081 (Control Plane) | Every managed server's outbound Agent connection, and administrators' browsers | The Agent WebSocket (`/ws/agent`) and the dashboard's API calls both land here. Put this behind your own TLS termination in any real deployment (`wss://`, not `ws://`). |
| 3000 (dashboard) | Administrators' browsers | The dashboard UI. Can be co-located behind the same reverse proxy as 8000, or kept separate — V1 doesn't require either. |

**Never expose**: 8100 (Gateway Manager) or 5432 (Postgres) to
anything outside the Docker network these services already run on. The
Gateway Manager's own compose binding defaults to `127.0.0.1` specifically
so an operator can't accidentally widen it without noticing — see
`deploy/docker-compose.yml`.

## Outbound from every managed server (Windows or Linux, wherever the Agent runs)

| Destination | Purpose |
|---|---|
| The Control Plane's WebSocket port (8000 by default) | The Agent's one outbound connection — enrollment, heartbeat, commands, metrics. **No inbound rule is ever needed on a managed server** — this is the whole point of the outbound-only design (`docs/security-boundaries.md` §2). |
| `github.com` and `objects.githubusercontent.com` (HTTPS), once per Python version | Only for applications set to an Uptend-managed Python (`python_version`): the first deploy of that version on the server downloads its build from python-build-standalone's GitHub releases. The Agent checks each file against a SHA-256 pinned in its own code before using it. Not needed when every application uses `python_executable`. |
| Your Git host (HTTPS) — `github.com`, `gitlab.com`, `bitbucket.org`, your own GitLab/Gitea server, … | Only for applications whose source is a Git repository: every deploy (and every Validate / Analyze repository) downloads the chosen branch, tag or commit from it. The Agent connects directly; nothing goes through the Control Plane. |
| `nodejs.org` (HTTPS), once per Node.js version | Only for Node.js applications and static sites that are built (`runtime: node` / `static` with a `node_version`): the first deploy of that version on the server downloads the official build from `nodejs.org/dist`. Checked against a SHA-256 pinned in the Agent, like Python. |
| `builds.dotnet.microsoft.com` (HTTPS), once per .NET version | Only for .NET applications that need an Uptend-managed .NET (`runtime: dotnet`, not a self-contained build or a .NET Framework site): the first deploy of that version on the server downloads the official SDK. Checked against a SHA-512 pinned in the Agent. |
| Whatever registries/package indexes a deployed application's build step needs | `pip install` (Python applications) reaches PyPI (or your internal mirror); `npm` / `pnpm` / `yarn` (Node.js applications and built static sites) reach `registry.npmjs.org` (or the registry in the project's `.npmrc`), and corepack downloads pnpm and yarn themselves from `registry.npmjs.org` (`repo.yarnpkg.com` for yarn 2 and later); `dotnet restore` (.NET applications built from source) reaches `api.nuget.org` (or the feeds in the project's `nuget.config`); `docker build`/`docker pull` (Linux Docker adapter) reaches your container registry. None of this goes through the Control Plane — the Agent does it directly on the managed server. |

## From the Uptend server to managed servers

Nothing, for Uptend itself, with a current Agent: the Agent runs each
application's health checks on its own server (`127.0.0.1:<port>`) and
sends back the result over its outbound connection. Two exceptions:

- An Agent built before the `check_health` command (it doesn't report the
  `check_health` feature, see `docs/agent-protocol.md`) still needs the
  Control Plane to reach `http://<server hostname>:<application port>/<health path>`
  for health checks, as before. Update the Agent to drop that need.
- The central gateway, if you give an application a `domain:`, forwards
  visitors to `<server hostname>:<application port>`, so the gateway's host
  must reach those ports. Applications without a domain (served by their
  own IIS/Nginx on the managed server) don't need this.

## Inside the Docker network (`uptend-net`) — no firewall configuration needed, just awareness

Control Plane <-> Postgres, Worker <-> Postgres,
Control Plane <-> Gateway Manager (authenticated with
`GATEWAY_MANAGER_SHARED_SECRET`) all happen over the compose-internal
network and are never reachable from outside the Docker host at all unless
you've explicitly published those ports (the default compose file doesn't).

## A note on the Gateway Manager's own listeners

The Gateway Manager owns the actual public-facing Nginx (its container
publishes the *application* traffic ports — 80/443, or your configured
`GATEWAY_HTTP_PORT`/`GATEWAY_HTTPS_PORT` — to the host) while its own
management API (port 8100) stays loopback-bound. Don't confuse the two:
opening 8100 to the internet would let anyone push arbitrary Nginx config
through it; it's guarded by a shared secret specifically because it's
meant to be reachable *only* from the Control Plane's container.

## Quick verification after standing up a new Uptend server

```bash
# From a managed server, confirm it can reach the Control Plane (should
# get an HTTP response, even a 404/405 — that means the port is open):
curl -v http://<control-plane-host>:18081/health

# From outside, confirm the Gateway Manager's management port is NOT reachable:
curl -v http://<uptend-server-host>:8100/health   # should time out / connection refused

# From outside, confirm the actual gateway IS reachable for a configured domain:
curl -vk https://<your-app-domain>/
```
