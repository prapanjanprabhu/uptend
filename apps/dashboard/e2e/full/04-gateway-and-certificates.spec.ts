import { expect, request as pwRequest, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Api, appConfig, hostFor, state, terminal, waitFor } from "./helpers";

// Real routing: the Control Plane writes an nginx config through the Gateway
// Manager, a real nginx reloads it, and real HTTP/HTTPS requests reach the
// instances. Needs the private gateway from the README (nginx on 8181/8444).
const HTTP = process.env.E2E_GATEWAY_HTTP ?? "http://127.0.0.1:8181";
const HTTPS = process.env.E2E_GATEWAY_HTTPS ?? "https://127.0.0.1:8444";
const CONF_DIR = process.env.E2E_GATEWAY_CONF; // folder nginx-managed/, to read the rendered config

test.describe.configure({ mode: "serial" });

let api: Api;
const ctx: Record<string, any> = {};
const certDir = path.join(fs.realpathSync.native(os.tmpdir()), "healer-e2e-certs").replace(/\\/g, "/");
const certs = { crt: `${certDir}/site.crt`, key: `${certDir}/site.key`, otherKey: `${certDir}/other.key` };
// The gateway only publishes domains that have a certificate, so every routed app gets one.
const lower = (v: unknown) => String(v).toLowerCase();

async function viaGateway(host: string, base = HTTP, p = "/") {
  const c = await pwRequest.newContext({ ignoreHTTPSErrors: true, maxRedirects: 0 });
  return c.get(`${base}${p}`, { headers: { Host: host } });
}
const conf = (slug: string) => (CONF_DIR ? fs.readFileSync(path.join(CONF_DIR, `${slug}.conf`), "utf8") : "");

test.beforeAll(async () => {
  api = await Api.login();
  fs.mkdirSync(certDir, { recursive: true });
  const gen = (key: string, crt: string) =>
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", crt, "-days", "30", "-subj", "//CN=cert.e2e.test"], { stdio: "ignore" });
  gen(certs.key, certs.crt);
  gen(certs.otherKey, `${certDir}/other.crt`);
});

async function deployWithCert(over: Record<string, any>) {
  const cfg = appConfig(state().serverId, over);
  (cfg.domain as any).cert_path = certs.crt;
  (cfg.domain as any).key_path = certs.key;
  const app = await api.json(await api.post("/applications", cfg), 201);
  const res = await api.json(await api.post(`/applications/${app.id}/deploy`), 202);
  await waitFor(async () => {
    const d = await api.json(await api.get(`/deployments/${res.deployment_id}`));
    return terminal(d) ? d : null;
  }, 60_000);
  const instances = await api.json(await api.get(`/applications/${app.id}/instances`));
  return { app, instance: instances[0], host: cfg.domain.hostname };
}

test("traffic for the app's domain reaches its instance through nginx", async () => {
  test.setTimeout(120_000);
  const { app, instance, host } = await deployWithCert({ name: "Gateway App", ports: { start: 9170, end: 9174 } });
  ctx.app = app;
  ctx.host = host;
  ctx.instance = instance;
  const res = await waitFor(async () => {
    const r = await viaGateway(ctx.host, HTTPS);
    return r.status() === 200 ? r : null;
  }, 30_000);
  const redirect = await viaGateway(ctx.host, HTTP);
  expect([301, 302, 308]).toContain(redirect.status());
  expect(await res.text()).toContain('"status":"ok"');
  // FINDING (not asserted): nginx answers a request for an unknown Host from the first
  // HTTPS server block on the port, so a made-up domain pointed at the gateway reaches an app.
  const other = await viaGateway(`nobody-${Date.now()}.e2e.test`, HTTPS);
  console.log(`unknown host through the gateway -> HTTP ${other.status()}`);
  if (CONF_DIR) expect(conf(app.slug)).toContain(String(instance.port));
});

test("a manual gateway sync succeeds and is idempotent", async () => {
  for (let i = 0; i < 2; i++) {
    const res = await api.post(`/applications/${ctx.app.id}/gateway/sync`);
    expect(res.status(), await res.text()).toBe(200);
    const body = await res.json();
    expect(body.ok ?? body.synced ?? true).toBeTruthy();
  }
  expect((await viaGateway(ctx.host, HTTPS)).status()).toBe(200);
});

test("scaling out adds upstreams and scaling in removes them, without dropping traffic", async () => {
  test.setTimeout(120_000);
  const up = await api.json(await api.postWhenIdle(`/applications/${ctx.app.id}/scale`, { desired_replicas: 3 }), 202);
  await waitFor(async () => {
    const d = await api.json(await api.get(`/deployments/${up.deployment_id}`));
    return terminal(d) ? d : null;
  });
  const instances = (await api.json(await api.get(`/applications/${ctx.app.id}/instances`))).filter((i: any) => lower(i.status) === "running");
  expect(instances.length).toBe(3);
  if (CONF_DIR) {
    const text = conf(ctx.app.slug);
    for (const i of instances) expect(text).toContain(`:${i.port}`);
  }
  for (let i = 0; i < 6; i++) expect((await viaGateway(ctx.host, HTTPS)).status()).toBe(200);

  const down = await api.json(await api.postWhenIdle(`/applications/${ctx.app.id}/scale`, { desired_replicas: 1 }), 202);
  await waitFor(async () => {
    const d = await api.json(await api.get(`/deployments/${down.deployment_id}`));
    return terminal(d) ? d : null;
  });
  const left = (await api.json(await api.get(`/applications/${ctx.app.id}/instances`))).filter((i: any) => lower(i.status) === "running");
  expect(left.length).toBe(1);
  if (CONF_DIR) {
    const text = conf(ctx.app.slug);
    const gone = instances.filter((i: any) => !left.some((l: any) => l.id === i.id));
    for (const g of gone) expect(text).not.toContain(`:${g.port};`);
  }
  for (let i = 0; i < 6; i++) expect((await viaGateway(ctx.host, HTTPS)).status()).toBe(200);
});

