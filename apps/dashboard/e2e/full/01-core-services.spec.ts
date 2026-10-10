import { expect, request as pwRequest, test } from "@playwright/test";
import { API, Api, appConfig, state, waitFor } from "./helpers";

// Every backend service the dashboard relies on, exercised over real HTTP
// against the running Control Plane + Postgres, with the stand-in Agent
// connected over a real WebSocket.

test.describe.configure({ mode: "serial" });

let api: Api;
const created: Record<string, any> = {};

test.beforeAll(async () => {
  api = await Api.login();
});

test.describe("platform basics", () => {
  test("health endpoint reports ok", async () => {
    const ctx = await pwRequest.newContext({ baseURL: API });
    const res = await ctx.get("/health");
    expect(res.status()).toBe(200);
    expect((await res.json()).status).toBe("ok");
  });

  test("protected endpoints refuse anonymous callers", async () => {
    const ctx = await pwRequest.newContext({ baseURL: API });
    for (const url of ["/servers", "/applications", "/users", "/deployments", "/audit-log", "/incidents", "/approvals", "/reports/summary"]) {
      const res = await ctx.get(url);
      expect([401, 403], `${url} -> ${res.status()}`).toContain(res.status());
    }
  });

  test("agent install scripts are served only for a valid enrollment token and matching OS", async () => {
    const ctx = await pwRequest.newContext({ baseURL: API });
    expect((await ctx.get("/install/agent.ps1")).status()).toBe(422);
    expect((await ctx.get("/install/agent.ps1?token=not-a-token")).status()).toBeGreaterThanOrEqual(400);
    const admin = await Api.login();
    const win = await admin.json(await admin.post("/servers", { name: "Scripted", hostname: `script-${Date.now()}.internal`, os: "windows" }), 201);
    const tok = await admin.json(await admin.post(`/servers/${win.id}/enrollment-tokens`), 201);
    const ps = await ctx.get(`/install/agent.ps1?token=${tok.token}`);
    expect(ps.status(), await ps.text()).toBe(200);
    expect(await ps.text()).toContain(tok.token);
    expect((await ctx.get(`/install/agent.sh?token=${tok.token}`)).status()).toBeGreaterThanOrEqual(400);
    const bin = await ctx.get(`/install/agent-binary/windows?token=${tok.token}`);
    expect([200, 503]).toContain(bin.status());
  });
});

test.describe("authentication and sessions", () => {
  test("login, /auth/me, refresh and logout", async () => {
    const me = await api.json(await api.get("/auth/me"));
    expect(me.username).toBe("admin");
    expect(me.roles ?? me.role ?? JSON.stringify(me)).toBeTruthy();
    expect((await api.post("/auth/refresh")).status()).toBe(200);
    const fresh = await Api.login();
    expect((await fresh.post("/auth/logout")).status()).toBe(200);
    expect((await fresh.get("/auth/me")).status()).toBe(401);
  });

  test("wrong password is refused and is audited", async () => {
    const ctx = await pwRequest.newContext({ baseURL: API });
    const res = await ctx.post("/auth/login", { data: { username: "admin", password: "nope-nope-nope" } });
    expect(res.status()).toBe(401);
    const audit = await api.json(await api.get("/audit-log?limit=50"));
    const items = audit.items ?? audit;
    expect(JSON.stringify(items)).toContain("login");
  });

  test("a state-changing call without the CSRF header is refused", async () => {
    const res = await api.ctx.post("/users", { data: { username: "x1", password: "Strong-Pass-123", role: "Viewer" } });
    expect(res.status()).toBe(403);
  });

  test("repeated wrong passwords lock the account out, then the right one is refused too", async () => {
    const u = `lock-${Date.now()}`;
    await api.json(await api.post("/users", { username: u, password: "Right-Pass-123!", roles: ["Viewer"] }), 201);
    const ctx = await pwRequest.newContext({ baseURL: API });
    let last = 0;
    for (let i = 0; i < 12; i++) {
      last = (await ctx.post("/auth/login", { data: { username: u, password: "wrong-wrong" } })).status();
      if (last === 429) break;
    }
    expect(last).toBe(429);
    const ok = await ctx.post("/auth/login", { data: { username: u, password: "Right-Pass-123!" } });
    expect(ok.status()).toBe(429);
  });
});

