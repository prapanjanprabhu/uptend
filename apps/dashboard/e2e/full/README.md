# Full-stack browser + service suite

Runs against a **real** Control Plane, dashboard, PostgreSQL, Gateway Manager and nginx.
Nothing is mocked except the machines' Agent (a stand-in that speaks the real WebSocket
protocol and really listens on instance ports — `e2e/support/e2e_agent.py`) and the LLM
(`e2e/support/mock_llm.py`).

## The stack (throwaway, never the real platform)

| piece                | address                | notes                                             |
| -------------------- | ---------------------- | ------------------------------------------------- |
| Control Plane        | `http://localhost:8021` | PostgreSQL `healer_e2e` on port 5440              |
| Dashboard            | `http://localhost:3021` | built with `NEXT_PUBLIC_CONTROL_PLANE_URL=:8021`  |
| Gateway Manager      | `http://127.0.0.1:8121` | secret `e2e-gw-secret`                            |
| nginx (private)      | `http://127.0.0.1:8181`, `https://127.0.0.1:8444` | domains only routed when they have a cert |
| Mock LLM             | `http://127.0.0.1:8031/v1` | OpenAI-compatible                              |
| Administrator        | `admin` / `E2e-Password-123` |                                              |

Never touch ports 80/443/3000/8000/8100 (the real platform on this machine).

## Running

```
cd apps/dashboard
E2E_NS=mine E2E_PORT_BASE=9300 E2E_GATEWAY_CONF=<path to nginx-managed dir> \
  npx playwright test -c playwright.full.config.ts <file-filter> --reporter=line
```

* `E2E_NS` — namespace for the state file, agent process and control folder, so several
  runs can use the stack at the same time. Always set your own.
* `E2E_PORT_BASE` — first instance port of your block (use `ports(offset, count)` from
  `helpers.ts`; never hard-code ports). Two stand-in agents cannot share a port.
* The global setup registers a fresh server, enrols a stand-in agent, and writes
  `.state-<ns>.json` (`state()` in helpers) with the server id/host and a real project
  folder (`projectDir`, with `manage.py`, `settings`, `wsgi`, `.env`).

## Helpers (`helpers.ts`)

`Api` (signed-in API client with CSRF), `uiLogin(page, user?, pass?)`, `appConfig`,
`createAndDeploy`, `makeIncident`, `instanceControl("close"|"open"|"poison"|"heal", port)`
(kills / revives an instance like a crashing process), `waitFor`, `terminal`, `totp`,
`psql` (throwaway DB only), `RUN` / `hostFor` (unique domain names per run).

## Rules

* Unique names per run (suffix `RUN`) — the database is shared and never reset mid-run.
* Never lock out, change the password of, or enable two-step sign-in for `admin`; create a
  dedicated user for those tests.
* Approval policies are global unless scoped with `application_id` — scope them to your app
  and delete them afterwards.
* Do not "Delete all" / "Delete by date" audit entries.