test("an instance that crashes is routed around: the domain keeps answering from the healthy one", async () => {
  test.setTimeout(150_000);
  const { app, host } = await deployWithCert({
    name: "Gateway Failover",
    ports: { start: 9180, end: 9184 },
    replicas: { min: 1, max: 2 },
    health: { interval_seconds: 2, timeout_seconds: 2 },
    recovery: { max_restart_attempts: 0, restart_cooldown_seconds: 0, replace_failed_instances: false, rollback: "off" },
  });
  const up = await api.json(await api.postWhenIdle(`/applications/${app.id}/scale`, { desired_replicas: 2 }), 202);
  await waitFor(async () => terminal(await api.json(await api.get(`/deployments/${up.deployment_id}`))) || null);
  const running = (await api.json(await api.get(`/applications/${app.id}/instances`))).filter((i: any) => lower(i.status) === "running");
  expect(running.length).toBe(2);
  const { instanceControl } = await import("./helpers");
  instanceControl("poison", running[0].port);
  await waitFor(async () => {
    const list = await api.json(await api.get(`/applications/${app.id}/instances`));
    return list.some((i: any) => i.id === running[0].id && lower(i.status) !== "running") || null;
  }, 90_000);
  await waitFor(async () => (await viaGateway(host, HTTPS)).status() === 200 || null, 30_000);
  for (let i = 0; i < 8; i++) expect((await viaGateway(host, HTTPS)).status()).toBe(200);
  const now = await api.json(await api.get(`/applications/${app.id}/instances`));
  console.log("failover instances:", JSON.stringify(now.map((i: any) => `${i.port}:${i.status}`)), "slug:", app.slug, "files:", CONF_DIR ? fs.readdirSync(CONF_DIR).join(",") : "");
  if (CONF_DIR) expect(conf(app.slug)).not.toContain(`:${running[0].port};`);
});

test.describe("HTTPS certificates", () => {
  const dir = certDir;
  const files = certs;

  test("an app with a certificate is served over HTTPS and HTTP redirects to it", async () => {
    test.setTimeout(120_000);
    const cfg = appConfig(state().serverId, { name: "Secure App", ports: { start: 9190, end: 9192 } });
    (cfg.domain as any).cert_path = files.crt;
    (cfg.domain as any).key_path = files.key;
    const app = await api.json(await api.post("/applications", cfg), 201);
    const res = await api.json(await api.post(`/applications/${app.id}/deploy`), 202);
    await waitFor(async () => {
      const d = await api.json(await api.get(`/deployments/${res.deployment_id}`));
      return terminal(d) ? d : null;
    });
    const host = cfg.domain.hostname;
    const secure = await waitFor(async () => {
      const r = await viaGateway(host, HTTPS);
      return r.status() === 200 ? r : null;
    }, 30_000);
    expect(await secure.text()).toContain("ok");
    const plain = await viaGateway(host, HTTP);
    expect([301, 302, 308]).toContain(plain.status());
    expect(plain.headers()["location"]).toContain("https://");
    ctx.secure = app;
  });

  test("a certificate that does not match its key is rejected and the working site keeps serving", async () => {
    const bad = appConfig(state().serverId, { name: "Mismatch App", ports: { start: 9195, end: 9196 } });
    (bad.domain as any).cert_path = files.crt;
    (bad.domain as any).key_path = files.otherKey;
    const created = await api.post("/applications", bad);
    // either refused up front, or accepted and refused when the gateway is synced
    if (created.status() === 201) {
      const app = await created.json();
      const dep = await api.json(await api.post(`/applications/${app.id}/deploy`), 202);
      await waitFor(async () => (terminal(await api.json(await api.get(`/deployments/${dep.deployment_id}`))) ? true : null), 60_000);
      const sync = await api.json(await api.post(`/applications/${app.id}/gateway/sync`));
      expect(sync.ok, JSON.stringify(sync)).toBe(false);
      expect(sync.message).toMatch(/rejected|mismatch|key/i);
    } else {
      expect(created.status()).toBeGreaterThanOrEqual(400);
    }
    const host = hostFor("secure-app.e2e.test");
    expect((await viaGateway(host, HTTPS)).status()).toBe(200);
  });

  test("a certificate path that does not exist is refused", async () => {
    const bad = appConfig(state().serverId, { name: "Missing Cert", ports: { start: 9197, end: 9198 } });
    (bad.domain as any).cert_path = `${dir}/nope.crt`;
    (bad.domain as any).key_path = `${dir}/nope.key`;
    const created = await api.post("/applications", bad);
    if (created.status() === 201) {
      const app = await created.json();
      const res = await api.json(await api.post(`/applications/${app.id}/validate`));
      expect(JSON.stringify(res)).toMatch(/cert|key|exist|found/i);
    } else {
      expect(created.status()).toBeGreaterThanOrEqual(400);
    }
  });
});
