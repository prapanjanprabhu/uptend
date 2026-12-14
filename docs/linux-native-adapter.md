# Linux native adapter (`linux-systemd`)

Uptend runs applications on Linux servers two ways:

| Adapter | How the app runs | Needs |
| --- | --- | --- |
| `linux-docker` | A container built from a Dockerfile or a pinned image | Docker on the server |
| `linux-systemd` | A systemd service running the app from a local folder in its own Python virtualenv (waitress) | Python 3 only — **no Docker** |

`linux-systemd` is the Linux counterpart of the Windows adapter
(`windows-waitress-service`) and uses the same deploy pipeline: a clean
snapshot of the source, shared `static`/`media`/`logs` directories, a
virtualenv per release, `pip install -r requirements.txt`, then Django's
`check`, `migrate` and `collectstatic`. Releases are blue-green and
rollback-able exactly like the other adapters.

## uptend.yaml

```yaml
version: 1
name: ERP
adapter: linux-systemd
server_id: <uuid of a Linux server with a connected Agent>
source: { type: folder, location: /srv/erp }
linux_systemd:
  python_version: "3.12"                         # Uptend-managed Python the venv is built from
  # python_executable: /usr/bin/python3          # ...or a Python already on the server
  wsgi_module: erp.wsgi
  settings_module: erp.settings.production
  requirements_file: requirements.txt            # defaults shown
  manage_py: manage.py
health: { path: /health/ }
ports: { start: 9300, end: 9305 }
```

## What the Agent does on the server

- **Deploy**: builds the release under `/var/lib/uptend/apps/<slug>/releases/<version>`.
  With `python_version`, the Agent first installs that Uptend-managed Python
  under `/var/lib/uptend/python/` if this server does not have it yet (see
  [`docs/uptend-yaml.md`](uptend-yaml.md#python-uptend-managed-or-one-already-on-the-server);
  glibc only, not Alpine). With `python_executable` on Debian/Ubuntu, if
  Python was installed without the `venv` module, the Agent (running as root)
  installs `python3-venv` once and retries.
- **Start**: creates a dedicated unprivileged account `uptend-app` (if missing),
  gives it the app directory, and registers one systemd unit per instance
  (`User=uptend-app`, `Restart=on-failure`, started on boot). Secrets are
  passed to the process as environment variables, never written into the unit.
  Each instance has its own `.instance-launch-<service-name>.json` in the
  release directory, so replicas keep their ports and log paths across restarts.
  `linux_systemd.settings_module` sets `DJANGO_SETTINGS_MODULE` for both
  deployment commands and the running app.
- **Stop / remove**: stops and deletes the unit.
- **Logs**: stdout/stderr go to `/var/lib/uptend/apps/<slug>/shared/logs`
  and are read through the dashboard like the Windows adapter's.

## Requirements and limits

- Use `source.type: folder`. The schema accepts `git`, but the Agent does
  not implement Git checkout yet; check out the repository on the server
  and point the folder source at it.
- After upgrading from the shared launch-file implementation, recreate
  existing instances through Uptend so their units use individual launch files.

- The Agent on the server must be a version that reports `linux-systemd`
  among its adapters (this release or newer) — an older Agent still only
  offers `linux-docker`. Update the Agent binary first.
- The Agent binary must be somewhere every user can execute it (e.g.
  `/usr/local/bin`), since the instance service runs it as `uptend-app`.
- The interpreter the virtualenv is built from must be readable by every
  user (system Python under `/usr` is).
- Apps run with no CPU/memory limits and no container isolation; use
  `linux-docker` if you need those.
