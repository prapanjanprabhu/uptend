# Application deployment (Windows / Django+Waitress)

Phase 7 turns a saved, validated application into one running instance, and
never runs more than one instance per deploy — see `docs/uptend-yaml.md` and
`docs/app-validation.md` for what came before. It does not itself touch
Nginx; a successful deploy separately triggers a `gateway_sync` step (Phase
8) if the application has a domain configured — see
[`docs/gateway-routing.md`](gateway-routing.md).

## Trigger

`POST /applications/{id}/deploy` (permission `deploy`) returns `202` immediately
with `{deployment_id, release_id, instance_id, port, service_name}`. The
actual work happens in the background; poll `GET /deployments/{id}` for
progress. Steps and logs are written as each Agent command finishes (the
build, then the start), not just at the end of the deployment.

Pre-flight checks (`app/services/deployment_service.py:start_deployment`) run
synchronously and fail the trigger request itself with `409` if:
- the adapter isn't `windows-waitress-service` (the only one implemented),
- the target server has no currently-connected Agent,
- the application is a Node.js application or static site and that Agent
  does not report the `node_runtime` feature (it is too old: re-run the
  install command on the server),
- the application has no source configured,
- every port in the configured range is already taken by another instance
  on that server (checked transactionally — see below).

## Port allocation

One port is allocated by trying each port in `ports.start..ports.end` in
order, inserting the `Instance` row inside its own SAVEPOINT. A collision
(`uq_instances_server_id_port`) rolls back just that attempt and moves to
the next port — this is what "transactional" means here: correctness comes
from the database constraint, not from application-level locking, so it's
safe even if two deploys race for the same server.

## The pipeline

Two structured Agent commands, sent in sequence, each producing a
`{"ok": bool, "steps": [{"name", "status", "message", "duration_ms"}, ...]}` result that is
persisted verbatim into `DeploymentStep`/`DeploymentLog` rows. `duration_ms`
is how long the step ran; the Control Plane lays the steps out backwards from
the moment the result arrived, so the timeline shows real step times without
comparing the server's clock with its own (an Agent that does not send it
gives steps that take no time):

1. **`deploy_release`** — for a Git source, first downloads the chosen
   branch, tag or commit (`checkout` step; see
   [`docs/uptend-yaml.md`](uptend-yaml.md#git-repositories)) — then
   snapshots the source into a versioned release
   directory, excluding virtualenvs/caches/`.git`/secrets and the
   static/media/log directories (those get symlinked to per-application
   *shared* storage instead, so they survive across releases). Then: make
   sure the Python is there (`python` step — installs an Uptend-managed
   `python_version` on first use, or checks that `python_executable` runs),
   create a venv from it, `pip install -r requirements.txt`, `manage.py check`, `manage.py
   migrate` (under a simple exclusive file lock per application — a second
   concurrent deploy waits, then fails clearly rather than racing), and
   `manage.py collectstatic`. Stops at the first failing step; every step
   still gets recorded, later ones marked `skipped`.
2. **`start_instance`** — only sent if (1) fully succeeded. Grants the
   low-privilege `NT AUTHORITY\LocalService` account access to the app's
   data directory, then installs and starts a Windows Service named
   deterministically as `Uptend-<app-slug>-<port>` (e.g.
   `Uptend-rit-academic-erp-9034`) running Waitress against the release's
   own venv, with stdout/stderr captured into managed log files under the
   shared `logs` directory.

### Node.js applications and static sites

For `runtime: node` and `runtime: static` (see
[`docs/uptend-yaml.md`](uptend-yaml.md#nodejs-applications-and-static-sites)),
`deploy_release` runs these steps instead:

1. `snapshot` — as above, but leaving out `node_modules`, framework build
   caches and local `.env` files; `static_dir` is not treated as shared.
2. `shared_dirs` — the shared log folder, and `media_dir` only when set.
3. `node` — installs the Uptend-managed `node_version` on first use.
4. `install` — `npm ci` (or `npm install` without a lock file), or pnpm /
   yarn through corepack, as package.json's `packageManager` or the lock
   file says.
5. `build` — the build script, with the application's secrets in its
   environment.
6. `verify` — the start file or script exists (`node`), or the output
   folder holds an `index.html` (`static`, which then drops
   `node_modules` from the release).

A static site of plain files (no package.json) skips `node`, `install` and
`build`. `start_instance` then runs `node` on the start file or
`npm run <start_script>` (the instance's service runs node itself, never a
shell), or the Agent's own `static-serve` mode for a static site, on the
instance's port. Stopping the instance stops every process it started
(a Windows job object; a process group, inside the systemd unit, on Linux).

### .NET applications

For `runtime: dotnet`, `deploy_release` runs `snapshot`, `dotnet` (installs
the Uptend-managed .NET SDK on first use), `restore`, `publish`
(`dotnet publish` into the release's `.publish` folder), `shared_dirs` and
`verify`; published output skips `restore` and `publish`. `start_instance`
runs `dotnet <App>.dll` as the instance's service with `ASPNETCORE_URLS`
set to its port. With `hosting: iis` on Windows, a `web_config` step points
web.config at the managed .NET, and each instance is an IIS site and
application pool (`permissions`, `iis_site`, `iis_start`); a .NET Framework
site is deployed from its published folder with nothing built. Stopping an
instance removes its service and, on a server with IIS, its site and pool.
See [`docs/dotnet-applications.md`](dotnet-applications.md).

Neither command ever carries a shell command string — every field is
structured (paths, a version string, a wsgi module name); the Agent builds
its own `exec.Command` argument arrays locally. See
`agent/internal/dispatcher/deploy_release.go` and `start_instance.go`.

## State

`Release.status`: `PENDING` → `BUILDING` → `READY`/`FAILED`.
`Instance.status`: `PENDING` → `STARTING` (deploy_release succeeded) →
`RUNNING`/`FAILED` (start_instance's outcome).
`Deployment.status`: `PENDING` → `IN_PROGRESS` → `SUCCEEDED`/`FAILED`.

## Known simplifications (V1)

- A Git source is downloaded over HTTPS only (no SSH), without submodules
  or Git LFS content.
- The Windows Service Uptend installs to host Waitress is a hard `Kill()`
  on stop, not a graceful drain.
- No zero-downtime rollout, no rollback, no health-check-gated promotion —
  `Deployment.zero_downtime`/`instance_count` exist in the schema for a
  later phase but this one always deploys exactly one instance.
