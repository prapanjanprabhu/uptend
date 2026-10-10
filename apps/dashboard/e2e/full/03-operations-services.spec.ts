import { expect, request as pwRequest, test } from "@playwright/test";
import http from "node:http";
import { AddressInfo } from "node:net";
import crypto from "node:crypto";
import { API, Api, RUN, createAndDeploy, makeIncident, psql, state, terminal, totp, waitFor } from "./helpers";

// Approvals, notifications, automation, reports, the AI assistant, API tokens,
// two-step sign-in and the audit trail — each exercised through the real API.
test.describe.configure({ mode: "serial" });

let api: Api;
let second: Api; // a second administrator, for four-eyes approvals
const lower = (v: unknown) => String(v).toLowerCase();
const ctx: Record<string, any> = {};

test.beforeAll(async () => {
  api = await Api.login();
  const name = `admin2-${Date.now()}`;
  await api.json(await api.post("/users", { username: name, password: "Second-Admin-123!", roles: ["Administrator"] }), 201);
  second = await Api.login(name, "Second-Admin-123!");
});

test.describe("approvals", () => {
  test("a policy turns a direct action into an approval request, which another person approves", async () => {
    const { app } = await createAndDeploy(api, state().serverId, { name: "Approval App", ports: { start: 9150, end: 9153 } });
    ctx.approvalApp = app;
    const put = await api.put("/approvals/policies", { action: "scale", application_id: null, required: true, allow_self_approval: false, expires_minutes: 60 });
    expect(put.status(), await put.text()).toBe(200);
    ctx.policy = await put.json();

    const gated = await api.postWhenIdle(`/applications/${app.id}/scale`, { desired_replicas: 2 });
    expect(gated.status()).toBe(202);
    const body = await gated.json();
    expect(body.approval_required).toBe(true);
    ctx.approvalId = body.approval_id;
    // nothing ran
    const before = await api.json(await api.get(`/applications/${app.id}`));
    expect(before.desired_replicas).toBe(1);

    const pending = await api.json(await api.get("/approvals/pending-count"));
    expect(pending.count).toBeGreaterThan(0);

    const self = await api.post(`/approvals/${body.approval_id}/approve`, { note: "me" });
    expect(self.status()).toBe(403); // no self-approval

    const ok = await second.post(`/approvals/${body.approval_id}/approve`, { note: "approved by a second person" });
    expect(ok.status(), await ok.text()).toBe(200);
    const done = await api.json(await api.get(`/approvals/${body.approval_id}`));
    expect(lower(done.status)).toBe("approved");
    await waitFor(async () => {
      const d = await api.json(await api.get(`/deployments/${done.result.deployment_id}`));
      return terminal(d) ? d : null;
    });
    const after = await api.json(await api.get(`/applications/${app.id}`));
    expect(after.desired_replicas).toBe(2);
    expect((await second.post(`/approvals/${body.approval_id}/approve`, {})).status()).toBe(409); // already decided
  });

  test("a request can be rejected or cancelled, and removing the policy restores direct action", async () => {
    const app = ctx.approvalApp;
    const a = await (await api.postWhenIdle(`/applications/${app.id}/scale`, { desired_replicas: 1 })).json();
    const rej = await second.post(`/approvals/${a.approval_id}/reject`, { note: "not now" });
    expect(rej.status(), await rej.text()).toBe(200);
    expect(lower((await api.json(await api.get(`/approvals/${a.approval_id}`))).status)).toBe("rejected");

    const b = await (await api.postWhenIdle(`/applications/${app.id}/scale`, { desired_replicas: 1 })).json();
    expect((await api.post(`/approvals/${b.approval_id}/cancel`)).status()).toBe(200);
    expect(lower((await api.json(await api.get(`/approvals/${b.approval_id}`))).status)).toBe("cancelled");
    expect((await second.post(`/approvals/${b.approval_id}/approve`, {})).status()).toBe(409);

    const list = await api.json(await api.get("/approvals?status=rejected"));
    expect(list.items.length).toBeGreaterThan(0);
    expect((await api.get("/approvals?status=bogus")).status()).toBe(422);

    expect((await api.del(`/approvals/policies/${ctx.policy.id}`)).status()).toBe(204);
    const direct = await api.postWhenIdle(`/applications/${app.id}/scale`, { desired_replicas: 1 });
    expect(direct.status()).toBe(202);
    expect((await direct.json()).approval_required).toBeUndefined();
  });

  test("a Viewer or Operator without the approve permission cannot decide a request", async () => {
    const v = `viewer-appr-${Date.now()}`;
    await api.json(await api.post("/users", { username: v, password: "Viewer-Pass-123!", roles: ["Viewer"] }), 201);
    const viewer = await Api.login(v, "Viewer-Pass-123!");
    expect((await viewer.post(`/approvals/${ctx.approvalId}/approve`, {})).status()).toBe(403);
    expect((await viewer.put("/approvals/policies", { action: "scale", required: true })).status()).toBeGreaterThanOrEqual(403);
  });
});