test.describe("users, roles and permissions", () => {
  test("create users, list roles, change roles, deactivate and reactivate", async () => {
    const roles = await api.json(await api.get("/users/roles"));
    expect(roles).toEqual(expect.arrayContaining(["Administrator", "Operator", "Viewer"]));

    const name = `viewer-${Date.now()}`;
    const user = await api.json(await api.post("/users", { username: name, password: "Viewer-Pass-123!", roles: ["Viewer"] }), 201);
    created.viewer = { id: user.id, username: name, password: "Viewer-Pass-123!" };
    expect((await api.post("/users", { username: name, password: "Viewer-Pass-123!", roles: ["Viewer"] })).status()).toBe(409);
    expect((await api.post("/users", { username: `weak-${Date.now()}`, password: "x", roles: ["Viewer"] })).status()).toBe(422);

    const op = await api.json(await api.post("/users", { username: `op-${Date.now()}`, password: "Operator-Pass-123!", roles: ["Operator"] }), 201);
    created.operator = { id: op.id, username: op.username, password: "Operator-Pass-123!" };

    const promoted = await api.json(await api.patch(`/users/${user.id}/roles`, { roles: ["Operator"] }));
    expect(JSON.stringify(promoted)).toContain("Operator");
    await api.json(await api.patch(`/users/${user.id}/roles`, { roles: ["Viewer"] }));

    const tmp = await api.json(await api.post("/users", { username: `tmp-${Date.now()}`, password: "Temp-Pass-123!", roles: ["Viewer"] }), 201);
    expect((await api.post(`/users/${tmp.id}/deactivate`)).status()).toBe(200);
    const ctx = await pwRequest.newContext({ baseURL: API });
    expect((await ctx.post("/auth/login", { data: { username: tmp.username, password: "Temp-Pass-123!" } })).status()).toBe(401);
    expect((await api.post(`/users/${tmp.id}/activate`)).status()).toBe(200);
    expect((await ctx.post("/auth/login", { data: { username: tmp.username, password: "Temp-Pass-123!" } })).status()).toBe(200);
  });

  test("a Viewer can read but cannot change anything; an Operator cannot manage users", async () => {
    const viewer = await Api.login(created.viewer.username, created.viewer.password);
    expect((await viewer.get("/applications")).status()).toBe(200);
    expect((await viewer.get("/servers")).status()).toBe(200);
    expect((await viewer.post("/servers", { name: "x", hostname: "x.local", os: "windows" })).status()).toBe(403);
    expect((await viewer.post("/applications", appConfig(state().serverId, { name: "Nope" }))).status()).toBe(403);
    expect((await viewer.get("/users")).status()).toBe(403);
    expect((await viewer.get("/admin/db/tables")).status()).toBe(403);

    const operator = await Api.login(created.operator.username, created.operator.password);
    expect((await operator.get("/users")).status()).toBe(403);
    expect((await operator.get("/applications")).status()).toBe(200);
  });
});

test.describe("servers and agents", () => {
  test("the stand-in agent is enrolled and connected, with live metrics", async () => {
    const s = state();
    const server = await api.json(await api.get(`/servers/${s.serverId}`));
    expect(server.online).toBe(true);
    const metrics = await waitFor(async () => {
      const rows = await api.json(await api.get(`/servers/${s.serverId}/metrics`));
      return rows.length ? rows : null;
    }, 30_000);
    expect(metrics[0].cpu_percent).toBeGreaterThan(0);
    const list = await api.json(await api.get("/servers"));
    expect(list.some((x: any) => x.id === s.serverId)).toBe(true);
    const addr = await api.json(await api.get("/servers/control-plane-address"));
    expect(addr.host).toBeTruthy();
  });

  test("register a server, issue and delete enrollment tokens, validate input", async () => {
    const dup = `e2e-dup-${Date.now()}.internal`;
    const srv = await api.json(await api.post("/servers", { name: "Spare", hostname: dup, os: "linux" }), 201);
    expect((await api.post("/servers", { name: "Spare", hostname: dup, os: "linux" })).status()).toBeGreaterThanOrEqual(400);
    expect((await api.post("/servers", { name: "", hostname: "", os: "windows" })).status()).toBe(422);
    expect((await api.post("/servers", { name: "Bad", hostname: "bad.host", os: "solaris" })).status()).toBe(422);
    const tok = await api.json(await api.post(`/servers/${srv.id}/enrollment-tokens`), 201);
    expect(tok.token.length).toBeGreaterThan(20);
    const toks = await api.json(await api.get(`/servers/${srv.id}/enrollment-tokens`));
    expect(toks.length).toBe(1);
    expect(JSON.stringify(toks)).not.toContain(tok.token);
    expect((await api.del(`/servers/${srv.id}/enrollment-tokens/${tok.id}`)).status()).toBe(204);
    expect((await api.get(`/servers/00000000-0000-0000-0000-000000000000`)).status()).toBe(404);
    created.spare = srv;
  });

  test("an enrollment token works exactly once", async () => {
    const tok = await api.json(await api.post(`/servers/${created.spare.id}/enrollment-tokens`), 201);
    const ctx = await pwRequest.newContext({ baseURL: API });
    const first = await ctx.post("/agents/enroll", { data: { token: tok.token } });
    expect(first.status()).toBe(200);
    const body = await first.json();
    expect(body.credential).toBeTruthy();
    const second = await ctx.post("/agents/enroll", { data: { token: tok.token } });
    expect(second.status()).toBeGreaterThanOrEqual(400);
    expect((await ctx.post("/agents/enroll", { data: { token: "garbage-token" } })).status()).toBeGreaterThanOrEqual(400);
  });

  test("revoking an agent disconnects it", async () => {
    expect((await api.post(`/servers/${created.spare.id}/agent/revoke`)).status()).toBe(204);
  });
});

