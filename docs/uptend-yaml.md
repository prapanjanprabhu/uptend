# uptend.yaml (v1)

The application descriptor an administrator fills in (via the dashboard
wizard, or by pasting/uploading a YAML file) to tell Uptend what an
application is, where its code lives, and how to run and health-check it.
Schema: [`app/schemas/uptend_yaml.py`](../services/control-plane/app/schemas/uptend_yaml.py).
Parser: [`app/domain/uptend_yaml.py`](../services/control-plane/app/domain/uptend_yaml.py).

Saving and validating an uptend.yaml (`POST /applications`,
`POST /applications/{id}/validate`) never deploys anything, runs
migrations, starts a process, or touches Nginx — see
[`docs/app-validation.md`](app-validation.md) for exactly what each field's
validation actually checks and how.

## Windows — `windows-waitress-service`

```yaml
version: 1
name: rit-academic-erp
adapter: windows-waitress-service
server_id: 2d11fe1c-47ac-4fd3-813e-6e5ad169092c

source:
  type: folder          # or: git — see "Git repositories" below
  location: C:\apps\erp

windows:
  python_version: "3.12"                # Uptend installs this Python — see below
  # python_executable: C:\Python312\python.exe   # ...or use one already on the server
  requirements_file: requirements.txt   # relative to source.location
  manage_py: manage.py                  # relative to source.location
  wsgi_module: erp.wsgi
  settings_module: erp.settings.production

health:
  path: /health/
  interval_seconds: 10
  timeout_seconds: 5
  healthy_threshold: 2
  unhealthy_threshold: 3

ports:
  start: 9034
  end: 9039

domain:
  hostname: erp.ritrjpm.edu.in
  cert_path: /etc/uptend/certs/ritrjpm.edu.in.crt
  key_path: /etc/uptend/certs/ritrjpm.edu.in.key

secrets:
  - DB_PASSWORD
  - DJANGO_SECRET_KEY
```

## Linux — `linux-docker`

```yaml
version: 1
name: internal-api
adapter: linux-docker
server_id: 469f8670-728e-410e-8a2f-97fa99de06c4

source:
  type: dockerfile      # or: image
  location: ./Dockerfile

linux:
  internal_port: 8000

health:
  path: /healthz

ports:
  start: 9100
  end: 9104

domain:
  hostname: api.internal.example.com
```

## Python: Uptend-managed, or one already on the server

The `windows` and `linux_systemd` sections name the Python each release's
virtualenv is built from. Set exactly one of these two fields:

| Field | What happens |
|---|---|
| `python_version: "3.12"` | **Uptend-managed Python.** The first deploy on a server that needs this version downloads a portable CPython build of it ([python-build-standalone](https://github.com/astral-sh/python-build-standalone), the builds `uv` installs), checks it against a SHA-256 pinned in the Agent, and unpacks it under the Agent's data folder (`C:\ProgramData\Uptend\python\` on Windows, `/var/lib/uptend/python/` on Linux). Later deploys reuse it. The server's own Python, `PATH` and registry are never touched. |
| `python_executable: C:\Python312\python.exe` | A Python already installed on the server, used as it is. |

- **Offered versions:** 3.9, 3.10, 3.11, 3.12, 3.13, 3.14 and 3.15.
  CPython no longer gives 3.9 and 3.10 security fixes; they are offered for
  old projects that cannot move yet. 3.12 is the default: most packages
  publish ready-made wheels for it.
- **Platforms:** Windows x64, Linux x64 and Linux ARM64. The Linux builds
  need glibc, so Alpine (musl) servers must use `python_executable`.
- **Isolation:** every release still gets its own virtualenv, so two
  applications on one server can run different Python versions, and an old
  Python on the server no longer matters.
- **Quote the version** in YAML (`"3.10"`): unquoted, `3.10` is the number
  3.1. Uptend reads it as 3.10 anyway, but quoting keeps the file clear.
- **Choosing a version:** the dashboard's folder analysis suggests one. A
  pin in `.python-version` or `runtime.txt` wins; otherwise the Django
  version in the requirements sets the range (Django 3.2 → 3.10, 4.2 →
  3.12, 5.2 → 3.12, 6.0 → 3.12), and `requires-python` in `pyproject.toml`
  sets a floor.
- **Network:** the first deploy of each version needs outbound HTTPS to
  `github.com` (see [`docs/firewall-and-network.md`](firewall-and-network.md));
  `pip install` needs PyPI either way.
- **Agent version:** an Agent built before this feature cannot install
  Python and refuses a `python_version`; update the Agent on that server, or
  use `python_executable` there.
- **Disk:** each installed version takes about 130 MB unpacked on Windows and
  up to about 250 MB on Linux, and stays until removed by hand. Delete a version's folder only when no deployed
  release uses it; the next deploy that needs it downloads it again.

## Node.js applications and static sites

The `windows` and `linux_systemd` sections also run applications that are
not Django. `runtime` says what the application is:

| `runtime` | What runs |
|---|---|
| `python` (the default) | A Django project, served by waitress (everything above). |
| `node` | A Node.js server: Express, Fastify, NestJS, Next.js, Nuxt, SvelteKit (adapter-node), Remix / React Router, Astro (Node adapter)... |
| `static` | Files the Agent serves itself: a Vite, Create React App, Angular, Gatsby or Astro build, a Next.js static export, or a folder of plain HTML. No web server to install. |
| `dotnet` | A .NET web application: ASP.NET Core built with an Uptend-managed .NET SDK or already published, or, under IIS on Windows, a .NET Framework 4.x site. See [.NET applications](#net-applications). |

```yaml
# A Node.js server
windows:                      # or linux_systemd:
  runtime: node
  node_version: "22"          # an Uptend-managed Node.js: 20, 22, 24 or 26
  # build_script: build       # unset: run "build" if package.json has it; "" for no build
  start_script: start         # npm run start (through the project's package manager)...
  # start_file: dist/main.js  # ...or node runs this file
  # start_args: ["--enable-source-maps"]

# A static site
windows:
  runtime: static
  node_version: "24"          # leave out for plain files with no package.json
  output_dir: dist            # the folder holding index.html after the build
  spa_fallback: true          # unknown paths get index.html (client-side routing)
```

- **Node.js:** like Python, the first deploy that needs a version downloads
  the official build from `nodejs.org`, checks it against a SHA-256 pinned
  in the Agent, and unpacks it under the Agent's data folder
  (`C:\ProgramData\Uptend\node\`, `/var/lib/uptend/node/`). Nothing on
  the server changes, so applications can use different versions. 20 is past
  its end of life and offered only for projects that cannot move yet; 24 is
  the suggested default. Platforms: Windows x64, Linux x64 and Linux ARM64
  (glibc).
- **Build:** dependencies are installed with the project's own package
  manager, chosen from `packageManager` in package.json or the lock file:
  `npm ci` with `package-lock.json`, pnpm or yarn through corepack. Bun is
  not supported. The build script runs with the application's secrets, so
  build-time variables (`NEXT_PUBLIC_*`, `VITE_*`) reach it; anything with
  those prefixes ends up in the JavaScript sent to browsers, so never give
  them real secrets.
- **Running:** a `node` instance runs `node <start_file>` or the start
  script, never through a shell, with `PORT` (the instance's port),
  `HOST=0.0.0.0` and `NODE_ENV=production`. The server must listen on
  `PORT`. A `static` instance is the Agent's own `static-serve` mode:
  `GET`/`HEAD` only, no hidden files, `index.html` for folders, cache
  headers for fingerprinted assets, and the site's own `404.html` if it has
  one. A static release drops `node_modules` after the build.
- **Paths** (`start_file`, `output_dir`) are relative to the project and
  written with forward slashes; backslashes are converted, and a path that
  leaves the project is refused.
- **Not used:** the Python fields (`python_version`, `wsgi_module`, ...)
  are dropped from these applications, `static_dir` too. `media_dir` is
  shared storage kept across releases only when you set it (for uploads).
- **Snapshot:** `node_modules`, framework build caches (`.next`, `.nuxt`,
  `.svelte-kit`, `.angular`, ...) and local `.env` files (`.env`,
  `.env.local`, `.env.*.local`) are never copied into a release;
  `.env.production` is.
- **Folder analysis** recognises the framework and fills all of this in,
  including the Node.js version from `.nvmrc`, `.node-version`, volta or
  `engines.node`.
- **Network:** the first deploy of each Node.js version needs `nodejs.org`;
  installing dependencies needs `registry.npmjs.org` (and
  `repo.yarnpkg.com` for yarn 2+ through corepack). See
  [`docs/firewall-and-network.md`](firewall-and-network.md).
- **Agent version:** Agents that report the `node_runtime` feature run
  these applications. Saving works with any Agent, but validating,
  deploying, updating or scaling on an older one is refused with a request
  to update it.

## .NET applications

```yaml
windows:                          # or linux_systemd:
  runtime: dotnet
  dotnet_version: "10.0"          # an Uptend-managed .NET: 8.0, 9.0, 10.0 or 11.0; unset: what the project targets
  project_file: src/Shop.Web      # unset: the one project, or the one web project
  # entry_assembly: publish/Shop.dll   # published output instead: run as it is
  # build_configuration: Release
  # hosting: iis                  # Windows only: each instance is an IIS site
  # site_dir: publish             # with hosting: iis, a published site folder (.NET Framework)
```

The Agent downloads the .NET SDK itself (SHA-512 verified), builds with
`dotnet publish`, and runs each instance with `ASPNETCORE_URLS` set to its
port. With `hosting: iis`, each instance is an IIS site and application
pool instead, which also runs .NET Framework 4.x sites (Web Forms, MVC 5,
Web API 2) from their published folder. Everything about building, running,
IIS, settings and logs is in
[`docs/dotnet-applications.md`](dotnet-applications.md).

## Git repositories

A native application (`windows-waitress-service` or `linux-systemd`, any
runtime) can deploy straight from a Git repository instead of a folder on
the server:

```yaml
source:
  type: git
  location: https://github.com/acme/shop.git
  ref: main               # a branch, a tag or a full commit hash; leave out for the default branch
  subdirectory: backend   # optional: the project's folder inside the repository
  # username: x-token-auth  # optional: sent with the access token (Bitbucket needs it)
```

What a deploy does with it:

- **The Agent downloads the repository itself** — the server needs no Git
  installed. It fetches one commit, without history, into
  `<data dir>/apps/<slug>/checkouts/<release>` (the `checkout` step), copies
  the release from it exactly as from a folder (`.git`, `.env` files,
  `node_modules`, virtualenvs and caches are left out), then deletes the
  checkout.
- **A branch** deploys its latest commit at the time of the deploy; **a tag
  or a commit** always deploys the same code.
- **One release, one commit.** The commit a release was built from is
  recorded and shown next to it on the application page. Building that
  release on another server, or again for a rollback, checks out exactly
  that commit, so every server runs the same code even after the branch
  has moved on.
- **Analyze repository** on the application form downloads the repository
  into a scratch folder on the selected server, analyzes it like a folder
  (and offers the right `subdirectory` when the project is one folder
  down), then deletes it. **Validate** does the same and runs the usual file
  checks on the checkout.

**Private repositories** need an access token, entered on the application
form (or `PUT /applications/{id}/source/token`). The token:

- is stored encrypted, is never shown again and is never part of
  `uptend.yaml` or the config the API returns — only `source_token_set`
  says whether one is saved;
- reaches the Agent only inside the commands that need it, and is masked in
  the command log once the Agent has answered;
- is only ever sent to the host it was saved for: changing the address to
  another host (or from `https://` to `http://`), or switching the source to
  a folder, removes it.

Use a read-only token: a GitHub fine-grained personal access token with
**Contents: read** on the repository, a GitLab project, personal or deploy
token with `read_repository`, a Bitbucket repository access token (username
`x-token-auth`), or an Azure DevOps PAT with **Code (Read)**.

Limits:

- **HTTPS only.** SSH addresses (`git@host:org/repo.git`, `ssh://…`) are
  refused; plain `http://` works only for a repository that needs no token.
  No username or token in the address itself, and no `?` or `#`.
- **Submodules are not downloaded**, and **Git LFS** files arrive as small
  pointer files; the `checkout` step's message says so when a repository
  uses either.
- **Import from .env** is for a folder source only: values in a
  repository's `.env` are never read (and validation warns when one is
  committed). Enter them as secrets instead.
- The server needs outbound HTTPS to the Git host — see
  [`docs/firewall-and-network.md`](firewall-and-network.md).
- **Agent version:** Agents that report the `git_source` feature read
  repositories. Saving works with any Agent, but validating, analyzing,
  deploying, updating or scaling from Git on an older one is refused with a
  request to update it.

## Fields

| Field | Meaning |
|---|---|
| `version` | Always `1` for this schema. A breaking change to this format gets a `version: 2` and a new schema class, the same versioning rule as `protocols/`. |
| `adapter` | `windows-waitress-service`, `linux-systemd` or `linux-docker` — the same vocabulary as `AdapterType` and the Agent's own reported capabilities. |
| `server_id` | The registered server this application targets. Must actually run an Agent whose reported capabilities include this adapter. |
| `source` | Where the code (or image) comes from. `folder`/`git` for the native adapters (`windows-waitress-service`, `linux-systemd`); `dockerfile`/`image` for `linux-docker`. A `git` source takes an `https://` address, an optional `ref` (branch, tag or full commit; default branch when left out), `subdirectory` and `username` (see "Git repositories"). Image sources require `repository@sha256:<64 hex digits>`. |
| `windows` / `linux` / `linux_systemd` | Adapter-specific fields — exactly one is present, matching `adapter`. In `windows` and `linux_systemd`, `runtime` is `python` (default), `node`, `static` or `dotnet`. For Python, exactly one of `python_version` and `python_executable` names the Python, and `wsgi_module` and `settings_module` are required; for Node.js, `node_version` and one of `start_script` / `start_file`; for a static site, `output_dir`; for .NET, everything is optional (`dotnet_version`, `project_file` or `entry_assembly`, `build_configuration`, and on Windows `hosting` and `site_dir`) (see above). |
| `health` | HTTP health check path + timing thresholds. The path should not query the database or other shared services — see [Choosing a health path](self-healing.md#choosing-a-health-path). |
| `ports` | The port range Uptend may allocate instances into on `server_id` (allocation itself is Phase 9). |
| `domain` | The public hostname, and optionally existing CRT/KEY file paths (validated through the Gateway Manager — never generated or uploaded). |
| `secrets` | Names of secret keys this application needs. Validated for existence only — values are never returned by any API. |