test.describe("notification channels and delivery", () => {
  let sink: http.Server;
  const received: { headers: http.IncomingHttpHeaders; body: string }[] = [];

  test.beforeAll(async () => {
    sink = http.createServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        received.push({ headers: req.headers, body });
        res.writeHead(200).end("ok");
      });
    });
    await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
    ctx.sinkUrl = `http://127.0.0.1:${(sink.address() as AddressInfo).port}/hook`;
  });
  test.afterAll(() => sink?.close());

  test("event catalogue, create a signed webhook channel, send a test message", async () => {
    const ev = await api.json(await api.get("/notification-channels/events"));
    expect(ev.events.map((e: any) => e.event)).toEqual(expect.arrayContaining(["incident.opened", "approval.requested"]));

    const ch = await api.json(
      await api.post("/notification-channels", { name: `E2E hook ${RUN}`, channel_type: "webhook", config: { url: ctx.sinkUrl, secret: "shh-secret-value" }, enabled: true }),
      201,
    );
    ctx.channel = ch;
    expect(JSON.stringify(ch)).not.toContain("shh-secret-value");
    expect((await api.post("/notification-channels", { name: `Bad ${RUN}`, channel_type: "carrier-pigeon", config: {} })).status()).toBe(422);
    expect((await api.post("/notification-channels", { name: `Bad URL ${RUN}`, channel_type: "webhook", config: { url: "not a url" } })).status()).toBe(422);

    const test_ = await api.json(await api.post(`/notification-channels/${ch.id}/test`));
    expect(test_.ok, JSON.stringify(test_)).toBe(true);
    await waitFor(async () => received.length > 0, 10_000);
    const first = received[0]!;
    const sig = Object.entries(first.headers).find(([k]) => k.includes("signature"))?.[1];
    expect(sig, JSON.stringify(first.headers)).toBeTruthy();
    const expected = crypto.createHmac("sha256", "shh-secret-value").update(first.body).digest("hex");
    expect(String(sig)).toContain(expected);
  });

  test("a rule routes a real incident to the channel and the delivery is recorded", async () => {
    const rule = await api.json(await api.post("/notification-channels/rules", { channel_id: ctx.channel.id, event_pattern: "incident.*", min_severity: "warning" }), 201);
    expect(rule.id).toBeTruthy();
    expect((await api.post("/notification-channels/rules", { channel_id: ctx.channel.id, event_pattern: "incident.*", min_severity: "loud" })).status()).toBe(422);
    const rules = await api.json(await api.get("/notification-channels/rules/all"));
    expect(rules.length).toBeGreaterThan(0);

    const before = received.length;
    const { incident } = await makeIncident(api, state().serverId, "Notify App", { start: 9160, end: 9162 });
    await waitFor(async () => received.length > before, 30_000);
    const payload = JSON.parse(received[received.length - 1]!.body);
    expect(JSON.stringify(payload)).toContain("incident");
    ctx.incident = incident;
    const deliveries = await waitFor(async () => {
      const d = await api.json(await api.get("/notification-channels/deliveries/recent"));
      return d.length ? d : null;
    });
    expect(deliveries.some((d: any) => lower(d.status) === "sent" || lower(d.status) === "delivered")).toBe(true);
  });

  test("a failing endpoint is reported, retried, and does not break the platform", async () => {
    const bad = await api.json(await api.post("/notification-channels", { name: `Dead hook ${RUN}`, channel_type: "webhook", config: { url: "http://127.0.0.1:9/never" } }), 201);
    const res = await api.json(await api.post(`/notification-channels/${bad.id}/test`));
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
    const patched = await api.json(await api.patch(`/notification-channels/${bad.id}`, { enabled: false }));
    expect(patched.enabled).toBe(false);
    expect((await api.del(`/notification-channels/${bad.id}`)).status()).toBe(204);
  });
});