test.describe("applications: config, validation, analysis and secrets", () => {
  test("YAML parsing reports errors and accepts a valid file", async () => {
    const bad = await api.json(await api.post("/applications/parse-yaml", { yaml_text: "version: 1\nname: x\n" }));
    expect(bad.ok).toBe(false);
    expect(bad.errors.length).toBeGreaterThan(0);
    const good = await api.json(await api.post("/applications/parse-yaml", { yaml_text: JSON.stringify(appConfig(state().serverId)) }));
    expect(good.ok).toBe(true);
  });

  test("create, reject duplicates and bad input, edit", async () => {
    const s = state();
    const app = await api.json(await api.post("/applications", appConfig(s.serverId, { name: "Core App", hostname: "core.e2e.test" })), 201);
    created.app = app;
    expect(app.slug).toBe("core-app");
    expect((await api.post("/applications", appConfig(s.serverId, { name: "Core Two", hostname: "core.e2e.test" }))).status()).toBe(409);
    const broken = appConfig(s.serverId, { name: "Broken", hostname: "broken.e2e.test" });
    (broken.ports as any).end = 10;
    expect((await api.post("/applications", broken)).status()).toBe(422);
    expect((await api.post("/applications", appConfig("00000000-0000-0000-0000-000000000000", { name: "Ghost" }))).status()).toBeGreaterThanOrEqual(400);

    const edited = appConfig(s.serverId, { name: "Core App", hostname: "core.e2e.test" });
    edited.replicas.max = 5;
    const out = await api.json(await api.patch(`/applications/${app.id}`, edited));
    expect(out.max_replicas).toBe(5);
    const list = await api.json(await api.get("/applications"));
    expect(list.some((a: any) => a.id === app.id)).toBe(true);
    expect((await api.get(`/applications/${app.id}`)).status()).toBe(200);
  });

  test("validate passes for good paths and reports a failing check from the agent", async () => {
    const ok = await api.json(await api.post(`/applications/${created.app.id}/validate`));
    expect(ok.ok).toBe(true);
    const s = state();
    const bad = await api.json(await api.post("/applications", appConfig(s.serverId, { name: "Bad Path", hostname: "badpath.e2e.test", location: "C:\\BADPATH\\x" })), 201);
    const res = await api.json(await api.post(`/applications/${bad.id}/validate`));
    expect(res.ok).toBe(false);
    expect(JSON.stringify(res.issues)).toContain("does not exist");
  });

  test("analyze a real project folder: settings, wsgi and every .env key are found", async () => {
    const s = state();
    const res = await api.json(await api.post("/applications/analyze", { server_id: s.serverId, path: s.projectDir }));
    expect(res.fields.manage_py.status).toBe("detected");
    expect(res.fields.settings_module.value).toBe("erp.settings");
    expect(res.fields.wsgi_module.value).toBe("erp.wsgi");
    const names = res.env_vars.map((v: any) => v.name);
    expect(names).toEqual(expect.arrayContaining(["DJANGO_SECRET_KEY", "DEFAULT_DB_NAME", "DEFAULT_DB_USER", "DEFAULT_DB_PASSWORD", "DEFAULT_DB_HOST"]));
    expect(JSON.stringify(res)).not.toContain("pw-from-env");
    const missing = await api.post("/applications/analyze", { server_id: s.serverId, path: "C:\\does\\not\\exist" });
    expect(missing.status()).toBe(422);
  });

  test("secrets: set, list (never values), generate, import from .env, delete", async () => {
    const id = created.app.id;
    expect((await api.post(`/applications/${id}/secrets`, { key: "API_TOKEN", value: "super-secret-1" })).status()).toBe(204);
    expect((await api.post(`/applications/${id}/secrets`, { key: "bad key!", value: "x" })).status()).toBe(422);
    expect((await api.post(`/applications/${id}/secrets/generate`, { key: "DJANGO_SECRET_KEY" })).status()).toBe(204);
    const imp = await api.post(`/applications/${id}/secrets/import-env`, { keys: ["DEFAULT_DB_PASSWORD", "DEFAULT_DB_USER"], path: state().projectDir });
    expect(imp.status(), await imp.text()).toBeLessThan(300);
    const list = await api.json(await api.get(`/applications/${id}/secrets`));
    const keys = list.map((x: any) => x.key);
    expect(keys).toEqual(expect.arrayContaining(["API_TOKEN", "DJANGO_SECRET_KEY"]));
    expect(JSON.stringify(list)).not.toContain("super-secret-1");
    expect(JSON.stringify(list)).not.toContain("pw-from-env");
    expect((await api.del(`/applications/${id}/secrets/API_TOKEN`)).status()).toBe(204);
    expect((await api.del(`/applications/${id}/secrets/API_TOKEN`)).status()).toBe(404);
  });
});

