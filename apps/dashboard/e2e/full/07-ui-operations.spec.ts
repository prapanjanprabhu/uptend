import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import { Api, BASE, RUN, instanceControl, makeFailedApp, ports, state, uiLogin } from "./helpers";

// Real-browser (Chromium) tests of the reports screens. Every action is driven
// through the UI and verified on screen and through the API.
test.describe.configure({ mode: "serial" });

let api: Api;
let ctx: BrowserContext;
let page: Page;
let appB: any;
const instancePorts: number[] = [];

// ---- console / network watcher: every page visited must be clean ----
const problems: string[] = [];
let ignored: RegExp[] = [];
const ignore = (...r: RegExp[]) => ignored.push(...r);
function watch(p: Page, label: string) {
  const push = (s: string) => {
    if (!ignored.some((r) => r.test(s))) problems.push(`[${label}] ${s.slice(0, 220)}`);
  };
  p.on("console", (m) => {
    if (m.type() === "error") push(`console: ${m.text()}`);
  });
  p.on("pageerror", (e) => push(`pageerror: ${String(e)}`));
  p.on("response", (r) => {
    if (r.status() >= 400) push(`http ${r.status()} ${r.request().method()} ${r.url()}`);
  });
}

const numberIn = async (l: Locator) => Number((await l.innerText()).replace(/\D/g, ""));
const noBadText = async (p: Page) => {
  const text = await p.locator("main").innerText();
  expect(text).not.toMatch(/\bNaN\b|\bundefined\b|\bInfinity\b|\[object Object\]|\bnull\b/);
};
const noSideScroll = async (p: Page) => {
  const over = await p.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(over, "horizontal page scroll").toBeLessThanOrEqual(1);
};

test.beforeAll(async ({ browser }, testInfo) => {
  testInfo.setTimeout(420_000);
  api = await Api.login();
  const b = await makeFailedApp(api, state().serverId, `UI3 Failed ${RUN}`, ports(3, 3));
  appB = b.app;
  instancePorts.push(b.instance.port);

  ctx = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 1360, height: 900 },
    acceptDownloads: true,
  });
  page = await ctx.newPage();
  watch(page, "admin");
  await uiLogin(page);
});

test.beforeEach(() => {
  problems.length = 0;
  ignored = [];
});
test.afterEach(() => {
  expect(problems, "browser console errors / failed requests").toEqual([]);
});

test.afterAll(async () => {
  try {
    for (const port of instancePorts) instanceControl("heal", port);
  } catch {
    /* best effort cleanup */
  }
  await ctx?.close();
});

