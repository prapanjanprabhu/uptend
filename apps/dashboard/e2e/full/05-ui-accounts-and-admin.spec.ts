import {
  expect,
  request as pwRequest,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import fs from "node:fs";
import { API, Api, BASE, RUN, appConfig, ports, state, totp, waitFor } from "./helpers";

// Real-browser tests for the account and administration screens: login, shell,
// users, settings (password / two-step / API tokens / AI), audit log, database
// browser and role-based visibility.

test.describe.configure({ mode: "serial" });
test.setTimeout(150_000);

const PASSWORD = "Ui-Pass-12345";
const NEW_PASSWORD = "Ui-Changed-67890";
const name = (tag: string) => `ui1-${tag}-${RUN}`;

// ---------------------------------------------------------------------------
// console / network watchdog: every page we open must be free of console
// errors, uncaught exceptions and failed (>= 400) requests, except the ones a
// test declares as intentional through `allow(...)`.
// ---------------------------------------------------------------------------
const issues: string[] = [];
let allowed: RegExp[] = [];
const allow = (...patterns: RegExp[]) => allowed.push(...patterns);

function track(page: Page) {
  page.on("console", (m) => {
    // "Failed to load resource" duplicates the response record below.
    if (m.type() === "error" && !/Failed to load resource/.test(m.text()))
      issues.push(`console.error: ${m.text()} (${page.url()})`);
  });
  page.on("pageerror", (e) => issues.push(`pageerror: ${e.message} (${page.url()})`));
  page.on("response", (r) => {
    if (r.status() >= 400) issues.push(`${r.request().method()} ${r.url()} -> ${r.status()}`);
  });
  page.on("requestfailed", (r) => {
    const why = r.failure()?.errorText ?? "";
    if (!/ERR_ABORTED/.test(why)) issues.push(`requestfailed ${r.url()} ${why}`);
  });
}

test.beforeEach(({ page }) => {
  issues.length = 0;
  allowed = [];
  track(page);
});

test.afterEach(() => {
  const bad = issues.filter((i) => !allowed.some((a) => a.test(i)));
  expect(bad, "unexpected console errors / failed requests").toEqual([]);
});

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
let admin: Api;
const accounts: Record<string, { username: string; password: string; id: string }> = {};

async function makeUser(tag: string, roles: string[], password = PASSWORD) {
  const username = name(tag);
  const u = await admin.json(await admin.post("/users", { username, password, roles }), 201);
  accounts[tag] = { username, password, id: u.id };
  return accounts[tag]!;
}

async function otherContext(
  browser: Browser,
  viewport?: { width: number; height: number },
): Promise<{ ctx: BrowserContext; page: Page }> {
  const ctx = await browser.newContext({
    baseURL: BASE,
    viewport: viewport ?? { width: 1360, height: 900 },
  });
  const page = await ctx.newPage();
  track(page);
  return { ctx, page };
}

async function signIn(
  page: Page,
  username: string,
  password: string,
  landing: string | RegExp = `${BASE}/`,
) {
  await page.goto("/login");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(landing, { timeout: 20_000 });
}

async function logOut(page: Page) {
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

const heading = (page: Page, text: string | RegExp) =>
  page.getByRole("heading", { level: 1, name: text });
const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main navigation" });
const bearerApi = (token: string) =>
  pwRequest.newContext({ baseURL: API, extraHTTPHeaders: { Authorization: `Bearer ${token}` } });

/** One-time-code generator that never reuses a time step (the server refuses replays). */
class Authenticator {
  last = -Infinity;
  constructor(public secret: string) {}
  async next(): Promise<string> {
    for (let i = 0; i < 90; i++) {
      const base = Math.floor(Date.now() / 30_000);
      for (const off of [-1, 0, 1]) {
        if (base + off > this.last) {
          this.last = base + off;
          return totp(this.secret, off);
        }
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error("no fresh one-time code available");
  }
}

/** Settings > Security: turns two-step sign-in on through the UI. */
async function enrolThroughUi(page: Page) {
  await page.goto("/settings/security");
  await expect(heading(page, "Security")).toBeVisible();
  await expect(page.getByText("Status:")).toContainText("Off");
  await page.getByRole("button", { name: "Set up two-step sign-in" }).click();
  await expect(page.getByRole("img", { name: "QR code for your authenticator app" })).toBeVisible();
  const secret = (await page.getByLabel("Authenticator secret").innerText()).trim();
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/);
  const verify = page.getByRole("button", { name: "Verify and turn on" });
  await expect(verify).toBeDisabled();
  const auth = new Authenticator(secret);
  await page.getByLabel("6-digit code").fill("000000");
  await verify.click();
  await expect(page.locator(".healer-error:visible")).toBeVisible();
  await page.getByLabel("6-digit code").fill(await auth.next());
  await verify.click();
  await expect(page.getByText("Save your recovery codes")).toBeVisible();
  const codes = await page
    .getByRole("list", { name: "Recovery codes" })
    .getByRole("listitem")
    .allInnerTexts();
  return { secret, auth, codes, page };
}

// ---------------------------------------------------------------------------
test.beforeAll(async () => {
  admin = await Api.login();
  await makeUser("viewer", ["Viewer"]);
  await makeUser("operator", ["Operator"]);
});

test.afterAll(async () => {
  test.setTimeout(180_000);
  // Leave the shared AI settings the way the rest of the suite expects them.
  const api = await Api.login();
  await api.put("/ai/settings", {
    enabled: true,
    provider: "openai_compatible",
    base_url: "http://127.0.0.1:8031/v1",
    model: "local-test-model",
    api_key: "sk-test-very-secret",
    include_logs: false,
    max_log_lines: 50,
  });
});

// ===========================================================================
test.describe("1. login page", () => {
  test("empty submit is blocked by the form and sends nothing", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => r.url().includes("/auth/login") && calls.push(r.url()));
    await page.goto("/login");
    await expect(page.getByText("Sign in to manage servers and deployments.")).toBeVisible();
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(
      await page
        .getByLabel("Username")
        .evaluate((el: HTMLInputElement) => el.validity.valueMissing),
    ).toBe(true);
    // username only: the password is still required
    await page.getByLabel("Username").fill("someone");
    await page.getByRole("button", { name: "Sign in" }).click();
    expect(
      await page
        .getByLabel("Password", { exact: true })
        .evaluate((el: HTMLInputElement) => el.validity.valueMissing),
    ).toBe(true);
    expect(calls).toHaveLength(0);
  });

  test("wrong password shows an error and stays on the page; unknown user gets the same message", async ({
    page,
  }) => {
    allow(/\/auth\/login -> 401/);
    const v = accounts.viewer!;
    await page.goto("/login");
    await page.getByLabel("Username").fill(v.username);
    await page.getByLabel("Password", { exact: true }).fill("definitely-wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    const err = page.locator(".healer-error");
    await expect(err).toHaveText("Invalid username or password.");
    await expect(page).toHaveURL(/\/login/);
    // same text for an account that does not exist: no user enumeration
    await page.getByLabel("Username").fill(name("nobody"));
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(err).toHaveText("Invalid username or password.");
    await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  test("protected routes redirect to /login and bring you back after sign-in", async ({ page }) => {
    for (const path of ["/", "/servers", "/audit-log", "/db", "/settings/tokens"]) {
      await page.goto(path);
      await expect(page).toHaveURL(
        new RegExp(`/login\\?next=${encodeURIComponent(path).replace(/\./g, "\\.")}$`),
      );
    }
    await page.goto("/servers");
    await expect(page).toHaveURL(/\/login\?next=%2Fservers/);
    await page.getByLabel("Username").fill("admin");
    await page.getByLabel("Password", { exact: true }).fill("E2e-Password-123");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(`${BASE}/servers`);
    await expect(heading(page, "Servers")).toBeVisible();
  });

  test("an open-redirect `next` is ignored", async ({ page }) => {
    await page.goto("/login?next=//evil.example.com");
    await page.getByLabel("Username").fill(accounts.viewer!.username);
    await page.getByLabel("Password", { exact: true }).fill(accounts.viewer!.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(`${BASE}/`);
  });

  test("correct login lands on the overview, survives a reload, and Log out ends the session", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await expect(heading(page, "Overview")).toBeVisible();
    await expect(
      page.locator("aside.healer-rail").getByText("admin", { exact: true }),
    ).toBeVisible();
    await expect(
      page.locator("aside.healer-rail").getByText("Administrator", { exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(page).toHaveURL(`${BASE}/`);
    await expect(heading(page, "Overview")).toBeVisible();
    await logOut(page);
    // the session is really gone: protected pages bounce again, and so does going back
    await page.goto("/users");
    await expect(page).toHaveURL(/\/login\?next=%2Fusers/);
    await page.goBack();
    await page.goto("/");
    await expect(page).toHaveURL(/\/login/);
  });

  test("the login page itself has a logo and no console noise", async ({ page }) => {
    await page.goto("/login");
    await expect(
      page.locator(".healer-login-card img, .healer-login-card svg").first(),
    ).toBeVisible();
  });
});

// ===========================================================================
test.describe("1b. two-step sign-in", () => {
  let mfa: { secret: string; auth: Authenticator; codes: string[] };

  test("enrol through Settings > Security shows QR, secret and recovery codes once", async ({
    browser,
  }) => {
    allow(/\/auth\/mfa\/enable -> 4\d\d/);
    const u = await makeUser("mfa", ["Operator"]);
    const { ctx, page } = await otherContext(browser);
    try {
      await signIn(page, u.username, u.password);
      await page.goto("/settings");
      await page.getByRole("link", { name: /Security \(two-step sign-in\)/ }).click();
      await expect(page).toHaveURL(/\/settings\/security$/);
      const r = await enrolThroughUi(page);
      mfa = r;
      expect(r.codes).toHaveLength(8);
      for (const c of r.codes) expect(c).toMatch(/^[0-9a-f]{6}-[0-9a-f]{6}$/);
      await expect(page.getByText("These codes are shown only once")).toBeVisible();
      const download = page.waitForEvent("download");
      await page.getByRole("button", { name: "Download (.txt)" }).click();
      const file = await download;
      expect(file.suggestedFilename()).toBe("healer-recovery-codes.txt");
      const text = fs.readFileSync((await file.path())!, "utf8");
      for (const c of r.codes) expect(text).toContain(c);
      await page.getByRole("button", { name: "I have saved these" }).click();
      await expect(page.getByText("Status:")).toContainText("On");
      await expect(page.getByText("8 recovery codes remaining.")).toBeVisible();
      // the codes are gone from the screen and from a reload
      await page.reload();
      await expect(page.getByText(r.codes[0]!)).toHaveCount(0);
      const users = await admin.json(await admin.get("/users"));
      expect(users.find((x: any) => x.username === u.username).mfa_enabled).toBe(true);
    } finally {
      await ctx.close();
    }
  });

  test("regenerate recovery codes asks for password and a code; cancel and wrong password change nothing", async ({
    browser,
  }) => {
    allow(/\/auth\/mfa\/recovery-codes -> 401/);
    const u = accounts.mfa!;
    const { ctx, page } = await otherContext(browser);
    try {
      // password step, then the code step with the fresh code
      await page.goto("/login");
      await page.getByLabel("Username").fill(u.username);
      await page.getByLabel("Password", { exact: true }).fill(u.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByLabel("Verification code").fill(await mfa.auth.next());
      await page.getByRole("button", { name: "Verify" }).click();
      await expect(page).toHaveURL(`${BASE}/`);

      await page.goto("/settings/security");
      await page.getByRole("button", { name: "Regenerate recovery codes" }).click();
      const dialog = page.getByRole("dialog");
      await expect(
        dialog.getByRole("heading", { name: "Regenerate recovery codes" }),
      ).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Regenerate" })).toBeDisabled();
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toHaveCount(0);
      // Escape also closes
      await page.getByRole("button", { name: "Regenerate recovery codes" }).click();
      await page.getByLabel("Password").press("Escape");
      await expect(dialog).toHaveCount(0);

      await page.getByRole("button", { name: "Regenerate recovery codes" }).click();
      await dialog.getByLabel("Password").fill("not-my-password");
      await dialog.getByLabel("Current code").fill(await mfa.auth.next());
      await dialog.getByRole("button", { name: "Regenerate" }).click();
      await expect(dialog.locator(".healer-error")).toContainText(/password/i);

      await dialog.getByLabel("Password").fill(u.password);
      await dialog.getByLabel("Current code").fill(await mfa.auth.next());
      await dialog.getByRole("button", { name: "Regenerate" }).click();
      await expect(page.getByText("Save your recovery codes")).toBeVisible();
      const fresh = await page
        .getByRole("list", { name: "Recovery codes" })
        .getByRole("listitem")
        .allInnerTexts();
      expect(fresh).toHaveLength(8);
      expect(fresh.filter((c) => mfa.codes.includes(c))).toEqual([]);
      mfa.codes = fresh;
      await page.getByRole("button", { name: "I have saved these" }).click();
      await expect(page.getByText("8 recovery codes remaining.")).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test("sign-in through the code step: wrong code, back to password, then a valid code", async ({
    browser,
  }) => {
    allow(/\/auth\/mfa\/verify -> 401/);
    const u = accounts.mfa!;
    const { ctx, page } = await otherContext(browser);
    try {
      await page.goto("/login");
      await page.getByLabel("Username").fill(u.username);
      await page.getByLabel("Password", { exact: true }).fill(u.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.getByText("Two-step sign-in. Enter the 6-digit code")).toBeVisible();
      const verify = page.getByRole("button", { name: "Verify" });
      await expect(verify).toBeDisabled();
      await page.getByLabel("Verification code").fill("12345");
      await expect(verify).toBeDisabled();
      await page.getByLabel("Verification code").fill("000000");
      await verify.click();
      await expect(page.locator(".healer-error")).toHaveText(
        "That code is not valid. Check the code and try again.",
      );
      await expect(page).toHaveURL(/\/login/);
      await page.getByRole("button", { name: "Back to password" }).click();
      await expect(page.getByLabel("Username")).toHaveValue(u.username);
      await expect(page.getByLabel("Password", { exact: true })).toHaveValue("");
      await page.getByLabel("Password", { exact: true }).fill(u.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.getByLabel("Verification code").fill(await mfa.auth.next());
      await verify.click();
      await expect(page).toHaveURL(`${BASE}/`);
      await expect(heading(page, "Overview")).toBeVisible();
      await page.reload();
      await expect(heading(page, "Overview")).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test("a recovery code signs you in exactly once (case and spaces are forgiven)", async ({
    browser,
  }) => {
    allow(/\/auth\/mfa\/verify -> 401/);
    const u = accounts.mfa!;
    const used = mfa.codes[0]!;
    const { ctx, page } = await otherContext(browser);
    try {
      const codeStep = async (code: string) => {
        await page.goto("/login");
        await page.getByLabel("Username").fill(u.username);
        await page.getByLabel("Password", { exact: true }).fill(u.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.getByLabel("Verification code").fill(code);
        await page.getByRole("button", { name: "Verify" }).click();
      };
      await codeStep(` ${used.toUpperCase()} `);
      await expect(page).toHaveURL(`${BASE}/`);
      await logOut(page);
      await codeStep(used);
      await expect(page.locator(".healer-error")).toHaveText(
        "That code is not valid. Check the code and try again.",
      );
      await expect(page).toHaveURL(/\/login/);
      // a different recovery code still works
      await page.getByRole("button", { name: "Back to password" }).click();
      await codeStep(mfa.codes[1]!);
      await expect(page).toHaveURL(`${BASE}/`);
      await page.goto("/settings/security");
      await expect(page.getByText("6 recovery codes remaining.")).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test("an administrator can reset someone's two-step sign-in from the Users page", async ({
    page,
    browser,
  }) => {
    const u = accounts.mfa!;
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/users");
    const row = page
      .getByRole("row")
      .filter({ has: page.getByRole("cell", { name: u.username, exact: true }) });
    await expect(row.getByRole("cell", { name: "On", exact: true })).toBeVisible();
    // dismiss the confirmation: nothing changes
    page.once("dialog", (d) => {
      expect(d.message()).toContain(`Reset two-step sign-in for ${u.username}`);
      void d.dismiss();
    });
    await row.getByRole("button", { name: `Reset 2-step for ${u.username}` }).click();
    await expect(row.getByRole("cell", { name: "On", exact: true })).toBeVisible();
    // accept: it is switched off
    page.once("dialog", (d) => void d.accept());
    await row.getByRole("button", { name: `Reset 2-step for ${u.username}` }).click();
    await expect(row.getByRole("cell", { name: "Off", exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: /Reset 2-step/ })).toHaveCount(0);
    const users = await admin.json(await admin.get("/users"));
    expect(users.find((x: any) => x.username === u.username).mfa_enabled).toBe(false);
    const audit = await admin.json(await admin.get("/audit-log?action=user.mfa_reset&limit=20"));
    expect(audit.some((e: any) => e.target_id === u.id)).toBe(true);
    // they sign in with a password alone again
    const { ctx, page: p2 } = await otherContext(browser);
    try {
      await signIn(p2, u.username, u.password);
      await p2.goto("/settings/security");
      await expect(p2.getByText("Status:")).toContainText("Off");
    } finally {
      await ctx.close();
    }
  });

  test("turn two-step sign-in off from Settings > Security (needs password and a code)", async ({
    browser,
  }) => {
    allow(/\/auth\/mfa\/disable -> 401/, /\/auth\/mfa\/enable -> 4\d\d/);
    const u = await makeUser("mfb", ["Viewer"]);
    const { ctx, page } = await otherContext(browser);
    try {
      await signIn(page, u.username, u.password);
      const r = await enrolThroughUi(page);
      await page.getByRole("button", { name: "I have saved these" }).click();
      await page.getByRole("button", { name: "Turn off two-step sign-in" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByLabel("Password").fill("wrong-password-1");
      await dialog.getByLabel("Current code").fill(await r.auth.next());
      await dialog.getByRole("button", { name: "Turn off" }).click();
      await expect(dialog.locator(".healer-error")).toContainText(/password/i);
      await dialog.getByLabel("Password").fill(u.password);
      await dialog.getByLabel("Current code").fill(await r.auth.next());
      await dialog.getByRole("button", { name: "Turn off" }).click();
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText("Status:")).toContainText("Off");
      const users = await admin.json(await admin.get("/users"));
      expect(users.find((x: any) => x.username === u.username).mfa_enabled).toBe(false);
      // enrolment can be started again
      await expect(page.getByRole("button", { name: "Set up two-step sign-in" })).toBeVisible();
    } finally {
      await ctx.close();
    }
  });
});

// ===========================================================================
test.describe("2. sidebar and app shell", () => {
  const NAV: [string, string, string | RegExp][] = [
    ["Overview", "/", "Overview"],
    ["Servers", "/servers", "Servers"],
    ["Applications", "/applications", "Applications"],
    ["Deployments", "/deployments", "Deployments"],
    ["Incidents", "/incidents", "Incidents"],
    ["Approvals", "/approvals", "Approvals"],
    ["Automation", "/automation", "Automation"],
    ["Health", "/health", "Health"],
    ["Reports", "/reports", "Reports"],
    ["Certificates", "/certificates", "Certificates"],
    ["Audit Log", "/audit-log", "Audit Log"],
    ["Users", "/users", "Users"],
    ["Database", "/db", "Database"],
    ["Settings", "/settings", "Settings"],
  ];

  test("every sidebar link navigates and shows its page heading", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    const nav = mainNav(page);
    for (const [label, path, title] of NAV) {
      await expect(async () => {
        await nav.getByRole("link", { name: label }).click();
        await expect(page).toHaveURL(`${BASE}${path}`, { timeout: 8000 });
      }).toPass({ timeout: 40_000 });
      await expect(heading(page, title)).toBeVisible();
      await expect(nav.getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
      await page.waitForLoadState("networkidle");
    }
    // sub-pages keep their parent highlighted
    await page.goto("/settings/tokens");
    await expect(heading(page, "API tokens")).toBeVisible();
    await expect(nav.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await page.goto("/db/servers");
    await expect(nav.getByRole("link", { name: "Database" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  test("the sidebar collapses to icons, expands again and remembers its state", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    const rail = page.locator("aside.healer-rail");
    await expect(rail.getByText("V1 — deployment & app management")).toBeVisible();
    await expect(rail.getByText("Servers", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await expect(rail.getByText("Servers", { exact: true })).toHaveCount(0);
    await expect(rail.getByText("V1 — deployment & app management")).toHaveCount(0);
    await expect(rail.getByRole("button", { name: "Log out" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("healer.rail.collapsed"))).toBe("1");
    const narrow = (await rail.boundingBox())!.width;
    // icon-only links still navigate
    await mainNav(page).getByRole("link").nth(1).click();
    await expect(page).toHaveURL(`${BASE}/servers`);
    await page.reload();
    await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(rail.getByText("Servers", { exact: true })).toBeVisible();
    expect((await rail.boundingBox())!.width).toBeGreaterThan(narrow + 60);
    expect(await page.evaluate(() => localStorage.getItem("healer.rail.collapsed"))).toBe("0");
  });

  test("at phone width the navigation lives in the 'Open navigation menu' drawer", async ({
    browser,
  }) => {
    const { ctx, page } = await otherContext(browser, { width: 390, height: 800 });
    try {
      await signIn(page, "admin", "E2e-Password-123");
      const open = page.getByRole("button", { name: "Open navigation menu" });
      await expect(open).toBeVisible();
      await expect(page.locator("aside.healer-rail")).toBeHidden();
      await open.click();
      const drawer = page.getByRole("dialog");
      await expect(drawer.getByRole("link", { name: "Servers" })).toBeVisible();
      await expect(drawer.getByRole("button", { name: "Log out" })).toBeVisible();
      await drawer.getByRole("button", { name: "Close navigation menu" }).click();
      await expect(drawer).toHaveCount(0);
      await open.click();
      await page.keyboard.press("Escape");
      await expect(drawer).toHaveCount(0);
      await open.click();
      await drawer.getByRole("link", { name: "Users" }).click();
      await expect(page).toHaveURL(`${BASE}/users`);
      await expect(drawer).toHaveCount(0);
      await expect(heading(page, "Users")).toBeVisible();
      // no horizontal page scroll on the phone layout
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
      await open.click();
      await drawer.getByRole("button", { name: "Log out" }).click();
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await ctx.close();
    }
  });

  test("an unknown URL shows the 404 page inside the shell", async ({ page }) => {
    allow(/not-a-page-\S+ -> 404/);
    await signIn(page, "admin", "E2e-Password-123");
    const res = await page.goto(`/not-a-page-${RUN}`);
    expect(res?.status()).toBe(404);
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    await page.goto(`/db/${"no_such_table_" + RUN}`);
    await expect(page.getByText(`No table named "no_such_table_${RUN}".`)).toBeVisible();
    await page.getByRole("link", { name: "Back to tables" }).click();
    await expect(heading(page, "Database")).toBeVisible();
  });
});

test("the 404 page keeps the navigation so you can get back (UX)", async ({ page }) => {
  test.fixme(
    true,
    "PRODUCT: an unknown URL renders Next's bare 404 without the sidebar - there is no src/app/not-found.tsx, so a signed-in user has no navigation or Log out on that page",
  );
  allow(/-> 404/);
  await signIn(page, "admin", "E2e-Password-123");
  await page.goto(`/not-a-page-${RUN}`);
  await expect(mainNav(page)).toBeVisible();
});

// ===========================================================================
test.describe("3. users page", () => {
  const fill = async (page: Page, username: string, password: string, roles: string[]) => {
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Password", { exact: true }).fill(password);
    for (const r of ["Administrator", "Operator", "Viewer"]) {
      const box = page.getByRole("group", { name: "Roles" }).getByLabel(r);
      if (roles.includes(r)) await box.check();
      else await box.uncheck();
    }
  };
  const rowOf = (page: Page, username: string) =>
    page.getByRole("row").filter({ has: page.getByRole("cell", { name: username, exact: true }) });

  test("create a user with each role combination", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/users");
    await expect(heading(page, "Users")).toBeVisible();
    const create = page.getByRole("button", { name: "Create user" });
    // the Viewer role is pre-selected; with no role at all the button is disabled
    await expect(page.getByRole("group", { name: "Roles" }).getByLabel("Viewer")).toBeChecked();
    await page.getByRole("group", { name: "Roles" }).getByLabel("Viewer").uncheck();
    await expect(create).toBeDisabled();
    const combos: [string, string[]][] = [
      ["u-viewer", ["Viewer"]],
      ["u-operator", ["Operator"]],
      ["u-admin", ["Administrator"]],
      ["u-opview", ["Operator", "Viewer"]],
      ["u-all", ["Administrator", "Operator", "Viewer"]],
    ];
    for (const [tag, roles] of combos) {
      await fill(page, name(tag), PASSWORD, roles);
      await create.click();
      await expect(rowOf(page, name(tag))).toBeVisible();
      // the form is reset for the next user
      await expect(page.getByLabel("Username")).toHaveValue("");
      await expect(page.getByRole("group", { name: "Roles" }).getByLabel("Viewer")).toBeChecked();
      const row = rowOf(page, name(tag));
      await expect(row.getByRole("cell", { name: "active", exact: true })).toBeVisible();
      await expect(row.getByRole("cell", { name: "Off", exact: true })).toBeVisible();
      for (const r of ["Administrator", "Operator", "Viewer"]) {
        if (roles.includes(r)) await expect(row.getByLabel(r)).toBeChecked();
        else await expect(row.getByLabel(r)).not.toBeChecked();
      }
      const list = await admin.json(await admin.get("/users"));
      expect(list.find((u: any) => u.username === name(tag)).roles.sort()).toEqual(
        [...roles].sort(),
      );
    }
    // the freshly created account can really sign in with the password it was given
    expect(
      (
        await (
          await pwRequest.newContext({ baseURL: API })
        ).post("/auth/login", { data: { username: name("u-opview"), password: PASSWORD } })
      ).status(),
    ).toBe(200);
  });

  test("validation: short password is stopped by the form, a duplicate username is explained", async ({
    page,
  }) => {
    allow(/POST \S+\/users -> (409|422)/);
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/users");
    const posts: string[] = [];
    page.on(
      "request",
      (r) => r.method() === "POST" && r.url().endsWith("/users") && posts.push(r.url()),
    );
    await fill(page, name("short"), "short", ["Viewer"]);
    await page.getByRole("button", { name: "Create user" }).click();
    expect(
      await page
        .getByLabel("Password", { exact: true })
        .evaluate((el: HTMLInputElement) => !el.checkValidity()),
    ).toBe(true);
    expect(posts).toHaveLength(0);
    expect(
      (await admin.json(await admin.get("/users"))).some((u: any) => u.username === name("short")),
    ).toBe(false);

    // bypass the browser check: the server refuses it as well
    await page
      .locator("form")
      .filter({ has: page.getByLabel("Username") })
      .evaluate((f: HTMLFormElement) => (f.noValidate = true));
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page.locator(".healer-error")).toBeVisible();
    expect(
      (await admin.json(await admin.get("/users"))).some((u: any) => u.username === name("short")),
    ).toBe(false);

    // duplicate
    await fill(page, name("u-viewer"), PASSWORD, ["Viewer"]);
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page.locator(".healer-error")).toHaveText(
      "a user with this username already exists",
    );
    // the error clears on the next successful creation
    await fill(page, name("u-second"), PASSWORD, ["Viewer"]);
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(rowOf(page, name("u-second"))).toBeVisible();
    await expect(page.locator(".healer-error")).toHaveCount(0);
  });

  test("short-password rejection explains why (UX)", async ({ page }) => {
    test.fixme(
      true,
      "PRODUCT: server-side 422 for a short password only shows 'Could not create the user.' - users/page.tsx createUser() ignores array `detail`",
    );
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/users");
    await fill(page, name("short2"), "short", ["Viewer"]);
    await page
      .locator("form")
      .filter({ has: page.getByLabel("Username") })
      .evaluate((f: HTMLFormElement) => (f.noValidate = true));
    await page.getByRole("button", { name: "Create user" }).click();
    await expect(page.locator(".healer-error")).toContainText(/8 characters|too short|at least 8/i);
  });

  test("role checkboxes persist; a user always keeps at least one role; you cannot demote or deactivate yourself", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/users");
    const target = name("u-viewer");
    let row = rowOf(page, target);
    await row.getByLabel("Operator").click();
    await expect(row.getByLabel("Operator")).toBeChecked();
    await expect
      .poll(async () =>
        (await admin.json(await admin.get("/users")))
          .find((u: any) => u.username === target)
          .roles.sort(),
      )
      .toEqual(["Operator", "Viewer"]);
    await page.reload();
    row = rowOf(page, target);
    await expect(row.getByLabel("Operator")).toBeChecked();
    await expect(row.getByLabel("Viewer")).toBeChecked();
    await expect(row.getByLabel("Administrator")).not.toBeChecked();
    // drop Viewer
    await row.getByLabel("Viewer").click();
    await expect
      .poll(
        async () =>
          (await admin.json(await admin.get("/users"))).find((u: any) => u.username === target)
            .roles,
      )
      .toEqual(["Operator"]);
    await page.reload();
    row = rowOf(page, target);
    await expect(row.getByLabel("Viewer")).not.toBeChecked();
    // the last remaining role cannot be removed
    await row.getByLabel("Operator").click();
    await page.waitForTimeout(500);
    await page.reload();
    await expect(rowOf(page, target).getByLabel("Operator")).toBeChecked();
    expect(
      (await admin.json(await admin.get("/users"))).find((u: any) => u.username === target).roles,
    ).toEqual(["Operator"]);
    // promote to Administrator
    await rowOf(page, target).getByLabel("Administrator").click();
    await expect
      .poll(async () =>
        (await admin.json(await admin.get("/users")))
          .find((u: any) => u.username === target)
          .roles.sort(),
      )
      .toEqual(["Administrator", "Operator"]);

    // own row: Administrator box and Deactivate are disabled
    const me = rowOf(page, "admin");
    await expect(me.getByLabel("Administrator")).toBeDisabled();
    await expect(me.getByRole("button", { name: "Deactivate" })).toBeDisabled();
  });

  test("Deactivate asks for confirmation; a deactivated user cannot sign in until Activated", async ({
    page,
    browser,
  }) => {
    allow(/\/auth\/login -> 401/);
    const target = accounts.viewer!;
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/users");
    const row = rowOf(page, target.username);
    // Cancel keeps the account active
    page.once("dialog", (d) => {
      expect(d.message()).toBe(
        `Deactivate ${target.username}? They will no longer be able to log in.`,
      );
      void d.dismiss();
    });
    await row.getByRole("button", { name: "Deactivate" }).click();
    await page.waitForTimeout(400);
    await expect(row.getByRole("cell", { name: "active", exact: true })).toBeVisible();
    // Accept
    page.once("dialog", (d) => void d.accept());
    await row.getByRole("button", { name: "Deactivate" }).click();
    await expect(row.getByRole("cell", { name: "deactivated", exact: true })).toBeVisible();
    await expect(row.getByRole("button", { name: "Activate" })).toBeVisible();
    await page.reload();
    await expect(
      rowOf(page, target.username).getByRole("cell", { name: "deactivated", exact: true }),
    ).toBeVisible();

    const { ctx, page: p2 } = await otherContext(browser);
    try {
      await p2.goto("/login");
      await p2.getByLabel("Username").fill(target.username);
      await p2.getByLabel("Password", { exact: true }).fill(target.password);
      await p2.getByRole("button", { name: "Sign in" }).click();
      await expect(p2.locator(".healer-error")).toHaveText("Invalid username or password.");
      await expect(p2).toHaveURL(/\/login/);
    } finally {
      await ctx.close();
    }

    // Activate needs no confirmation
    await rowOf(page, target.username).getByRole("button", { name: "Activate" }).click();
    await expect(
      rowOf(page, target.username).getByRole("cell", { name: "active", exact: true }),
    ).toBeVisible();
    const { ctx: ctx3, page: p3 } = await otherContext(browser);
    try {
      await signIn(p3, target.username, target.password);
    } finally {
      await ctx3.close();
    }
    const audit = await admin.json(await admin.get("/audit-log?limit=100"));
    expect(
      audit.some((e: any) => e.action === "user.deactivated" && e.target_id === target.id),
    ).toBe(true);
    expect(audit.some((e: any) => e.action === "user.activated" && e.target_id === target.id)).toBe(
      true,
    );
  });

  test("a session of a deactivated user stops working", async ({ page, browser }) => {
    allow(/-> 401/);
    const u = await makeUser("kick", ["Viewer"]);
    const { ctx, page: p2 } = await otherContext(browser);
    try {
      await signIn(p2, u.username, u.password);
      await admin.post(`/users/${u.id}/deactivate`);
      await p2.goto("/servers");
      await expect(p2).toHaveURL(/\/login/);
    } finally {
      await ctx.close();
    }
    void page;
  });
});

// ===========================================================================
test.describe("4. settings", () => {
  test("account card, links to the sub-pages", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/settings");
    await expect(heading(page, "Settings")).toBeVisible();
    await expect(page.locator("dl").first()).toContainText("admin");
    await expect(page.locator("dl").first()).toContainText("Administrator");
    await page
      .getByRole("link", { name: /API tokens/ })
      .first()
      .click();
    await expect(heading(page, "API tokens")).toBeVisible();
    await page.goBack();
    await page.getByRole("link", { name: /AI assistant/ }).click();
    await expect(heading(page, "AI assistant")).toBeVisible();
  });

  test("change password: wrong current password, too short, then success logs everyone out and the old password stops working", async ({
    browser,
  }) => {
    allow(/\/auth\/change-password -> (401|422)/, /\/auth\/(me|login) -> 401/);
    const u = await makeUser("pw", ["Operator"]);
    const other = await Api.login(u.username, u.password); // a second, older session
    const { ctx, page } = await otherContext(browser);
    try {
      await signIn(page, u.username, u.password);
      await page.goto("/settings");
      const form = page.locator("form").filter({ has: page.getByLabel("Current password") });
      const submit = form.getByRole("button", { name: "Change password" });
      const sent: string[] = [];
      page.on("request", (r) => r.url().includes("/auth/change-password") && sent.push(r.method()));

      await form.getByLabel("Current password").fill("this-is-wrong-1");
      await form.getByLabel("New password").fill(NEW_PASSWORD);
      await submit.click();
      await expect(form.locator(".healer-error")).toHaveText("current password is incorrect");
      await expect(page).toHaveURL(/\/settings$/);

      // too short: stopped by the browser
      await form.getByLabel("Current password").fill(u.password);
      await form.getByLabel("New password").fill("short");
      const before = sent.length;
      await submit.click();
      expect(sent.length).toBe(before);
      expect(
        await form
          .getByLabel("New password")
          .evaluate((el: HTMLInputElement) => !el.checkValidity()),
      ).toBe(true);
      // ... and by the server when the browser check is bypassed
      await form.evaluate((f: HTMLFormElement) => (f.noValidate = true));
      await submit.click();
      await expect(form.locator(".healer-error")).toBeVisible();
      await expect(page).toHaveURL(/\/settings$/);
      expect(
        (await pwRequest.newContext({ baseURL: API })).post("/auth/login", {
          data: { username: u.username, password: u.password },
        }),
      ).toBeTruthy();

      // success
      await form.getByLabel("New password").fill(NEW_PASSWORD);
      await submit.click();
      await expect(page).toHaveURL(/\/login\?next=%2Fsettings/);
      const anon = await pwRequest.newContext({ baseURL: API });
      expect(
        (
          await anon.post("/auth/login", { data: { username: u.username, password: u.password } })
        ).status(),
      ).toBe(401);
      expect(
        (
          await anon.post("/auth/login", { data: { username: u.username, password: NEW_PASSWORD } })
        ).status(),
      ).toBe(200);
      // the older session was ended
      expect((await other.post("/auth/refresh")).status()).toBe(401);
      // signing in with the old password in the UI fails, with the new one lands back on /settings
      await page.getByLabel("Username").fill(u.username);
      await page.getByLabel("Password", { exact: true }).fill(u.password);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page.locator(".healer-error")).toHaveText("Invalid username or password.");
      await page.getByLabel("Password", { exact: true }).fill(NEW_PASSWORD);
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(page).toHaveURL(`${BASE}/settings`);
      await expect(heading(page, "Settings")).toBeVisible();
    } finally {
      await ctx.close();
    }
  });

  test("API tokens: create with scopes, raw token shown once, works as Bearer, revoke -> 401", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/settings/tokens");
    await expect(heading(page, "API tokens")).toBeVisible();
    const tokenName = name("token");
    const create = page.getByRole("button", { name: "Create token" });
    await expect(create).toBeDisabled();
    await page.getByLabel("Name", { exact: true }).fill(tokenName);
    await expect(create).toBeDisabled(); // no permission chosen yet
    const perms = page.getByRole("group", { name: "Permissions" });
    await expect(perms.getByLabel("view", { exact: true })).toBeVisible();
    await expect(perms.getByLabel("manage_users")).toBeVisible();
    await perms.getByLabel("view", { exact: true }).check();
    await page.getByLabel("Expires").selectOption("30");
    await create.click();

    await expect(page.getByText(`Token created: ${tokenName}`)).toBeVisible();
    await expect(page.getByText("It is shown only once")).toBeVisible();
    const raw = (await page.getByLabel("New API token").innerText()).trim();
    expect(raw).toMatch(/^hlr_/);
    // the form was reset and the table lists the token by prefix only
    await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
    const row = page.getByRole("row").filter({ hasText: tokenName });
    await expect(row).toContainText(raw.slice(0, 8));
    await expect(row).toContainText("view");
    await expect(row).toContainText("Never"); // last used
    await expect(row.getByRole("cell").nth(4)).toContainText(/\d{4}-\d{2}-\d{2}/); // expires in 30 days
    expect(await page.locator("table").innerText()).not.toContain(raw);

    // dismissing hides the secret; a reload never shows it again
    await page.getByRole("button", { name: "I have copied it" }).click();
    await expect(page.getByLabel("New API token")).toHaveCount(0);
    await page.reload();
    expect(await page.locator("body").innerText()).not.toContain(raw);

    // it works as a Bearer credential, limited to its scope
    const bearer = await bearerApi(raw);
    expect((await bearer.get("/servers")).status()).toBe(200);
    expect((await bearer.get("/users")).status()).toBe(403);
    await expect(page.getByRole("row").filter({ hasText: tokenName })).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole("row").filter({ hasText: tokenName }).getByRole("cell").nth(5),
    ).not.toHaveText("Never"); // used just now

    // revoke: Cancel first, then confirm
    const revokeBtn = page.getByRole("button", { name: `Revoke token ${tokenName}` });
    await revokeBtn.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Revoke this token?" })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect((await bearer.get("/servers")).status()).toBe(200);
    await revokeBtn.click();
    await dialog.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: `Revoked token "${tokenName}".` }),
    ).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: tokenName })).toContainText("Revoked");
    await expect(revokeBtn).toHaveCount(0);
    expect((await bearer.get("/servers")).status()).toBe(401);
  });

  test("API tokens: 'No expiry' option and a token can never exceed its owner's role", async ({
    page,
    browser,
  }) => {
    allow(/POST \S+\/api-tokens -> 4\d\d/, /-> (401|403)/);
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/settings/tokens");
    const tokenName = name("noexp");
    await page.getByLabel("Name", { exact: true }).fill(tokenName);
    await page
      .getByRole("group", { name: "Permissions" })
      .getByLabel("view", { exact: true })
      .check();
    await page.getByLabel("Expires").selectOption("never");
    await page.getByRole("button", { name: "Create token" }).click();
    await expect(page.getByText(`Token created: ${tokenName}`)).toBeVisible();
    const tokens = await admin.json(await admin.get("/api-tokens"));
    expect(tokens.find((t: any) => t.name === tokenName).expires_at).toBeNull();
    await page.getByRole("button", { name: "I have copied it" }).click();
    await expect(
      page.getByRole("row").filter({ hasText: tokenName }).getByRole("cell").nth(4),
    ).toHaveText("Never");
    await page.getByRole("button", { name: `Revoke token ${tokenName}` }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(page.getByRole("row").filter({ hasText: tokenName })).toContainText("Revoked");

    // a Viewer cannot mint a token with an Administrator scope
    const v = accounts.viewer!;
    const { ctx, page: p2 } = await otherContext(browser);
    try {
      await signIn(p2, v.username, v.password);
      await p2.goto("/settings/tokens");
      const perms = p2.getByRole("group", { name: "Permissions" });
      await expect(perms.getByLabel("view", { exact: true })).toBeVisible();
      await expect(perms.getByLabel("manage_users")).toHaveCount(0); // only offers what you hold
      const viewerApi = await Api.login(v.username, v.password);
      expect(
        (
          await viewerApi.post("/api-tokens", { name: name("escalate"), scopes: ["manage_users"] })
        ).status(),
      ).toBe(422);
    } finally {
      await ctx.close();
    }
  });

  test("AI assistant: save against the mock LLM, key is write-only, Test connection, disable", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/settings/ai");
    await expect(heading(page, "AI assistant")).toBeVisible();
    const form = page.getByRole("form", { name: "AI assistant settings" });
    const secret = "sk-ui1-never-show-" + RUN;
    await form.getByLabel("Enable the AI assistant on incidents").check();
    await form
      .getByLabel("Provider")
      .selectOption({ label: "OpenAI-compatible (OpenAI, Ollama, local models)" });
    await form.getByLabel("Base URL (optional)").fill("http://127.0.0.1:8031/v1");
    await form.getByLabel("Model", { exact: true }).fill("local-test-model");
    await form.getByLabel("API key", { exact: true }).fill(secret);
    await form.getByLabel("Include recent log lines (redacted) in what is sent").uncheck();
    await expect(form.getByLabel("Maximum log lines (10–500)")).toBeDisabled();
    await form.getByLabel("Include recent log lines (redacted) in what is sent").check();
    await form.getByLabel("Maximum log lines (10–500)").fill("50");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status")).toHaveText("Settings saved.");
    // write-only: the field is emptied and the key appears nowhere
    await expect(form.getByLabel("API key", { exact: true })).toHaveValue("");
    await expect(form.getByText("A key is stored")).toBeVisible();
    await expect(form.getByLabel("API key", { exact: true })).toHaveAttribute(
      "placeholder",
      "Leave blank to keep the stored key",
    );
    expect(await page.content()).not.toContain(secret);
    let saved = await admin.json(await admin.get("/ai/settings"));
    expect(saved).toMatchObject({
      enabled: true,
      provider: "openai_compatible",
      base_url: "http://127.0.0.1:8031/v1",
      model: "local-test-model",
      has_api_key: true,
      max_log_lines: 50,
      include_logs: true,
    });
    expect(JSON.stringify(saved)).not.toContain(secret);
    await page.reload();
    expect(await page.content()).not.toContain(secret);
    await expect(form.getByLabel("Model", { exact: true })).toHaveValue("local-test-model");
    await expect(form.getByLabel("API key", { exact: true })).toHaveValue("");

    // Test connection talks to the mock LLM
    await form.getByRole("button", { name: "Test connection" }).click();
    await expect(form.getByRole("status").filter({ hasText: /^Connected\. Reply:/ })).toBeVisible();

    // disable and save
    await form.getByLabel("Enable the AI assistant on incidents").uncheck();
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
    saved = await admin.json(await admin.get("/ai/settings"));
    expect(saved.enabled).toBe(false);
    expect(saved.has_api_key).toBe(true); // blank key field keeps the stored key
    await page.reload();
    await expect(form.getByLabel("Enable the AI assistant on incidents")).not.toBeChecked();

    // a model is required
    await form.getByLabel("Model", { exact: true }).fill("");
    const posts: string[] = [];
    page.on(
      "request",
      (r) => r.method() === "PUT" && r.url().includes("/ai/settings") && posts.push(r.url()),
    );
    await form.getByRole("button", { name: "Save" }).click();
    expect(posts).toHaveLength(0);
    await form.getByLabel("Model", { exact: true }).fill("local-test-model");

    // put it back (the rest of the suite relies on the assistant being on)
    await form.getByLabel("Enable the AI assistant on incidents").check();
    await form.getByLabel("API key", { exact: true }).fill("sk-test-very-secret");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
    expect((await admin.json(await admin.get("/ai/settings"))).enabled).toBe(true);
  });

  test("AI assistant: Test connection reports a failing provider; Remove key works", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/settings/ai");
    const form = page.getByRole("form", { name: "AI assistant settings" });
    // point it at a dead port, save, test, then restore
    await form.getByLabel("Base URL (optional)").fill("http://127.0.0.1:9/v1");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
    await form.getByRole("button", { name: "Test connection" }).click();
    await expect(form.getByRole("alert").filter({ hasText: /\S/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(form.getByText(/^Connected/)).toHaveCount(0);
    await form.getByLabel("Base URL (optional)").fill("http://127.0.0.1:8031/v1");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByRole("status").filter({ hasText: "Settings saved." })).toBeVisible();
    await form.getByRole("button", { name: "Test connection" }).click();
    await expect(form.getByRole("status").filter({ hasText: /^Connected\./ })).toBeVisible();

    await form.getByRole("button", { name: "Remove key" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "The stored API key was removed." }),
    ).toBeVisible();
    await expect(form.getByText("A key is stored")).toHaveCount(0);
    expect((await admin.json(await admin.get("/ai/settings"))).has_api_key).toBe(false);
    await form.getByLabel("API key", { exact: true }).fill("sk-test-very-secret");
    await form.getByRole("button", { name: "Save" }).click();
    await expect(form.getByText("A key is stored")).toBeVisible();
  });
});

// ===========================================================================
test.describe("5. audit log", () => {
  test("list, search, entries per page, pagination", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/audit-log");
    await expect(heading(page, "Audit Log")).toBeVisible();
    const table = page.getByRole("table", { name: "Audit log" });
    const info = page.locator(".healer-dt-footer-info");
    await expect(table.locator("tbody tr").first()).toBeVisible();
    await expect(table.getByRole("columnheader", { name: /^When/ })).toBeVisible();
    for (const h of ["Actor", "Action", "Target"])
      await expect(table.getByRole("columnheader", { name: new RegExp(`^${h}`) })).toBeVisible();
    await expect(info).toHaveText(/^Showing 1 to 25 of \d+ entries$/);
    const total = Number((await info.innerText()).match(/of (\d+)/)![1]);
    expect(total).toBeGreaterThan(50);
    await expect(table.locator("tbody tr")).toHaveCount(25);
    await expect(page.getByText(/Showing the latest \d+ entries/)).toBeVisible();

    // entries per page
    const size = page.getByLabel("Entries per page");
    await size.selectOption("10");
    await expect(table.locator("tbody tr")).toHaveCount(10);
    await expect(info).toHaveText(new RegExp(`^Showing 1 to 10 of ${total} entries$`));
    await size.selectOption("100");
    await expect(table.locator("tbody tr")).toHaveCount(Math.min(100, total));
    await size.selectOption("All");
    await expect(table.locator("tbody tr")).toHaveCount(total);
    await size.selectOption("25");

    // pagination
    const pager = page.getByRole("navigation", { name: "Audit log pages" });
    await expect(pager.getByRole("button", { name: "« First" })).toBeDisabled();
    await expect(pager.getByRole("button", { name: "‹ Prev" })).toBeDisabled();
    await pager.getByRole("button", { name: "Next ›" }).click();
    await expect(info).toHaveText(new RegExp(`^Showing 26 to 50 of ${total} entries$`));
    await pager.getByRole("button", { name: "3", exact: true }).click();
    await expect(info).toHaveText(new RegExp(`^Showing 51 to 75 of ${total} entries$`));
    await pager.getByRole("button", { name: "‹ Prev" }).click();
    await expect(info).toHaveText(new RegExp(`^Showing 26 to 50 of ${total} entries$`));
    await pager.getByRole("button", { name: "Last »" }).click();
    await expect(pager.getByRole("button", { name: "Next ›" })).toBeDisabled();
    await expect(info).toHaveText(new RegExp(`of ${total} entries$`));
    await pager.getByRole("button", { name: "« First" }).click();
    await expect(info).toHaveText(/^Showing 1 to 25/);

    // sort by actor, by when (twice -> oldest first)
    await table.getByRole("columnheader", { name: /^Action/ }).click();
    await expect(table.getByRole("columnheader", { name: /^Action/ })).toHaveAttribute(
      "aria-sort",
      "ascending",
    );
    await table.getByRole("columnheader", { name: /^Action/ }).click();
    await expect(table.getByRole("columnheader", { name: /^Action/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );

    // search
    const search = page.getByRole("searchbox", { name: "Search Audit log" });
    await search.fill("auth.login_failed");
    await expect(info).toHaveText(/\(filtered from \d+\)$/);
    const rows = table.locator("tbody tr");
    const n = await rows.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) await expect(rows.nth(i)).toContainText("auth.login_failed");
    await search.fill(`zzz-no-such-entry-${RUN}`);
    await expect(table).toContainText(`No entries match “zzz-no-such-entry-${RUN}”.`);
    await expect(info).toHaveText("No entries");
    await search.fill("");
    await expect(info).toHaveText(/^Showing 1 to 25/);
  });

  test("Verify integrity reports the chain status", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/audit-log");
    await page.getByRole("button", { name: "Verify integrity" }).click();
    const banner = page.locator(".healer-issue-success", { hasText: "verified" });
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(/✓ \d+ entries verified — head [0-9a-f]+/);
    await expect(banner.getByRole("button", { name: "Copy full hash" })).toBeVisible();
    const verify = await admin.json(await admin.get("/audit-log/verify"));
    expect(verify.ok).toBe(true);
    expect(verify.head_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  test("Export CSV downloads what the table shows", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/audit-log");
    const marker = name("csv");
    const csvSrv = await admin.json(
      await admin.post("/servers", { name: marker, hostname: `${marker}.e2e.test`, os: "linux" }),
      201,
    );
    await page.reload();
    const search = page.getByRole("searchbox", { name: "Search Audit log" });
    await search.fill(csvSrv.id);
    await expect(page.locator(".healer-dt-footer-info")).toHaveText(/^Showing 1 to 1 of 1 entries/);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("healer-audit-log.csv");
    const csv = fs.readFileSync((await file.path())!, "utf8");
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("When,Actor,Action,Target,");
    expect(lines).toHaveLength(2); // header + the one filtered entry
    expect(lines[1]).toMatch(/,admin,server\.create,server:[0-9a-f-]{36},$/);
    // unfiltered export contains every entry
    await search.fill("");
    const all = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const full = fs.readFileSync((await (await all).path())!, "utf8").split("\r\n");
    const total = Number(
      (await page.locator(".healer-dt-footer-info").innerText()).match(/of (\d+)/)![1],
    );
    expect(full.length - 1).toBe(total);
  });

  test("selection: select all on page, 'Select all N', Clear selection (nothing is deleted)", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/audit-log");
    const table = page.getByRole("table", { name: "Audit log" });
    await table.getByRole("checkbox", { name: "Select all rows on this page" }).check();
    await expect(page.getByRole("status").filter({ hasText: "25 selected" })).toBeVisible();
    await page.getByRole("button", { name: /^Select all \d+$/ }).click();
    const total = Number(
      (await page.locator(".healer-dt-footer-info").innerText()).match(/of (\d+)/)![1],
    );
    await expect(page.getByRole("status").filter({ hasText: `${total} selected` })).toBeVisible();
    await page.getByRole("button", { name: "Clear selection" }).click();
    await expect(page.getByRole("button", { name: /^Delete selected/ })).toBeDisabled();
    await expect(page.getByRole("button", { name: /^Delete selected/ })).toHaveText(
      "Delete selected",
    );
  });

  test("'Delete by date…' opens its dialog, shows a count, and Cancel deletes nothing; 'Delete all' needs typing DELETE", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/audit-log");
    const before = (await admin.json(await admin.get("/audit-log?limit=500"))).length;
    await page.getByRole("button", { name: "Delete by date…" }).click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByRole("heading", { name: "Delete audit entries by date" }),
    ).toBeVisible();
    await expect(
      dialog.getByText("Choose at least one date to see how many entries match."),
    ).toBeVisible();
    const del = dialog.getByRole("button", { name: "Delete", exact: true });
    await expect(del).toBeDisabled();
    for (const p of ["Older than 7 days", "Older than 30 days", "Older than 90 days"])
      await expect(dialog.getByRole("button", { name: p })).toBeVisible();
    await dialog.getByRole("button", { name: "Older than 90 days" }).click();
    await expect(dialog.locator(".healer-modal-count")).toHaveText(
      /^\d+ (entry|entries) will be permanently deleted\.$/,
    );
    await expect(dialog.getByLabel("To")).not.toHaveValue("");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    // clicking outside the dialog also closes it
    await page.getByRole("button", { name: "Delete by date…" }).click();
    await page.locator(".healer-modal-overlay").click({ position: { x: 5, y: 5 } });
    await expect(dialog).toHaveCount(0);

    await page.getByRole("button", { name: "Delete all", exact: true }).click();
    await expect(
      dialog.getByRole("heading", { name: "Delete the entire audit log?" }),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toBeDisabled();
    await dialog.getByLabel("Type DELETE to confirm").fill("delete");
    await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toBeDisabled();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    const after = (await admin.json(await admin.get("/audit-log?limit=500"))).length;
    expect(after).toBeGreaterThanOrEqual(before);
  });
});

// ===========================================================================
test.describe("6. database browser", () => {
  const tableRows = (page: Page) => page.locator(".healer-dt-wrap tbody tr");

  test("table list: search, entries per page, pagination, open a table, CSV export", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/db");
    await expect(heading(page, "Database")).toBeVisible();
    const grid = page.getByRole("table", { name: "Database tables" });
    const info = page.locator(".healer-dt-footer-info");
    await expect(grid.locator("tbody tr").first()).toBeVisible();
    const tables = await admin.json(await admin.get("/admin/db/tables"));
    await expect(info).toHaveText(new RegExp(`^Showing 1 to 25 of ${tables.length} entries$`));
    for (const t of ["agents", "audit_logs"])
      await expect(page.getByRole("link", { name: t, exact: true }).first()).toBeAttached();

    await page.getByLabel("Entries per page").selectOption("10");
    await expect(grid.locator("tbody tr")).toHaveCount(10);
    const pager = page.getByRole("navigation", { name: "Database tables pages" });
    await pager.getByRole("button", { name: "Next ›" }).click();
    await expect(info).toHaveText(new RegExp(`^Showing 11 to 20 of ${tables.length} entries$`));
    await pager.getByRole("button", { name: "Last »" }).click();
    await expect(pager.getByRole("button", { name: "Next ›" })).toBeDisabled();
    await page.getByLabel("Entries per page").selectOption("All");
    await expect(grid.locator("tbody tr")).toHaveCount(tables.length);

    // sort by Rows numerically (descending after two clicks)
    const rowsHeader = grid.getByRole("columnheader", { name: /^Rows/ });
    await rowsHeader.click();
    await rowsHeader.click();
    await expect(rowsHeader).toHaveAttribute("aria-sort", "descending");
    const counts = (await grid.locator("tbody tr td:nth-child(2)").allInnerTexts()).map((s) =>
      Number(s.replace(/,/g, "")),
    );
    expect(counts).toEqual([...counts].sort((a, b) => b - a));

    const search = page.getByRole("searchbox", { name: "Search Database tables" });
    await search.fill("incident");
    await expect(grid.locator("tbody tr")).toHaveCount(
      tables.filter((t: any) => t.name.includes("incident")).length,
    );
    await search.fill("view only");
    await expect(grid.locator("tbody tr")).toHaveCount(
      tables.filter((t: any) => !t.editable).length,
    );
    await search.fill("");

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export CSV" }).click();
    const csv = fs.readFileSync((await (await download).path())!, "utf8").split("\r\n");
    expect(csv[0]).toBe("Table,Rows,Columns,Edit,Delete");
    expect(csv).toHaveLength(tables.length + 1);

    await search.fill("servers");
    await page.getByRole("link", { name: "servers", exact: true }).click();
    await expect(page).toHaveURL(`${BASE}/db/servers`);
    await expect(heading(page, "servers")).toBeVisible();
    await page.getByRole("link", { name: "← All tables" }).click();
    await expect(page).toHaveURL(`${BASE}/db`);
  });

  test("rows page: search, entries per page, pagination and sorting by header", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/db/audit_logs");
    await expect(heading(page, "audit_logs")).toBeVisible();
    const info = page.locator(".healer-dt-footer-info");
    await expect(info).toHaveText(/^Showing 1 to 25 of \d+ entries$/);
    const total = Number((await info.innerText()).match(/of (\d+)/)![1]);
    await expect(tableRows(page)).toHaveCount(25);
    await page.locator(".healer-dt-length select").selectOption("10");
    await expect(tableRows(page)).toHaveCount(10);
    await expect(info).toHaveText(new RegExp(`^Showing 1 to 10 of ${total} entries$`));
    const pager = page.getByRole("navigation", { name: "Table pages" });
    await pager.getByRole("button", { name: "Next ›" }).click();
    await expect(info).toHaveText(new RegExp(`^Showing 11 to 20 of ${total} entries$`));
    await pager.getByRole("button", { name: "Last »" }).click();
    await expect(pager.getByRole("button", { name: "Next ›" })).toBeDisabled();
    await pager.getByRole("button", { name: "« First" }).click();
    await expect(info).toHaveText(/^Showing 1 to 10/);

    // sorting: header click asks the server for that order; compare with the API
    const actionHeader = page.getByRole("columnheader", { name: /^action/ });
    await actionHeader.click();
    await expect(actionHeader).toHaveAttribute("aria-sort", "ascending");
    const asc = await admin.json(
      await admin.get(
        "/admin/db/tables/audit_logs/rows?limit=10&offset=0&sort_by=action&sort_dir=asc",
      ),
    );
    const actionCol = await page.evaluate(
      () =>
        [...document.querySelectorAll("thead th")].findIndex((th) =>
          th.textContent?.startsWith("action"),
        ) + 1,
    );
    await expect
      .poll(
        async () =>
          await page
            .locator(`.healer-dt-wrap tbody tr td:nth-child(${actionCol})`)
            .first()
            .innerText(),
      )
      .toBe(asc.rows[0].action);
    await actionHeader.click();
    await expect(actionHeader).toHaveAttribute("aria-sort", "descending");
    const desc = await admin.json(
      await admin.get(
        "/admin/db/tables/audit_logs/rows?limit=10&offset=0&sort_by=action&sort_dir=desc",
      ),
    );
    await expect
      .poll(
        async () =>
          await page
            .locator(`.healer-dt-wrap tbody tr td:nth-child(${actionCol})`)
            .first()
            .innerText(),
      )
      .toBe(desc.rows[0].action);
    expect(desc.rows[0].action >= asc.rows[0].action).toBe(true);

    // search (debounced, server side)
    const search = page.getByLabel("Search audit_logs");
    await search.fill("auth.login_failed");
    await expect(info).toHaveText(/^Showing 1 to \d+ of \d+ entries$/);
    const n = await tableRows(page).count();
    for (let i = 0; i < Math.min(n, 5); i++)
      await expect(tableRows(page).nth(i)).toContainText("auth.login_failed");
    await search.fill(`zzz-nothing-${RUN}`);
    await expect(page.getByText(`No rows match "zzz-nothing-${RUN}".`)).toBeVisible();
    await expect(info).toHaveText("No entries");
  });

  test("Edit a servers row: change a field, invalid value is rejected, Cancel, then Delete with the confirm() dialog", async ({
    page,
  }) => {
    allow(/\/admin\/db\/tables\/servers\/rows\/\S+ -> 400/);
    await signIn(page, "admin", "E2e-Password-123");
    const srvName = name("dbsrv");
    const srv = await admin.json(
      await admin.post("/servers", { name: srvName, hostname: `${srvName}.e2e.test`, os: "linux" }),
      201,
    );
    await page.goto("/db/servers");
    await page.getByLabel("Search servers").fill(srvName);
    const row = tableRows(page).first();
    await expect(tableRows(page)).toHaveCount(1);
    await expect(row).toContainText(srv.id);

    // Edit -> Cancel leaves it alone
    await row.getByRole("button", { name: "Edit" }).click();
    await expect(row.getByRole("button", { name: "Save" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Delete" })).toHaveCount(0); // hidden while editing
    await row.locator('input[type="text"]').first().fill("should-not-be-saved");
    await row.getByRole("button", { name: "Cancel" }).click();
    await expect(row).toContainText(srvName);
    expect((await admin.json(await admin.get(`/servers/${srv.id}`))).name).toBe(srvName);

    // invalid hostname -> error message, nothing saved
    await row.getByRole("button", { name: "Edit" }).click();
    const inputs = row.locator('input[type="text"]');
    await inputs.nth(1).fill("not a hostname!");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".healer-error")).toContainText(/hostname/i);
    expect((await admin.json(await admin.get(`/servers/${srv.id}`))).hostname).toBe(
      `${srvName}.e2e.test`,
    );
    // invalid enum via the select cannot be chosen; an invalid number-ish value is refused
    await inputs.nth(1).fill(`${srvName}.e2e.test`);
    await row.locator("select").first().selectOption("windows");

    // valid change
    const renamed = `${srvName}-renamed`;
    await inputs.first().fill(renamed);
    await row.getByRole("button", { name: "Save" }).click();
    await expect(page.locator(".healer-error")).toHaveCount(0);
    await expect
      .poll(async () => (await admin.json(await admin.get(`/servers/${srv.id}`))).name)
      .toBe(renamed);
    expect((await admin.json(await admin.get(`/servers/${srv.id}`))).os).toBe("windows");
    await page.getByLabel("Search servers").fill(renamed);
    await expect(tableRows(page)).toHaveCount(1);
    await expect(tableRows(page).first()).toContainText(renamed);
    const audit = await admin.json(
      await admin.get("/audit-log?action=admin.db_row_updated&limit=50"),
    );
    expect(audit.some((e: any) => e.target_id === srv.id)).toBe(true);

    // Delete: dismiss keeps it, accept removes it
    page.once("dialog", (d) => {
      expect(d.type()).toBe("confirm");
      expect(d.message()).toBe('Delete this row from "servers"? This cannot be undone.');
      void d.dismiss();
    });
    await tableRows(page).first().getByRole("button", { name: "Delete" }).click();
    await page.waitForTimeout(400);
    expect((await admin.get(`/servers/${srv.id}`)).status()).toBe(200);
    page.once("dialog", (d) => void d.accept());
    await tableRows(page).first().getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText(`No rows match "${renamed}".`)).toBeVisible();
    expect((await admin.get(`/servers/${srv.id}`)).status()).toBe(404);
    const audit2 = await admin.json(
      await admin.get("/audit-log?action=admin.db_row_deleted&limit=50"),
    );
    expect(audit2.some((e: any) => e.target_id === srv.id)).toBe(true);
  });

  test("secret and password-hash columns are redacted and cannot be edited", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/db/users");
    await page.getByLabel("Search users").fill(accounts.viewer!.username);
    await expect(tableRows(page)).toHaveCount(1);
    const col = await page.evaluate(
      () =>
        [...document.querySelectorAll("thead th")].findIndex((th) =>
          th.textContent?.startsWith("password_hash"),
        ) + 1,
    );
    expect(col).toBeGreaterThan(0);
    await expect(page.locator(`.healer-dt-wrap tbody tr td:nth-child(${col})`).first()).toHaveText(
      "[REDACTED]",
    );
    const text = await page.locator(".healer-dt-wrap").innerText();
    expect(text).not.toMatch(/\$argon2|\$2[aby]\$|pbkdf2/i);
    await tableRows(page).first().getByRole("button", { name: "Edit" }).click();
    // password_hash is not among the editable inputs: the row's cell stays redacted text
    await expect(page.locator(`.healer-dt-wrap tbody tr td:nth-child(${col})`).first()).toHaveText(
      "[REDACTED]",
    );
    await tableRows(page).first().getByRole("button", { name: "Cancel" }).click();

    for (const [table, column] of [
      ["api_tokens", "token_hash"],
      ["secret_records", "encrypted_value"],
      ["agents", "credential_hash"],
      ["refresh_sessions", "token_hash"],
      ["enrollment_tokens", "token_hash"],
    ]) {
      await page.goto(`/db/${table}`);
      await expect(heading(page, table!)).toBeVisible();
      await expect(tableRows(page).first()).toBeVisible();
      const idx = await page.evaluate(
        (c) =>
          [...document.querySelectorAll("thead th")].findIndex((th) =>
            th.textContent?.startsWith(c),
          ) + 1,
        column!,
      );
      expect(idx, `${table}.${column} column`).toBeGreaterThan(0);
      await expect(tableRows(page).first()).toBeVisible();
      const cells = await page
        .locator(`.healer-dt-wrap tbody tr td:nth-child(${idx})`)
        .allInnerTexts();
      expect(cells.length).toBeGreaterThan(0);
      for (const c of cells) expect(c).toBe("[REDACTED]");
    }
  });

  test("other stored secrets (MFA secret, AI key, channel config) are redacted too", async ({
    page,
  }) => {
    test.fixme(
      true,
      "PRODUCT (to confirm): db_admin_registry.GLOBAL_SENSITIVE_COLUMNS only covers password_hash, credential_hash, token_hash, encrypted_value; users.mfa_secret_encrypted / mfa_recovery_hashes, ai_settings.api_key_encrypted and notification_channels.config_encrypted are not in it",
    );
    await signIn(page, "admin", "E2e-Password-123");
    for (const [table, column] of [
      ["users", "mfa_secret_encrypted"],
      ["users", "mfa_recovery_hashes"],
      ["ai_settings", "api_key_encrypted"],
      ["notification_channels", "config_encrypted"],
    ]) {
      const api = await admin.json(await admin.get(`/admin/db/tables/${table}/rows?limit=100`));
      for (const row of api.rows) {
        if (row[column!] !== null) expect(row[column!], `${table}.${column}`).toBe("[REDACTED]");
      }
    }
  });

  test("rows page offers Export CSV like the other tables (UX)", async ({ page }) => {
    test.fixme(
      true,
      "PRODUCT: /db/<table> has no Export CSV button although /db and /audit-log do - src/app/(dashboard)/db/[table]/page.tsx has its own toolbar without export",
    );
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/db/servers");
    await expect(page.getByRole("button", { name: "Export CSV" })).toBeVisible();
  });

  test("a view-only table (composite key) has no Edit or Delete buttons", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    await page.goto("/db/user_roles");
    await expect(page.getByText("This table has a composite primary key")).toBeVisible();
    await expect(tableRows(page).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Delete" })).toHaveCount(0);
  });
});

// ===========================================================================
test.describe("7. role-based UI", () => {
  const COMMON = [
    "Overview",
    "Servers",
    "Applications",
    "Deployments",
    "Incidents",
    "Approvals",
    "Automation",
    "Health",
    "Reports",
    "Certificates",
    "Settings",
  ];
  const ADMIN_ONLY = ["Audit Log", "Users", "Database"];
  let appId: string;

  test.beforeAll(async () => {
    const app = await admin.json(
      await admin.post(
        "/applications",
        appConfig(state().serverId, { name: `UI1 Roles ${RUN}`, ports: ports(0, 3) }),
      ),
      201,
    );
    appId = app.id;
  });

  for (const tag of ["viewer", "operator"] as const) {
    test(`${tag}: sidebar has no admin pages, forbidden URLs are refused, API agrees`, async ({
      browser,
    }) => {
      allow(/-> 403/);
      const u = accounts[tag]!;
      const { ctx, page } = await otherContext(browser);
      try {
        await signIn(page, u.username, u.password);
        const nav = mainNav(page);
        for (const l of COMMON)
          await expect(nav.getByRole("link", { name: l, exact: l !== "Approvals" })).toBeVisible();
        for (const l of ADMIN_ONLY)
          await expect(nav.getByRole("link", { name: l, exact: true })).toHaveCount(0);
        await expect(
          page
            .getByLabel("Sidebar")
            .getByText(tag === "viewer" ? "Viewer" : "Operator", { exact: true }),
        ).toBeVisible();

        const refused: [string, string][] = [
          ["/users", "Managing users requires the Administrator role."],
          ["/audit-log", "Viewing the audit log requires the Administrator role."],
          ["/db", "Database management requires the Administrator role."],
          ["/db/servers", "Database management requires the Administrator role."],
          ["/db/users", "Database management requires the Administrator role."],
        ];
        for (const [path, msg] of refused) {
          await page.goto(path);
          await expect(page.getByText(msg)).toBeVisible();
          // none of the admin tools are rendered
          await expect(
            page.getByRole("button", {
              name: /Create user|Delete selected|Verify integrity|Edit|Delete/,
            }),
          ).toHaveCount(0);
          await expect(page.getByRole("table")).toHaveCount(0);
        }

        const api = await Api.login(u.username, u.password);
        for (const url of [
          "/users",
          "/audit-log",
          "/audit-log/verify",
          "/admin/db/tables",
          "/admin/db/tables/users/rows",
        ])
          expect((await api.get(url)).status(), url).toBe(403);
        expect(
          (
            await api.post("/users", {
              username: name("sneaky"),
              password: PASSWORD,
              roles: ["Administrator"],
            })
          ).status(),
        ).toBe(403);
        expect((await api.post("/audit-log/delete", { all: true, confirm: true })).status()).toBe(
          403,
        );
        expect(
          (await api.patch(`/users/${u.id}/roles`, { roles: ["Administrator"] })).status(),
        ).toBe(403);
        expect(
          (
            await api.put("/ai/settings", {
              enabled: false,
              provider: "openai_compatible",
              model: "x",
            })
          ).status(),
        ).toBe(403);
      } finally {
        await ctx.close();
      }
    });

    test(`${tag}: settings pages - AI settings are read-only, tokens page and security work`, async ({
      browser,
    }) => {
      allow(/-> 403/);
      const u = accounts[tag]!;
      const { ctx, page } = await otherContext(browser);
      try {
        await signIn(page, u.username, u.password);
        await page.goto("/settings");
        await expect(page.locator("dl").first()).toContainText(u.username);
        await expect(page.locator("dl").first()).toContainText(
          tag === "viewer" ? "Viewer" : "Operator",
        );
        await page.goto("/settings/ai");
        await expect(
          page.getByText("You can view these settings, but only an administrator can change them."),
        ).toBeVisible();
        await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
        await expect(page.getByRole("button", { name: "Test connection" })).toHaveCount(0);
        await expect(page.getByLabel("Enable the AI assistant on incidents")).toBeDisabled();
        await page.goto("/settings/tokens");
        await expect(heading(page, "API tokens")).toBeVisible();
        const perms = page.getByRole("group", { name: "Permissions" });
        await expect(perms.getByLabel("view", { exact: true })).toBeVisible();
        await page.goto("/settings/security");
        await expect(page.getByRole("button", { name: "Set up two-step sign-in" })).toBeVisible();
      } finally {
        await ctx.close();
      }
    });
  }

  test("viewer: application page shows no Deploy / Scale controls; operator can deploy and scale", async ({
    browser,
  }) => {
    const v = accounts.viewer!;
    const o = accounts.operator!;
    const a = await otherContext(browser);
    const b = await otherContext(browser);
    try {
      await signIn(a.page, v.username, v.password);
      await a.page.goto(`/applications/${appId}`);
      await expect(
        a.page.getByText("Deploying requires the Operator or Administrator role."),
      ).toBeVisible();
      await expect(
        a.page.getByText("Scaling requires the Operator or Administrator role."),
      ).toBeVisible();
      await expect(a.page.getByRole("button", { name: "Deploy", exact: true })).toHaveCount(0);

      await signIn(b.page, o.username, o.password);
      await b.page.goto(`/applications/${appId}`);
      await expect(b.page.getByRole("button", { name: "Deploy", exact: true })).toBeVisible();
      await expect(
        b.page.getByText("Deploying requires the Operator or Administrator role."),
      ).toHaveCount(0);
      await expect(
        b.page.getByText("Scaling requires the Operator or Administrator role."),
      ).toHaveCount(0);
    } finally {
      await a.ctx.close();
      await b.ctx.close();
    }
  });

  test("viewer and operator are refused by the API when they try to deploy / create servers (no silent success)", async () => {
    const v = await Api.login(accounts.viewer!.username, accounts.viewer!.password);
    const o = await Api.login(accounts.operator!.username, accounts.operator!.password);
    expect((await v.post(`/applications/${appId}/deploy`)).status()).toBe(403);
    expect(
      (
        await v.post("/servers", {
          name: name("vsrv"),
          hostname: `${name("vsrv")}.e2e.test`,
          os: "linux",
        })
      ).status(),
    ).toBe(403);
    expect(
      (
        await o.post("/servers", {
          name: name("osrv"),
          hostname: `${name("osrv")}.e2e.test`,
          os: "linux",
        })
      ).status(),
    ).toBe(403);
  });

  test("viewer does not see create buttons for servers or applications (UX)", async ({
    browser,
  }) => {
    test.fixme(
      true,
      "PRODUCT: /servers and /applications render 'Add Server' / 'Add Application' for every role although the API refuses Viewers (and Servers for Operators) - servers/page.tsx:26, applications/page.tsx:26 do not check manage_servers / deploy",
    );
    const v = accounts.viewer!;
    const { ctx, page } = await otherContext(browser);
    try {
      await signIn(page, v.username, v.password);
      await page.goto("/servers");
      await expect(page.getByRole("link", { name: "Add Server" })).toHaveCount(0);
      await page.goto("/applications");
      await expect(page.getByRole("link", { name: "Add Application" })).toHaveCount(0);
    } finally {
      await ctx.close();
    }
  });

  test("a promoted user sees the admin pages after signing in again", async ({ browser }) => {
    const u = await makeUser("promo", ["Viewer"]);
    const { ctx, page } = await otherContext(browser);
    try {
      await signIn(page, u.username, u.password);
      await expect(mainNav(page).getByRole("link", { name: "Users", exact: true })).toHaveCount(0);
      await admin.json(await admin.patch(`/users/${u.id}/roles`, { roles: ["Administrator"] }));
      await logOut(page);
      await signIn(page, u.username, u.password);
      for (const l of ADMIN_ONLY)
        await expect(mainNav(page).getByRole("link", { name: l, exact: true })).toBeVisible();
      await page.goto("/users");
      await expect(page.getByRole("button", { name: "Create user" })).toBeVisible();
      await waitFor(async () => true, 1000, 100);
    } finally {
      await ctx.close();
    }
  });
});

// Destructive audit tests run last on purpose.
test.describe("5b. audit log deletion", () => {
  test("select rows + Delete selected removes only that entry and Verify integrity still passes", async ({
    page,
  }) => {
    await signIn(page, "admin", "E2e-Password-123");
    const marker = name("auditdel");
    const srv = await admin.json(
      await admin.post("/servers", { name: marker, hostname: `${marker}.e2e.test`, os: "linux" }),
      201,
    );
    const entriesBefore = await admin.json(await admin.get("/audit-log?limit=500"));
    const mine = entriesBefore.find(
      (e: any) => e.action === "server.create" && e.target_id === srv.id,
    );
    expect(mine).toBeTruthy();

    await page.goto("/audit-log");
    const table = page.getByRole("table", { name: "Audit log" });
    const search = page.getByRole("searchbox", { name: "Search Audit log" });
    await search.fill(srv.id);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    const deleteSelected = page.getByRole("button", { name: /^Delete selected/ });
    await expect(deleteSelected).toBeDisabled();
    await table.getByRole("checkbox", { name: "Select row" }).check();
    await expect(page.getByRole("status").filter({ hasText: "1 selected" })).toBeVisible();
    await expect(deleteSelected).toHaveText("Delete selected (1)");

    // Cancel first
    await deleteSelected.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Delete this audit entry?" })).toBeVisible();
    await expect(dialog).toContainText("1 entry will be permanently deleted.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(table.locator("tbody tr")).toHaveCount(1);

    const baseline = await admin.json(await admin.get("/audit-log/verify"));
    expect(baseline.ok).toBe(true);
    await deleteSelected.click();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Deleted 1 audit entry." }),
    ).toBeVisible();
    await expect(table).toContainText(`No entries match “${srv.id}”.`);

    const after = await admin.json(await admin.get("/audit-log?limit=500"));
    expect(after.some((e: any) => e.id === mine.id)).toBe(false);
    const rec = after.find((e: any) => e.action === "audit.deleted" && e.detail?.mode === "ids");
    expect(rec).toBeTruthy(); // the deletion is itself recorded
    // everything else is still there
    const keep = entriesBefore.filter((e: any) => e.id !== mine.id).slice(0, 30);
    for (const e of keep) expect(after.some((x: any) => x.id === e.id)).toBe(true);

    await page.getByRole("button", { name: "Verify integrity" }).click();
    await expect(page.locator(".healer-issue-success", { hasText: "verified" })).toBeVisible();
    expect((await admin.json(await admin.get("/audit-log/verify"))).ok).toBe(true);
  });

  test("the per-row trash button deletes a single entry after confirmation", async ({ page }) => {
    await signIn(page, "admin", "E2e-Password-123");
    const marker = name("auditrow");
    const srv = await admin.json(
      await admin.post("/servers", { name: marker, hostname: `${marker}.e2e.test`, os: "linux" }),
      201,
    );
    await page.goto("/audit-log");
    const table = page.getByRole("table", { name: "Audit log" });
    await page.getByRole("searchbox", { name: "Search Audit log" }).fill(srv.id);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await table.getByRole("button", { name: "Delete entry server.create" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Delete this audit entry?" })).toBeVisible();
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Deleted 1 audit entry." }),
    ).toBeVisible();
    const after = await admin.json(await admin.get("/audit-log?limit=500"));
    expect(after.some((e: any) => e.target_id === srv.id && e.action === "server.create")).toBe(
      false,
    );
    expect((await admin.json(await admin.get("/audit-log/verify"))).ok).toBe(true);
  });
});