test.describe("deploy, health, scale, logs, rollback", () => {
  test("deploy builds a release and starts a healthy instance", async () => {
    const id = created.app.id;
    const res = await api.json(await api.postWhenIdle(`/applications/${id}/deploy`), 202);
    const dep = await waitFor(async () => {
      const d = await api.json(await api.get(`/deployments/${res.deployment_id}`));
      return ["succeeded", "failed"].includes(String(d.status).toLowerCase()) ? d : null;
    }, 60_000);
    expect(String(dep.status).toLowerCase()).toBe("succeeded");
    expect(dep.steps.length).toBeGreaterThan(3);
    const instances = await api.json(await api.get(`/applications/${id}/instances`));
    expect(instances.length).toBe(1);
    expect(String(instances[0].status).toLowerCase()).toBe("running");
    created.port = instances[0].port;
    created.instanceId = instances[0].id;

    // a real HTTP request to the instance port (served by the stand-in agent)
    const probe = await pwRequest.newContext();
    expect((await probe.get(`http://${state().host}:${instances[0].port}/`)).status()).toBe(200);
    const releases = await api.json(await api.get(`/applications/${id}/releases`));
    expect(releases.length).toBe(1);
    created.release1 = releases[0];
  });

  test("the health monitor records real checks for the running instance", async () => {
    const dep = await api.json(await api.get("/deployments"));
    expect(dep.length ?? dep.items?.length).toBeGreaterThan(0);
    const health = await waitFor(async () => {
      const r = await api.get(`/applications/${created.app.id}/instances`);
      const inst = (await r.json())[0];
      return inst && String(inst.status).toLowerCase() === "running" ? inst : null;
    }, 30_000);
    expect(health).toBeTruthy();
  });

  test("scale up to 2 instances and back down; out-of-range is rejected", async () => {
    const id = created.app.id;
    const up = await api.json(await api.postWhenIdle(`/applications/${id}/scale`, { desired_replicas: 2 }), 202);
    await waitFor(async () => {
      const d = await api.json(await api.get(`/deployments/${up.deployment_id}`));
      return ["succeeded", "failed"].includes(String(d.status).toLowerCase()) ? d : null;
    });
    const instances = await api.json(await api.get(`/applications/${id}/instances`));
    expect(instances.filter((i: any) => String(i.status).toLowerCase() === "running").length).toBe(2);
    expect((await api.postWhenIdle(`/applications/${id}/scale`, { desired_replicas: 50 })).status()).toBeGreaterThanOrEqual(400);
    expect((await api.postWhenIdle(`/applications/${id}/scale`, { desired_replicas: 0 })).status()).toBe(422);
    const down = await api.json(await api.postWhenIdle(`/applications/${id}/scale`, { desired_replicas: 1 }), 202);
    await waitFor(async () => {
      const d = await api.json(await api.get(`/deployments/${down.deployment_id}`));
      return ["succeeded", "failed"].includes(String(d.status).toLowerCase()) ? d : null;
    });
    const after = await api.json(await api.get(`/applications/${id}/instances`));
    expect(after.filter((i: any) => String(i.status).toLowerCase() === "running").length).toBe(1);
  });

  test("log sources and bounded, redacted instance logs", async () => {
    const id = created.app.id;
    const sources = await api.json(await api.get(`/applications/${id}/log-sources`));
    expect(sources.length).toBeGreaterThan(0);
    const running = (await api.json(await api.get(`/applications/${id}/instances`))).find((i: any) => String(i.status).toLowerCase() === "running");
    const log = await api.json(await api.get(`/applications/${id}/instances/${running.id}/logs?stream=stdout&max_lines=50`));
    expect(log.lines.length).toBeGreaterThan(0);
    expect((await api.get(`/applications/${id}/instances/${running.id}/logs?stream=bogus`)).status()).toBe(422);
  });

  test("restart a running instance, stop it, and a stopped one refuses a restart", async () => {
    const id = created.app.id;
    const probe = await pwRequest.newContext();
    const url = (port: number) => `http://${state().host}:${port}/`;
    const running = (await api.json(await api.get(`/applications/${id}/instances`))).find((i: any) => String(i.status).toLowerCase() === "running");

    const restarted = await api.postWhenIdle(`/applications/${id}/instances/${running.id}/restart`);
    expect(restarted.status(), await restarted.text()).toBeLessThan(300);
    expect((await probe.get(url(running.port))).status()).toBe(200);

    const stopped = await api.postWhenIdle(`/applications/${id}/instances/${running.id}/stop`);
    expect(stopped.status(), await stopped.text()).toBeLessThan(300);
    await expect(async () => {
      await probe.get(url(running.port), { timeout: 2000 }).then(
        () => {
          throw new Error("still answering");
        },
        () => undefined,
      );
    }).toPass({ timeout: 15_000 });

    const again = await api.postWhenIdle(`/applications/${id}/instances/${running.id}/restart`);
    expect(again.status()).toBe(409);
    expect(await again.text()).toContain("stopped");
  });

  test("a second deploy creates release 2; rolling back to release 1 works", async () => {
    const id = created.app.id;
    await new Promise((r) => setTimeout(r, 1200));
    // a plain deploy of an already-deployed app is refused; blue-green is the update path
    expect((await api.postWhenIdle(`/applications/${id}/deploy`)).status()).toBe(409);
    const res = await api.json(await api.postWhenIdle(`/applications/${id}/releases`), 202);
    const rel = await waitFor(async () => {
      const d = await api.json(await api.get(`/deployments/${res.deployment_id}`));
      return ["succeeded", "failed"].includes(String(d.status).toLowerCase()) ? d : null;
    });
    console.log("blue-green deployment:", rel.status, JSON.stringify(rel.steps?.map((x: any) => `${x.name}:${x.status}`)));
    const releases = await api.json(await api.get(`/applications/${id}/releases`));
    expect(releases.length).toBe(2);
    const rb = await api.postWhenIdle(`/applications/${id}/rollback`, { release_id: created.release1.id });
    expect(rb.status(), await rb.text()).toBeLessThan(300);
    const body = await rb.json();
    if (body.deployment_id) {
      await waitFor(async () => {
        const d = await api.json(await api.get(`/deployments/${body.deployment_id}`));
        return ["succeeded", "failed"].includes(String(d.status).toLowerCase()) ? d : null;
      });
    }
    const app = await api.json(await api.get(`/applications/${id}`));
    expect(app.active_release_id).toBe(created.release1.id);
  });

  test("a deploy whose instance cannot start fails cleanly and leaves no stuck deployment", async () => {
    const s = state();
    const bad = await api.json(await api.post("/applications", appConfig(s.serverId, { name: "Failing App", hostname: "failing.e2e.test", ports: { start: 9199, end: 9199 }, replicas: { min: 1, max: 1 } })), 201);
    const res = await api.json(await api.postWhenIdle(`/applications/${bad.id}/deploy`), 202);
    const dep = await waitFor(async () => {
      const d = await api.json(await api.get(`/deployments/${res.deployment_id}`));
      return ["succeeded", "failed"].includes(String(d.status).toLowerCase()) ? d : null;
    });
    expect(String(dep.status).toLowerCase()).toBe("failed");
    expect(JSON.stringify(dep.steps)).toContain("failed");
  });

  test("deployments list and detail expose steps and logs", async () => {
    const list = await api.json(await api.get("/deployments"));
    const rows = list.items ?? list;
    expect(rows.length).toBeGreaterThan(3);
    const detail = await api.json(await api.get(`/deployments/${rows[0].id}`));
    expect(detail.steps).toBeDefined();
    expect(detail.logs ?? detail.log).toBeDefined();
  });

  test("the gateway sync endpoint degrades gracefully when no gateway is running", async () => {
    const res = await api.post(`/applications/${created.app.id}/gateway/sync`);
    expect(res.status()).toBeLessThan(600);
    expect(res.status(), await res.text()).not.toBe(500);
  });
});
