# Native (no-Docker) platform install

`uptend-platform-setup` stands up the Uptend platform's own stack —
control-plane, worker, dashboard, PostgreSQL — directly on a Windows or Linux
machine, with no Docker involved anywhere. It's the platform's own equivalent
of the Go Agent's Windows-Service Django deploys: real OS services instead of
containers.

This is a separate binary from `uptend-agent` on purpose. `uptend-agent`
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
message: two fields for the first admin account's username/password, a
checkbox to skip creating one, and Install/Status/Uninstall/Open Dashboard
buttons with a live log. On Windows, setup requests elevation when it needs
to install or update system services; opening an existing installation does
not require elevation. Linux setup uses a `pkexec` PolicyKit prompt. The CLI
subcommands below still work exactly as before for scripted/ops use — the
GUI only triggers on a bare double-click. The window also checks the
services' actual status as soon as it opens and says plainly whether
there's anything to install at all. After the first successful install,
double-clicking the same `.exe` opens the dashboard login page directly,
without a UAC prompt. The setup window still asks for administrator access
when installing or updating the bundled version.

**Opening the dashboard is a real embedded browser, not a separate
browser process** — on both OSes, "Open Dashboard" (and a successful
Install) shows the actual Uptend dashboard using a real embedded browser
engine that's part of this same process, not `xdg-open`/an external
`msedge.exe`/`chrome.exe`. The two platforms do this differently, and it's
worth knowing why:

- **Linux**: a genuine child widget (WebKitGTK, `libwebkit2gtk`) swapped
  into the *same* window in place of the setup form — click "← Back to
  Setup" to return to it. This works because GTK's widget model treats a
  web view as just another widget you pack into a container, no different
  from a button.
- **Windows**: a *second* native window (WebView2, Chromium-based) rather
  than a panel inside the same one. `lxn/walk` already owns the Win32
  message loop for the setup window; embedding WebView2 as a literal child
  control of that same window means two different threading models fighting
  over ownership of that window's message queue — a real, hard-to-debug
  Win32/COM hazard, not a cosmetic one. A second top-level window owned by
  this same process sidesteps that risk entirely while still avoiding a
  separate browser process. If the WebView2 Runtime isn't present on a
  given machine (rare on current Windows, not guaranteed everywhere), it
  falls back to opening the system default browser instead of crashing.

**Runtime dependencies this adds**, beyond the plain GUI:
- Linux: `libwebkit2gtk-4.1-0` (in addition to GTK3 itself) must already be
  on the target machine — virtually every GNOME-based desktop already has
  it; a minimal/headless server likely won't, and the CLI subcommands
  remain the way to install there.
- Windows: the WebView2 Runtime, which ships built into Windows 11 and is
  distributed via Windows Update on Windows 10 — present on essentially any
  up-to-date machine, with the browser fallback above as a safety net.

Building the Linux binary now additionally needs
`libwebkit2gtk-4.1-dev` alongside the GTK3 dev packages already listed
below.

## Distribution: one binary, no repo checkout needed

`uptend-platform-setup` bundles its own copy of `services/control-plane`,
`services/worker`, and `apps/dashboard` inside the binary (via Go's
`go:embed`) — the person running `install` needs nothing but this one
`.exe`/ELF binary, never a git clone or zip of the source.

To build a release binary (maintainers only), from `agent/`:

```
go run ./cmd/embed-prep --repo-root .. --embed-dir ./cmd/uptend-platform-setup/embedded
go install github.com/akavel/rsrc@latest
rsrc -manifest cmd/uptend-platform-setup/app.manifest -ico cmd/uptend-platform-setup/app.ico -o cmd/uptend-platform-setup/rsrc.syso
go build -ldflags="-H=windowsgui" -o uptend-platform-setup.exe ./cmd/uptend-platform-setup    # Windows
rm cmd/uptend-platform-setup/rsrc.syso    # see why below
```

`-ico app.ico` embeds the Uptend icon (reused from `apps/dashboard/public/favicon.ico`) as the
`.exe`'s file/taskbar/title-bar icon. **The order of `-manifest` then `-ico`
matters**: `rsrc` hands out resource IDs sequentially as it embeds things,
so the manifest becomes resource 1 and the icon group becomes resource 2 —
`webview_windows.go`'s `appIconResourceID` and `gui_windows.go`'s
`walk.NewIconFromResourceId` call are both hardcoded to `2` to match. Embed
them in a different order (or add a third resource before the icon) and
that constant needs to change too.