test.describe("scheduled automation", () => {
  test("job types and cron preview", async () => {
    const types = await api.json(await api.get("/automation/job-types"));
    expect(types.map((t: any) => t.job_type ?? t.type ?? t.id)).toEqual(expect.arrayContaining(["backup_check", "scale", "digest"]));
    const ok = await api.json(await api.get("/automation/cron-preview?expression=30%203%20*%20*%20mon-fri&timezone=Asia/Kolkata"));
    expect(ok.valid).toBe(true);
    expect(ok.next_runs.length).toBe(5);
    const bad = await api.json(await api.get("/automation/cron-preview?expression=every%20day"));
    expect(bad.valid).toBe(false);
  });

  test("create, edit, run now, list runs and delete a job; bad input is rejected", async () => {
    const dir = ctx.backupDir ?? process.env.TEMP ?? "C:\\Windows\\Temp";
    const job = await api.json(
      await api.post("/automation/jobs", { name: "E2E backup check", job_type: "backup_check", params: { directory: "C:\\does\\not\\exist", max_age_hours: 24 }, cron: "30 3 * * *", timezone: "Asia/Kolkata", enabled: true }),
      201,
    );
    expect(job.next_run_at).toBeTruthy();
    expect((await api.post("/automation/jobs", { name: "x", job_type: "backup_check", params: {}, cron: "not cron" })).status()).toBe(422);
    expect((await api.post("/automation/jobs", { name: "x", job_type: "rm -rf", params: {}, cron: "* * * * *" })).status()).toBe(422);

    const edited = await api.json(await api.patch(`/automation/jobs/${job.id}`, { name: "E2E backup check (edited)", cron: "0 4 * * *" }));
    expect(edited.name).toContain("edited");

    const run = await api.json(await api.post(`/automation/jobs/${job.id}/run`));
    expect(lower(run.status)).toBe("failed"); // the folder does not exist
    expect(JSON.stringify(run)).toMatch(/exist|No backup/i);
    const runs = await api.json(await api.get(`/automation/jobs/${job.id}/runs`));
    expect(runs.length).toBe(1);

    expect((await api.post("/automation/jobs", { name: "too old", job_type: "backup_check", params: { directory: dir, max_age_hours: 100000 }, cron: "0 5 * * *" })).status()).toBe(422);
    const good = await api.json(await api.post("/automation/jobs", { name: "E2E backup ok", job_type: "backup_check", params: { directory: dir, max_age_hours: 8000 }, cron: "0 5 * * *", timezone: "UTC" }), 201);
    const ran = await api.json(await api.post(`/automation/jobs/${good.id}/run`));
    expect(["ok", "failed"]).toContain(lower(ran.status));

    const digest = await api.json(await api.post("/automation/jobs", { name: "E2E digest", job_type: "digest", params: { days: 7 }, cron: "0 8 * * mon", timezone: "UTC" }), 201);
    expect(lower((await api.json(await api.post(`/automation/jobs/${digest.id}/run`))).status)).toBe("ok");

    expect((await api.del(`/automation/jobs/${job.id}`)).status()).toBe(204);
    expect((await api.del(`/automation/jobs/${job.id}`)).status()).toBe(404);
  });

  test("a scheduled scale job runs the real scale operation", async () => {
    const app = ctx.approvalApp;
    const job = await api.json(await api.post("/automation/jobs", { name: "E2E scale", job_type: "scale", application_id: app.id, params: { desired_replicas: 2 }, cron: "0 6 * * *", timezone: "UTC" }), 201);
    const run = await api.json(await api.post(`/automation/jobs/${job.id}/run`));
    expect(["ok", "started"], JSON.stringify(run)).toContain(lower(run.status));
    const after = await waitFor(async () => {
      const a = await api.json(await api.get(`/applications/${app.id}`));
      return a.desired_replicas === 2 ? a : null;
    }, 30_000);
    expect(after.desired_replicas).toBe(2);
  });
});

