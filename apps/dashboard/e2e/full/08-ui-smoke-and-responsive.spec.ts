import { expect, test } from "@playwright/test";
import { Api, makeIncident, ports, state, uiLogin } from "./helpers";

// Every route in the dashboard, as a signed-in administrator: it must render,
// make no failing requests, print no console errors, and not scroll sideways
// on a desktop or a phone.
test.describe.configure({ mode: "serial" });

let routes: [string, string][] = [];

test.beforeAll(async () => {
  const api = await Api.login();
  const { app, incident } = await makeIncident(api, state().serverId, "Smoke App", ports(0, 2));
  const deployments = await api.json(await api.get(`/deployments`));
  routes = [
    ["overview", "/"],
    ["servers", "/servers"],
    ["server-new", "/servers/new"],
    ["server-detail", `/servers/${state().serverId}`],
    ["applications", "/applications"],
    ["application-new", "/applications/new"],
    ["application-detail", `/applications/${app.id}`],
    ["application-edit", `/applications/${app.id}/edit`],
    ["deployments", "/deployments"],
    ["deployment-detail", `/deployments/${deployments[0].id}`],
    ["health", "/health"],
    ["certificates", "/certificates"],
    ["incidents", "/incidents"],
    ["incident-detail", `/incidents/${incident.id}`],
    ["approvals", "/approvals"],
    ["approvals-policies", "/approvals?tab=policies"],
    ["automation", "/automation"],
    ["automation-channels", "/automation?tab=channels"],
    ["automation-deliveries", "/automation?tab=deliveries"],
    ["reports", "/reports"],
    ["reports-availability", "/reports?tab=availability"],
    ["reports-capacity", "/reports?tab=capacity"],
    ["reports-cost", "/reports?tab=cost"],
    ["db", "/db"],
    ["db-table", "/db/servers"],
    ["users", "/users"],
    ["settings", "/settings"],
    ["settings-security", "/settings/security"],
    ["settings-tokens", "/settings/tokens"],
    ["settings-ai", "/settings/ai"],
    ["audit-log", "/audit-log"],
  ];
});

for (const width of [1360, 390]) {
  test(`every page renders cleanly at ${width}px`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    const problems: string[] = [];
    let current = "";
    page.on("console", (m) => {
      if (m.type() === "error") problems.push(`[${current}] console: ${m.text().slice(0, 160)}`);
    });
    page.on("pageerror", (e) => problems.push(`[${current}] pageerror: ${String(e).slice(0, 160)}`));
    page.on("response", (r) => {
      if (r.status() >= 400 && !r.url().includes("favicon")) {
        problems.push(`[${current}] ${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`);
      }
    });
    await uiLogin(page);
    for (const [name, path] of routes) {
      current = name;
      await page.goto(path, { waitUntil: "networkidle" });
      await page.waitForTimeout(400);
      await expect(page.locator("main, [role=main], .healer-main").first()).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 1) problems.push(`[${name}] page scrolls sideways by ${overflow}px`);
      const bodyText = await page.locator("body").innerText();
      if (/NaN|undefined|\[object Object\]/.test(bodyText)) problems.push(`[${name}] page text contains NaN/undefined/[object Object]`);
    }
    expect(problems).toEqual([]);
  });
}

test("an unknown URL shows a not-found page and a signed-out visit goes to the login page", async ({ page, context }) => {
  await uiLogin(page);
  const res = await page.goto("/definitely-not-a-page");
  expect(res?.status()).toBe(404);
  await context.clearCookies();
  await page.goto("/servers");
  await expect(page).toHaveURL(/\/login/);
});
