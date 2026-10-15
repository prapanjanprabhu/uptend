import { expect, request as pwRequest, test } from "@playwright/test";
import { API, Api, psql, state, totp } from "./helpers";

// Reports, two-step sign-in and the audit trail — each exercised through the real API.
test.describe.configure({ mode: "serial" });

let api: Api;

test.beforeAll(async () => {
  api = await Api.login();
});

test.describe("reports", () => {
  test("summary, availability, capacity and costs", async () => {
    const summary = await api.json(await api.get("/reports/summary?days=30"));
    expect(summary.deployments).toBeTruthy();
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