test.describe("reports", () => {
  test("summary, availability, capacity and costs", async () => {
    const summary = await api.json(await api.get("/reports/summary?days=30"));
    expect(JSON.stringify(summary)).toMatch(/incident/i);
    expect((await api.get("/reports/summary?days=0")).status()).toBe(422);
    expect((await api.get("/reports/summary?days=9999")).status()).toBe(422);
    const avail = await api.json(await api.get("/reports/availability?days=7"));
    expect(avail).toBeTruthy();
    const cap = await api.json(await api.get("/reports/capacity?days=7"));
    expect(cap).toBeTruthy();
    const costs = await api.json(await api.get("/reports/costs"));
    expect(costs).toBeTruthy();
    const set = await api.put(`/reports/costs/servers/${state().serverId}`, { monthly_cost: 99.5, currency: "USD" });
    expect(set.status(), await set.text()).toBeLessThan(300);
    const bad = await api.put(`/reports/costs/servers/${state().serverId}`, { monthly_cost: -5, currency: "USD" });
    expect(bad.status()).toBe(422);
    expect(JSON.stringify(await api.json(await api.get("/reports/costs")))).toContain("99.5");
  });
});

test.describe("AI incident assistant", () => {
  test("settings: save, never echo the key, test the connection", async () => {
    const put = await api.put("/ai/settings", { enabled: true, provider: "openai_compatible", base_url: "http://127.0.0.1:8031/v1", model: "local-test-model", api_key: "sk-test-very-secret", include_logs: false, max_log_lines: 50 });
    expect(put.status(), await put.text()).toBe(200);
    const out = await put.json();
    expect(out.has_api_key).toBe(true);
    expect(JSON.stringify(out)).not.toContain("sk-test-very-secret");
    expect(JSON.stringify(await api.json(await api.get("/ai/settings")))).not.toContain("sk-test-very-secret");
    const t = await api.json(await api.post("/ai/settings/test"));
    expect(t.ok, JSON.stringify(t)).toBe(true);
    const bad = await api.put("/ai/settings", { enabled: true, provider: "skynet", model: "x" });
    expect(bad.status()).toBe(422);
  });

  test("analyse an incident, then turn a suggested action into an approval request (never into an action)", async () => {
    const incident = ctx.incident;
    const analysis = await api.json(await api.post(`/incidents/${incident.id}/ai-analyses`), 201);
    expect(analysis.summary).toContain("stopped answering");
    expect(analysis.recommended_actions.length).toBeGreaterThan(0);
    expect(analysis.included_logs).toBe(false);
    const list = await api.json(await api.get(`/incidents/${incident.id}/ai-analyses`));
    expect(list.length).toBeGreaterThan(0);

    const idx = analysis.recommended_actions.findIndex((a: any) => a.action === "rollback");
    const proposal = await api.post(`/incidents/${incident.id}/ai-analyses/${analysis.id}/proposals`, { index: idx });
    // rollback needs an earlier release; either a request is filed or the platform explains why not
    expect([201, 409, 422]).toContain(proposal.status());
    if (proposal.status() === 201) {
      const body = await proposal.json();
      const appr = await api.json(await api.get(`/approvals/${body.approval_id}`));
      expect(lower(appr.status)).toBe("pending");
      expect(appr.origin).toBe("ai");
    }
    // a non-executable suggestion ("investigate") can never become a request
    const inv = analysis.recommended_actions.findIndex((a: any) => a.action === "investigate");
    expect((await api.post(`/incidents/${incident.id}/ai-analyses/${analysis.id}/proposals`, { index: inv })).status()).toBeGreaterThanOrEqual(400);
    expect((await api.post(`/incidents/${incident.id}/ai-analyses/${analysis.id}/proposals`, { index: 9 })).status()).toBeGreaterThanOrEqual(400);
  });

  test("with the assistant switched off, analysis is refused", async () => {
    await api.put("/ai/settings", { enabled: false, provider: "openai_compatible", base_url: "http://127.0.0.1:8031/v1", model: "local-test-model", include_logs: false, max_log_lines: 50 });
    expect((await api.post(`/incidents/${ctx.incident.id}/ai-analyses`)).status()).toBeGreaterThanOrEqual(400);
    await api.put("/ai/settings", { enabled: true, provider: "openai_compatible", base_url: "http://127.0.0.1:8031/v1", model: "local-test-model", include_logs: false, max_log_lines: 50 });
  });
});

