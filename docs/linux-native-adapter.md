# Linux native adapter (`linux-systemd`)

Healer runs applications on Linux servers two ways:

| Adapter | How the app runs | Needs |
| --- | --- | --- |
| `linux-docker` | A container built from a Dockerfile or a pinned image | Docker on the server |
| `linux-systemd` | A systemd service running the app from a folder/Git checkout in its own Python virtualenv (waitress) | Python 3 only — **no Docker** |

`linux-systemd` is the Linux counterpart of the Windows adapter
(`windows-waitress-service`) and uses the same deploy pipeline: a clean
snapshot of the source, shared `static`/`media`/`logs` directories, a
virtualenv per release, `pip install -r requirements.txt`, then Django's
`check`, `migrate` and `collectstatic`. Releases are blue-green and
rollback-able exactly like the other adapters.

## healer.yaml

```yaml
version: 1
name: ERP
adapter: linux-systemd
server_id: <uuid of a Linux server with a connected Agent>
source: { type: folder, location: /srv/erp }   # or: git
linux_systemd:
  python_executable: /usr/bin/python3            # interpreter the venv is built from
  wsgi_module: erp.wsgi
  settings_module: erp.settings.production
  requirements_file: requirements.txt            # defaults shown
  manage_py: manage.py
health: { path: /health/ }
ports: { start: 9300, end: 9305 }
```

## What the Agent does on the server

- **Deploy**: builds the release under `/var/lib/healer/apps/<slug>/releases/<version>`.
  On Debian/Ubuntu, if Python was installed without the `venv` module, the
  Agent (running as root) installs `python3-venv` once and retries.
- **Start**: creates a dedicated unprivileged account `healer-app` (if missing),
  gives it the app directory, and registers one systemd unit per instance
  (`User=healer-app`, `Restart=on-failure`, started on boot). Secrets are
  passed to the process as environment variables, never written into the unit.
- **Stop / remove**: stops and deletes the unit.
- **Logs**: stdout/stderr go to `/var/lib/healer/apps/<slug>/shared/logs`
  and are read through the dashboard like the Windows adapter's.

## Requirements and limits

- The Agent on the server must be a version that reports `linux-systemd`
  among its adapters (this release or newer) — an older Agent still only
  offers `linux-docker`. Update the Agent binary first.
- The Agent binary must be somewhere every user can execute it (e.g.
  `/usr/local/bin`), since the instance service runs it as `healer-app`.
- The interpreter the virtualenv is built from must be readable by every
  user (system Python under `/usr` is).
- Apps run with no CPU/memory limits and no container isolation; use
  `linux-docker` if you need those.