// =====================================================================================
// Reports
// =====================================================================================
test.describe("reports", () => {
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const panel = () => page.getByRole("tabpanel");

  test("overview: stats, period selector, sortable table, CSV export", async () => {
    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
    await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
    for (const label of ["Availability", "Deployments"]) {
      await expect(panel().getByRole("group", { name: label })).toBeVisible();
    }
    await noBadText(page);
    const period = page.getByLabel("Period");
    await expect(period.locator("option")).toHaveText([
      "Last 7 days",
      "Last 30 days",
      "Last 90 days",
    ]);
    await expect(period).toHaveValue("30");

    for (const days of [7, 90, 30]) {
      const req = page.waitForRequest((r) => r.url().includes(`/reports/summary?days=${days}`));
      await period.selectOption(String(days));
      await req;
      const summary = await api.json(await api.get(`/reports/summary?days=${days}`));
      await expect(panel().getByRole("group", { name: "Deployments" })).toContainText(
        String(summary.deployments.total),
      );
      await noBadText(page);
    }

    const table = page.getByRole("table", { name: /Per-application availability/ });
    await expect(table.getByRole("row").filter({ hasText: appB.name })).toHaveCount(1);
    await expect(table.getByRole("row").filter({ hasText: appB.name })).toContainText(
      /\d+\.\d\d%|—/,
    );
    const failed = table.getByRole("columnheader", { name: /Failed deploys/ });
    await failed.getByRole("button").click();
    await expect(failed).toHaveAttribute("aria-sort", "ascending");
    await failed.getByRole("button").click();
    await expect(failed).toHaveAttribute("aria-sort", "descending");
    const name = table.getByRole("columnheader", { name: /Application/ });
    await name.getByRole("button").click();
    await expect(name).toHaveAttribute("aria-sort", "ascending");

    // CSV
    const [dl] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Download CSV" }).click(),
    ]);
    expect(dl.suggestedFilename()).toBe("healer-report.csv");
    const csv = fs.readFileSync((await dl.path())!, "utf8");
    const lines = csv.split(/\r\n/).filter(Boolean);
    expect(lines[0]).toBe(
      "application,availability_pct,checks,avg_response_ms,deployments,failed_deployments",
    );
    const summary = await api.json(await api.get("/reports/summary?days=30"));
    expect(lines.length - 1).toBe(summary.applications.length);
    expect(csv).toContain(appB.name);
    expect(csv).not.toMatch(/NaN|undefined/);
  });

  test("availability and capacity: charts render without NaN, tabs work by mouse and keyboard", async () => {
    await page.goto("/reports");
    await tab("Availability").click();
    await expect(page).toHaveURL(/tab=availability/);
    await expect(panel().getByRole("heading", { name: appB.name })).toBeVisible();
    const charts = panel().getByRole("img");
    await expect(charts.first()).toBeVisible();
    expect(await charts.count()).toBeGreaterThanOrEqual(1);
    await expect(
      panel().getByRole("img", { name: `Daily availability for ${appB.name}` }),
    ).toBeVisible();
    for (const days of ["7", "90"]) {
      await page.getByLabel("Period").selectOption(days);
      await expect(panel().getByRole("heading", { name: appB.name })).toBeVisible();
      const svgText = (await panel().locator("svg").allInnerTexts()).join(" ");
      expect(svgText).not.toMatch(/NaN|undefined/);
      expect(await panel().locator("svg [data-point], svg [data-gap]").count()).toBeGreaterThan(0);
      const attrs = await panel()
        .locator("svg rect, svg polyline, svg circle, svg line")
        .evaluateAll((els) =>
          els
            .map((e) =>
              ["x", "y", "width", "height", "cx", "cy", "x1", "x2", "y1", "y2", "points"]
                .map((a) => e.getAttribute(a))
                .join(" "),
            )
            .join(" "),
        );
      expect(attrs).not.toMatch(/NaN|Infinity/);
    }
    await page.getByLabel("Period").selectOption("30");
    await noBadText(page);

    // capacity: a card per server, three charts each
    await tab("Capacity").click();
    await expect(page).toHaveURL(/tab=capacity/);
    const cap = await api.json(await api.get("/reports/capacity?days=30"));
    if (cap.length === 0) {
      await expect(panel()).toContainText("No server metrics recorded yet");
    } else {
      await expect(panel().getByRole("heading", { level: 3 }).first()).toBeVisible();
      const first = cap[0];
      const card = panel()
        .locator("section")
        .filter({ has: page.getByRole("heading", { name: first.name, exact: true }) })
        .first();
      await expect(card.getByRole("img")).toHaveCount(3);
      await expect(card).toContainText("CPU");
      await expect(card).toContainText("Memory");
      await expect(card).toContainText("Disk");
      await expect(card.locator("ul li")).toHaveCount(3);
      const svgText = (await card.locator("svg").allInnerTexts()).join(" ");
      expect(svgText).not.toMatch(/NaN|undefined/);
    }
    await noBadText(page);

    // keyboard: Arrow keys, End, Home move between tabs
    await tab("Capacity").focus();
    await page.keyboard.press("ArrowRight");
    await expect(tab("Cost")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("ArrowRight");
    await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("End");
    await expect(tab("Cost")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Home");
    await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
  });

  test("cost: edit a server's monthly cost, validation errors, currency, totals and CSV", async () => {
    const server = state().serverName;
    const original = (await api.json(await api.get("/reports/costs"))).servers.find(
      (s: any) => s.name === server,
    );
    expect(original, "the e2e server is listed").toBeTruthy();
    try {
      await page.goto("/reports?tab=cost");
      await expect(tab("Cost")).toHaveAttribute("aria-selected", "true");
      const row = panel()
        .getByRole("row")
        .filter({ has: page.getByRole("rowheader", { name: server, exact: true }) });
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(/Idle — no running instances|In use/);
      const total = panel().getByText(/^Total per month:/);
      const parse = async () => {
        const t = await total.innerText();
        const m = /[\d,]+\.\d\d/.exec(t);
        return m ? Number(m[0].replace(/,/g, "")) : null;
      };
      const totalBefore = await parse();
      const mixed = await panel().getByRole("note").count();

      await page.getByRole("button", { name: `Edit cost for ${server}` }).click();
      const dlg = page.getByRole("dialog", { name: `Monthly cost for ${server}` });
      const amount = dlg.getByLabel("Monthly cost");
      const currency = dlg.getByLabel("Currency");
      const save = dlg.getByRole("button", { name: "Save cost" });
      for (const bad of ["abc", "-5", "1e999"]) {
        await amount.fill(bad);
        await save.click();
        await expect(dlg.getByRole("alert")).toContainText("Enter a valid, non-negative amount.");
      }
      await amount.fill("10");
      await currency.fill("US");
      await save.click();
      await expect(dlg.getByRole("alert")).toContainText("Currency must be a 3-letter code");
      await currency.fill("1$3");
      await save.click();
      await expect(dlg.getByRole("alert")).toContainText("Currency must be a 3-letter code");
      // Escape cancels without saving
      await page.keyboard.press("Escape");
      await expect(dlg).toHaveCount(0);

      // save a valid cost
      await page.getByRole("button", { name: `Edit cost for ${server}` }).click();
      await amount.fill("123.45");
      await currency.fill("usd");
      await save.click();
      await expect(dlg).toHaveCount(0);
      await expect(row).toContainText("$123.45");
      const saved = (await api.json(await api.get("/reports/costs"))).servers.find(
        (s: any) => s.name === server,
      );
      expect(saved.monthly_cost).toBe(123.45);
      expect(saved.currency).toBe("USD");
      if (totalBefore !== null && mixed === 0 && (original.currency ?? "USD") === "USD") {
        const expected = totalBefore - (original.monthly_cost ?? 0) + 123.45;
        await expect.poll(parse).toBeCloseTo(expected, 1);
      } else {
        await expect(total).toContainText(/\d/);
      }

      // another currency
      await page.getByRole("button", { name: `Edit cost for ${server}` }).click();
      await currency.fill("eur");
      await save.click();
      await expect(row).toContainText("€123.45");
      await expect(total).toBeVisible();

      // CSV holds the saved cost
      const [dl] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: "Download CSV" }).click(),
      ]);
      expect(dl.suggestedFilename()).toBe("healer-costs.csv");
      const csv = fs.readFileSync((await dl.path())!, "utf8");
      expect(csv.split(/\r\n/)[0]).toBe("type,name,monthly_cost,currency,running_instances,flag");
      expect(csv).toMatch(
        new RegExp(`server,${server.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")},123.45,EUR`),
      );

      // an empty amount clears it
      await page.getByRole("button", { name: `Edit cost for ${server}` }).click();
      await amount.fill("");
      await save.click();
      await expect(row).toContainText("—");
      expect(
        (await api.json(await api.get("/reports/costs"))).servers.find(
          (s: any) => s.name === server,
        ).monthly_cost,
      ).toBeNull();
      await expect(
        panel()
          .getByRole("table", { name: "Monthly cost per application" })
          .or(panel().getByText("No application costs yet.")),
      ).toBeVisible();
      await noBadText(page);
    } finally {
      await api.put(`/reports/costs/servers/${state().serverId}`, {
        monthly_cost: original.monthly_cost,
        currency: original.currency ?? "USD",
      });
    }
  });

  test.fixme(
    "cost: with mixed currencies the total is not added together (as the note on the page promises)",
    async () => {
      // BUG: reports_service.py sums monthly_cost over servers whatever their currency, so the page shows
      // "Servers use more than one currency, so totals ... are not added together" next to a bare summed total.
      const original = (await api.json(await api.get("/reports/costs"))).servers.find(
        (s: any) => s.name === state().serverName,
      );
      try {
        await api.put(`/reports/costs/servers/${state().serverId}`, {
          monthly_cost: 50,
          currency: "EUR",
        });
        const costs = await api.json(await api.get("/reports/costs"));
        test.skip(!costs.mixed_currencies, "needs another server priced in a different currency");
        expect(costs.total_monthly_cost).toBeNull();
        await page.goto("/reports?tab=cost");
        await expect(panel().getByText(/^Total per month:/)).toContainText("—");
      } finally {
        await api.put(`/reports/costs/servers/${state().serverId}`, {
          monthly_cost: original.monthly_cost,
          currency: original.currency ?? "USD",
        });
      }
    },
  );

  test("the overview page cards reflect the current notification counts", async () => {
    await page.goto("/");
    const unread = (await api.json(await api.get("/notifications"))).filter(
      (n: any) => !n.read_at,
    ).length;
    const card = page
      .locator(".healer-card")
      .filter({ has: page.getByText("Unread notifications", { exact: true }) });
    await expect(card).toBeVisible();
    expect(Math.abs((await numberIn(card.locator("div").nth(1))) - unread)).toBeLessThanOrEqual(5);
    await noBadText(page);
  });
});

// =====================================================================================
// Phone width: no sideways scrolling, no console errors
// =====================================================================================
test.describe("responsive", () => {
  test("report pages fit a 390px screen", async () => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      const visit = async (url: string, after?: () => Promise<void>) => {
        await page.goto(url);
        await page.waitForLoadState("networkidle");
        if (after) await after();
        await noSideScroll(page);
      };
      const click = (role: "tab", name: string) => async () => {
        await page.getByRole(role, { name, exact: true }).click();
        await page.waitForLoadState("networkidle");
      };
      await visit("/");
      for (const t of ["Overview", "Availability", "Capacity", "Cost"])
        await visit("/reports", click("tab", t));
    } finally {
      await page.setViewportSize({ width: 1360, height: 900 });
    }
  });
});