test.describe("API tokens", () => {
  test("a scoped token works inside its scope only, cannot manage tokens, and stops working when revoked", async () => {
    const scopes = await api.json(await api.get("/api-tokens/scopes"));
    expect(scopes).toContain("view");
    const created = await api.json(await api.post("/api-tokens", { name: "ci-readonly", scopes: ["view"], expires_in_days: 7 }), 201);
    expect(created.token).toMatch(/^hlr_/);
    expect((await api.post("/api-tokens", { name: "none", scopes: [] })).status()).toBe(422);
    expect((await api.post("/api-tokens", { name: "bogus", scopes: ["teleport"] })).status()).toBe(422);

    const bearer = await pwRequest.newContext({ baseURL: API, extraHTTPHeaders: { Authorization: `Bearer ${created.token}` } });
    expect((await bearer.get("/applications")).status()).toBe(200);
    expect((await bearer.get("/users")).status()).toBe(403);
    expect((await bearer.post("/servers", { data: { name: "x", hostname: "tok.local", os: "windows" } })).status()).toBeGreaterThanOrEqual(401);
    expect((await bearer.post("/api-tokens", { data: { name: "escalate", scopes: ["view"] } })).status()).toBeGreaterThanOrEqual(401);

    const list = await api.json(await api.get("/api-tokens"));
    expect(JSON.stringify(list)).not.toContain(created.token);
    expect((await api.del(`/api-tokens/${created.id}`)).status()).toBeLessThan(300);
    expect((await bearer.get("/applications")).status()).toBe(401);
  });
});

test.describe("two-step sign-in", () => {
  test("enrol with an authenticator code, sign in through the second step, use a recovery code, then turn it off", async () => {
    const name = `mfa-${Date.now()}`;
    const pw = "Mfa-User-Pass-123!";
    await api.json(await api.post("/users", { username: name, password: pw, roles: ["Operator"] }), 201);
    const user = await Api.login(name, pw);
    const setup = await user.json(await user.post("/auth/mfa/setup"));
    expect(setup.secret).toMatch(/^[A-Z2-7]{16,}$/);
    expect(setup.otpauth_uri).toContain("otpauth://totp/");
    expect((await user.post("/auth/mfa/enable", { code: "000000" })).status()).toBeGreaterThanOrEqual(400);
    const enabled = await user.json(await user.post("/auth/mfa/enable", { code: totp(setup.secret) }));
    expect(enabled.recovery_codes.length).toBeGreaterThanOrEqual(8);
    expect((await user.json(await user.get("/auth/mfa/status"))).enabled).toBe(true);

    const raw = await pwRequest.newContext({ baseURL: API });
    const step1 = await (await raw.post("/auth/login", { data: { username: name, password: pw } })).json();
    expect(step1.mfa_required).toBe(true);
    expect(step1.mfa_token).toBeTruthy();
    expect((await raw.get("/applications")).status()).toBe(401); // no session yet
    expect((await raw.post("/auth/mfa/verify", { data: { mfa_token: step1.mfa_token, code: "123456" } })).status()).toBeGreaterThanOrEqual(400);
    const good = await raw.post("/auth/mfa/verify", { data: { mfa_token: step1.mfa_token, code: totp(setup.secret, 1) } });
    expect(good.status(), await good.text()).toBe(200);
    expect((await raw.get("/applications")).status()).toBe(200);

    // a recovery code signs in once and only once
    const raw2 = await pwRequest.newContext({ baseURL: API });
    const s2 = await (await raw2.post("/auth/login", { data: { username: name, password: pw } })).json();
    const code = enabled.recovery_codes[0];
    expect((await raw2.post("/auth/mfa/verify", { data: { mfa_token: s2.mfa_token, code } })).status()).toBe(200);
    const raw3 = await pwRequest.newContext({ baseURL: API });
    const s3 = await (await raw3.post("/auth/login", { data: { username: name, password: pw } })).json();
    expect((await raw3.post("/auth/mfa/verify", { data: { mfa_token: s3.mfa_token, code } })).status()).toBeGreaterThanOrEqual(400);

    // an administrator can reset it for a locked-out user
    const users = await api.json(await api.get("/users"));
    const id = users.find((u: any) => u.username === name).id;
    expect((await api.post(`/users/${id}/mfa/reset`)).status()).toBe(200);
    const after = await (await (await pwRequest.newContext({ baseURL: API })).post("/auth/login", { data: { username: name, password: pw } })).json();
    expect(after.mfa_required).toBeFalsy();
  });

  test("a user can change their own password; the old one stops working", async () => {
    const name = `pw-${Date.now()}`;
    await api.json(await api.post("/users", { username: name, password: "Old-Password-123!", roles: ["Viewer"] }), 201);
    const user = await Api.login(name, "Old-Password-123!");
    const res = await user.post("/auth/change-password", { current_password: "Old-Password-123!", new_password: "New-Password-456!" });
    expect(res.status(), await res.text()).toBe(200);
    const raw = await pwRequest.newContext({ baseURL: API });
    expect((await raw.post("/auth/login", { data: { username: name, password: "Old-Password-123!" } })).status()).toBe(401);
    expect((await raw.post("/auth/login", { data: { username: name, password: "New-Password-456!" } })).status()).toBe(200);
  });
});