`-H=windowsgui` marks the binary as a GUI-subsystem app, so double-clicking
it never flashes an empty console window alongside the real one (a plain
`go build` produces a console-subsystem exe, and Explorer always opens a
console for one of those since it doesn't have one yet). The one trade-off:
running a CLI subcommand (`status`, `uninstall`, `install --source-dir
...`) from an existing terminal still prints its output there, but the
shell's prompt returns immediately instead of waiting for the command to
finish — fine interactively, but don't rely on exit-code-after-return
timing in a script against this particular build.

`rsrc.syso` embeds `app.manifest` — `asInvoker` lets an installed app open
without UAC, while setup requests elevation through `ShellExecute` when
needed. The manifest also adds a Common Controls v6 dependency, which
`lxn/walk` actually requires to create tooltips at all: without it, every
widget fails immediately with `Failed to create window: TTM_ADDTOOL
failed`, because Windows silently loads the ancient default comctl32.dll
instead. **Deliberately not committed and deleted right after building**:
Go links any `.syso` file present in a package directory into *every*
binary built from it, including `go test`'s own test binary for that
package — including `go test`'s own test binary. Keep release resources out
of ordinary test builds to avoid coupling tests to the installed app's GUI
manifest.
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
go build -o uptend-platform-setup ./cmd/uptend-platform-setup
```

`embed-prep` copies the three source trees into
`cmd/uptend-platform-setup/embedded/` (gitignored — regenerated per build,
never committed as a second copy of the source), applying the same
exclusions `install` itself uses when copying source at runtime (no
`.venv`/`node_modules`/`.git`/`.env` ever gets bundled in). Skipping this
step still produces a working binary for local development — `go build`
alone compiles fine against just a checked-in placeholder file — but that
binary has no embedded source and `install` will require an explicit
`--source-dir` pointing at a checkout instead.

## Usage

```
uptend-platform-setup install
uptend-platform-setup install --skip-bootstrap-admin
uptend-platform-setup status
uptend-platform-setup uninstall
```

`--source-dir /path/to/uptend/checkout` is also accepted, but it's a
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
| Managed state | `C:\ProgramData\Uptend\platform\` | `/var/lib/uptend/platform/` |
| Generated config | `...\platform\platform.env` | `.../platform/platform.env` |
| What's provisioned | `...\platform\state.json` | `.../platform/state.json` |
| Services | Windows Services (`Uptend-control-plane`, `Uptend-worker`, `Uptend-dashboard`, plus `Uptend-nginx` and `Uptend-gateway` — see [gateway routing](gateway-routing.md#native-windows-install-no-docker)) | systemd units of the first three names |

`state.json` records only what this tool itself installed. If it finds
something already listening on Postgres's port that it didn't provision,
`install` fails that step loudly rather than guessing at credentials or
risking a second colliding instance — same for `uninstall`, which only ever
stops/removes the three services it manages, never a pre-existing
Postgres/Python/Node it didn't install.

**Two Postgres services on the same machine.** On a re-run, `ensure_postgres`
doesn't just check that *something* answers on port 5432 — it authenticates
as the actual `uptend` app role, because a bare TCP check can't tell this
tool's own PostgreSQL 16 service apart from a second, unrelated Postgres
instance someone already had installed (a real scenario this project hit:
Windows happily runs two same-named-purpose services both set to Automatic,
and whichever wins the boot race gets port 5432 — the other, including this
tool's own, is left stopped). If the stored credentials are rejected, this
tool first tries restarting its own Postgres service by its known name
(`postgresql-x64-16` on Windows; `postgresql`/`postgresql-16` on Linux) —
always safe, since starting an already-provisioned service risks no data —
and only fails loudly, naming the conflict explicitly, if that doesn't
resolve it. This can't fully self-heal a *persistent* conflict (e.g. both
services set to auto-start and racing on every reboot) — that needs a human
decision about which Postgres should own the port going forward.

## Not covered

This tool does not open firewall ports, does not set up TLS, and does not
touch the Gateway Manager (still Docker-only, restricted/internal-only per
`docs/security-boundaries.md`). It also doesn't migrate an *existing*
Docker-based install's data — it always starts from a fresh Postgres.

## Linux (one file: window on a desktop, terminal on a server)

`uptend-platform-setup-linux` is one static binary. `chmod +x` it, then:

- **Ubuntu/Linux desktop:** double-click (or run) it. On the first launch, create the admin username/password and install the platform. Later launches open the dashboard login page in a regular window without a root password prompt. A newer bundled version still requests elevation to update the installation. If GTK3/WebKitGTK 4.1 are missing, the launcher installs them first (a polkit password prompt). `UPTEND_NO_GUI=1` forces the terminal installer instead.
- **Ubuntu Server / SSH (no display):** it runs a guided terminal installer: server address, admin username and password, install (existing components are updated in place), opens ports 3000/18081 in `ufw` if active, and prints `http://<server-ip>:3000` to open from another PC. `--public-host <ip-or-dns>` does the same non-interactively via `install`.

Release build order (the window build is embedded in the static binary): build with `-tags gui` into `agent/cmd/uptend-platform-setup/gui-payload/uptend-setup-gui`, then build with `CGO_ENABLED=0 -tags withgui`.

### Two PostgreSQL services on one machine

If another PostgreSQL (for example a different major version) also starts on port 5432, the installer does not ask you to disable it. When it finds its own PostgreSQL can't get 5432, it moves its own service to the next free port (5433, ...), records that in `state.json` and `platform.env`, and carries on. On Windows, if 5432 is taken by an unrelated PostgreSQL on a first install, it installs its own on another port and leaves the existing one untouched.
