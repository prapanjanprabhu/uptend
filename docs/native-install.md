# Native (no-Docker) platform install

`healer-platform-setup` stands up the Healer platform's own stack —
control-plane, worker, dashboard, PostgreSQL — directly on a Windows or Linux
machine, with no Docker involved anywhere. It's the platform's own equivalent
of the Go Agent's Windows-Service Django deploys: real OS services instead of
containers.

This is a separate binary from `healer-agent` on purpose. `healer-agent`
enrolls with and is managed by a control plane; this tool installs the
control plane itself, and has no reason to ship Postgres/Python/Node
installer logic to every server it manages.

## What it does

Given a checked-out copy of this repo, one command:

1. Installs PostgreSQL 16, Python 3.12, and Node 20 if they aren't already
   present (each pinned to the same version the Docker images use).
2. Generates the secrets and connection strings this stack needs
   (`CONTROL_PLANE_SECRET_KEY`, `SECRET_ENCRYPTION_KEY`, the Postgres app
   role's password, `DATABASE_URL`, `CELERY_BROKER_URL`/`CELERY_RESULT_BACKEND`
   — both Postgres-backed, no Redis).
3. Copies `services/control-plane`, `services/worker`, `apps/dashboard` into
   its own managed tree, creates a virtualenv for each Python service and
   installs their requirements, and runs `npm install && npm run build` for
   the dashboard (a production build, not the dev server).
4. Runs `alembic upgrade head` against the freshly-installed Postgres.
5. Registers control-plane, worker, and dashboard as native OS services
   (Windows Services / systemd units) and starts them.
6. Optionally creates the first admin account interactively.

## Double-clicking the binary

Running the binary with no arguments at all — the normal result of
double-clicking it — opens a real GUI window instead of a CLI usage
message: two fields for the first admin account's email/password, a
checkbox to skip creating one, and Install/Status/Uninstall buttons with a
live log. It self-elevates on launch (a UAC prompt on Windows, a `pkexec`
PolicyKit prompt on Linux) since installing Postgres/Python/Node and
registering OS services both need it. The CLI subcommands below still work
exactly as before for scripted/ops use — the GUI only triggers on a bare
double-click.

The Linux GUI is a real native GTK3 window (via `gotk3`), not a browser
tab — which means, unlike the Windows build, it's a dynamically-linked
binary that needs GTK3's runtime libraries already on the target machine.
Virtually every Linux desktop already has them (GNOME/most distros depend
on GTK3); a minimal/headless server likely won't, and the CLI subcommands
remain the way to install there.

## Distribution: one binary, no repo checkout needed

`healer-platform-setup` bundles its own copy of `services/control-plane`,
`services/worker`, and `apps/dashboard` inside the binary (via Go's
`go:embed`) — the person running `install` needs nothing but this one
`.exe`/ELF binary, never a git clone or zip of the source.

To build a release binary (maintainers only), from `agent/`:

```
go run ./cmd/embed-prep --repo-root .. --embed-dir ./cmd/healer-platform-setup/embedded
go install github.com/akavel/rsrc@latest
rsrc -manifest cmd/healer-platform-setup/app.manifest -o cmd/healer-platform-setup/rsrc.syso
go build -o healer-platform-setup.exe ./cmd/healer-platform-setup    # Windows
rm cmd/healer-platform-setup/rsrc.syso    # see why below
```

`rsrc.syso` embeds `app.manifest` — `requireAdministrator` (the Windows
equivalent of `pkexec`: shows the UAC prompt automatically, no runtime
`ShellExecute` relaunch needed) plus a Common Controls v6 dependency, which
`lxn/walk` actually requires to create tooltips at all: without it, every
widget fails immediately with `Failed to create window: TTM_ADDTOOL
failed`, because Windows silently loads the ancient default comctl32.dll
instead. **Deliberately not committed and deleted right after building**:
Go links any `.syso` file present in a package directory into *every*
binary built from it, including `go test`'s own test binary for that
package — and an elevation-requiring test binary can't even launch without
admin rights, which would break `go test ./...` for every other developer.
So it only exists transiently, right before the one `go build` that
produces the binary that actually ships.

The Windows build is pure Go (no cgo) and cross-compiles trivially
(`GOOS=linux go build` produces a valid Linux *binary* — but see below,
that binary won't have a working GUI).

**The Linux binary must be built natively on real Linux, not
cross-compiled.** Its GUI uses `gotk3`, a cgo binding to GTK3, and cgo
can't cross-compile without a full matching sysroot — plain
`GOOS=linux go build` from Windows silently produces a binary whose GUI
was never actually compiled against a real GTK. This repo's own release
binary was built inside a dedicated WSL2 Ubuntu distro (not Docker — a
genuine Linux userspace, imported once via `wsl --import` from Canonical's
official rootfs, kept around purely as a build environment), with
`build-essential`, `libgtk-3-dev`, and Go's official Linux tarball
installed inside it:

```
# one-time setup inside that Linux environment
apt-get install -y build-essential pkg-config libgtk-3-dev libglib2.0-dev \
  libcairo2-dev libgdk-pixbuf2.0-dev libpango1.0-dev libatk1.0-dev policykit-1
# install Go from go.dev/dl (matching the go.mod version), then:
go build -o healer-platform-setup ./cmd/healer-platform-setup
```

`embed-prep` copies the three source trees into
`cmd/healer-platform-setup/embedded/` (gitignored — regenerated per build,
never committed as a second copy of the source), applying the same
exclusions `install` itself uses when copying source at runtime (no
`.venv`/`node_modules`/`.git`/`.env` ever gets bundled in). Skipping this
step still produces a working binary for local development — `go build`
alone compiles fine against just a checked-in placeholder file — but that
binary has no embedded source and `install` will require an explicit
`--source-dir` pointing at a checkout instead.

## Usage

```
healer-platform-setup install
healer-platform-setup install --skip-bootstrap-admin
healer-platform-setup status
healer-platform-setup uninstall
```

`--source-dir /path/to/healer/checkout` is also accepted, but it's a
developer-only override for testing local source changes without
rebuilding the installer — a real install never needs it.

`install` is idempotent: re-running it skips anything already provisioned
(Postgres/Python/Node already present, a service already running an
unchanged launch spec), and only regenerates a secret if it's genuinely
missing — it never invalidates a live deployment's signing key or DB
password on a second run.

Every step's outcome — succeeded, failed, or skipped after an earlier
failure — is reported individually, the same `{name, status, message}` shape
`deploy_release`/`start_instance` already use, printed as JSON at the end of
the run.

## What it manages, and where

| | Windows | Linux |
|---|---|---|
| Managed state | `C:\ProgramData\Healer\platform\` | `/var/lib/healer/platform/` |
| Generated config | `...\platform\platform.env` | `.../platform/platform.env` |
| What's provisioned | `...\platform\state.json` | `.../platform/state.json` |
| Services | Windows Services (`Healer-control-plane`, `Healer-worker`, `Healer-dashboard`) | systemd units of the same names |

`state.json` records only what this tool itself installed. If it finds
something already listening on Postgres's port that it didn't provision,
`install` fails that step loudly rather than guessing at credentials or
risking a second colliding instance — same for `uninstall`, which only ever
stops/removes the three services it manages, never a pre-existing
Postgres/Python/Node it didn't install.

## Not covered

This tool does not open firewall ports, does not set up TLS, and does not
touch the Gateway Manager (still Docker-only, restricted/internal-only per
`docs/security-boundaries.md`). It also doesn't migrate an *existing*
Docker-based install's data — it always starts from a fresh Postgres.