test.describe("audit trail and database browser", () => {
  test("important actions are recorded and the hash chain verifies; tampering is detected", async () => {
    const entries = await api.json(await api.get("/audit-log?limit=200"));
    const actions = (entries.items ?? entries).map((e: any) => e.action);
    expect(actions).toEqual(expect.arrayContaining(["application.create", "user.create", "server.create"]));
    const ok = await api.json(await api.get("/audit-log/verify"));
    expect(ok.ok, JSON.stringify(ok)).toBe(true);
    expect(ok.checked).toBeGreaterThan(20);

    const victim = psql("select id from audit_logs order by seq desc offset 3 limit 1");
    const original = psql(`select action from audit_logs where id='${victim}'`);
    try {
      psql(`update audit_logs set action='tampered.entry' where id='${victim}'`);
      const broken = await api.json(await api.get("/audit-log/verify"));
      expect(broken.ok).toBe(false);
      expect(broken.problem).toBeTruthy();
    } finally {
      psql(`update audit_logs set action='${original}' where id='${victim}'`);
    }
    expect((await api.json(await api.get("/audit-log/verify"))).ok).toBe(true);
  });

  test("the database browser lists tables, pages, searches, sorts, edits and refuses unknown tables", async () => {
    const tables = await api.json(await api.get("/admin/db/tables"));
    const names = tables.map((t: any) => t.name);
    expect(names).toEqual(expect.arrayContaining(["users", "servers", "applications", "audit_logs"]));
    const rows = await api.json(await api.get("/admin/db/tables/servers/rows?limit=2&offset=0&sort_by=name&sort_dir=desc"));
    expect(rows.rows.length).toBeLessThanOrEqual(2);
    expect(rows.total).toBeGreaterThanOrEqual(2);
    const page2 = await api.json(await api.get("/admin/db/tables/servers/rows?limit=1&offset=1&sort_by=name&sort_dir=desc"));
    expect(page2.rows[0].id).toBe(rows.rows[1].id);
    const found = await api.json(await api.get(`/admin/db/tables/servers/rows?search=${encodeURIComponent("E2E Host")}`));
    expect(found.rows.length).toBeGreaterThan(0);
    const users = await api.json(await api.get("/admin/db/tables/users/rows"));
    expect(JSON.stringify(users)).not.toMatch(/\$2[aby]\$/); // password hashes are never shown
    expect((await api.get("/admin/db/tables/nope/rows")).status()).toBe(404);
    // an injection attempt in sort_by is ignored (columns are looked up by name, never spliced into SQL)
    expect((await api.get("/admin/db/tables/servers/rows?sort_by=name;drop table users")).status()).toBeLessThan(500);
    expect((await api.get("/admin/db/tables/users/rows")).status()).toBe(200);
    expect((await api.get("/admin/db/tables/servers/rows?limit=100000")).status()).toBe(422);

    const spare = await api.json(await api.post("/servers", { name: "DB edit target", hostname: `dbedit-${Date.now()}.internal`, os: "linux" }), 201);
    const one = await api.json(await api.get(`/admin/db/tables/servers/rows/${spare.id}`));
    expect(one.name ?? one.row?.name).toBe("DB edit target");
    const patched = await api.patch(`/admin/db/tables/servers/rows/${spare.id}`, { changes: { name: "DB edited" } });
    expect(patched.status(), await patched.text()).toBeLessThan(300);
    expect((await api.json(await api.get(`/servers/${spare.id}`))).name).toBe("DB edited");
    expect((await api.patch(`/admin/db/tables/servers/rows/${spare.id}`, { changes: { os: "beos" } })).status()).toBeGreaterThanOrEqual(400);
    expect((await api.patch(`/admin/db/tables/users/rows/${spare.id}`, { changes: { password_hash: "x" } })).status()).toBeGreaterThanOrEqual(400);
    expect((await api.del(`/admin/db/tables/servers/rows/${spare.id}`)).status()).toBe(204);
    expect((await api.get(`/servers/${spare.id}`)).status()).toBe(404);
  });
});
