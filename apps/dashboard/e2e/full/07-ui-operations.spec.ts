import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import {
  Api,
  BASE,
  RUN,
  createAndDeploy,
  instanceControl,
  makeIncident,
  ports,
  state,
  terminal,
  uiLogin,
  waitFor,
} from "./helpers";

// Real-browser (Chromium) tests of the operations screens: incidents, approvals,
// automation (jobs, channels, rules, deliveries) and reports. Every action is driven
// through the UI and verified on screen and through the API.
test.describe.configure({ mode: "serial" });

const SECOND_PW = "Second-Admin-123!";
const COOLDOWN_MS = 16_000;
const lower = (v: unknown) => String(v).toLowerCase();

let api: Api;
let second: Api;
let secondName = "";
let ctx: BrowserContext;
let page: Page;
let appA: any;
let incA: any;
let appB: any;
let incB: any;
let scaleApp: any;
let aiBefore: any;
const instancePorts: number[] = [];
const created = { channels: [] as string[], jobs: [] as string[], approvals: [] as string[] };
let sink: http.Server;
let sinkUrl = "";
const sinkReceived: { headers: http.IncomingHttpHeaders; body: string }[] = [];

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

const flash = (p: Page, text: string | RegExp) => p.getByText(text).first();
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
  secondName = `ui3-admin2-${RUN}`;
  await api.json(
    await api.post("/users", {
      username: secondName,
      password: SECOND_PW,
      roles: ["Administrator"],
    }),
    201,
  );
  second = await Api.login(secondName, SECOND_PW);
  aiBefore = await api.json(await api.get("/ai/settings"));

  sink = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      sinkReceived.push({ headers: req.headers, body });
      res.writeHead(200).end("ok");
    });
  });
  await new Promise<void>((r) => sink.listen(0, "127.0.0.1", r));
  sinkUrl = `http://127.0.0.1:${(sink.address() as AddressInfo).port}/ui3-hook-${RUN}`;

  const st = state();
  const a = await makeIncident(api, st.serverId, `UI3 IncA ${RUN}`, ports(0, 3));
  appA = a.app;
  instancePorts.push(a.instance.port);
  incA = a.incident;
  const b = await makeIncident(api, st.serverId, `UI3 IncB ${RUN}`, ports(3, 3));
  appB = b.app;
  instancePorts.push(b.instance.port);
  incB = b.incident;
  scaleApp = (
    await createAndDeploy(api, st.serverId, { name: `UI3 Scale ${RUN}`, ports: ports(6, 4) })
  ).app;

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
    const pols = await api.json(await api.get("/approvals/policies"));
    for (const p of pols)
      if ([scaleApp?.id, appA?.id, appB?.id].includes(p.application_id))
        await api.del(`/approvals/policies/${p.id}`);
    for (const id of created.approvals) await api.post(`/approvals/${id}/cancel`);
    for (const id of created.jobs) await api.del(`/automation/jobs/${id}`);
    for (const id of created.channels) await api.del(`/notification-channels/${id}`);
    await api.put("/ai/settings", {
      enabled: aiBefore.enabled,
      provider: aiBefore.provider,
      base_url: aiBefore.base_url,
      model: aiBefore.model,
      include_logs: aiBefore.include_logs,
      max_log_lines: aiBefore.max_log_lines,
    });
    for (const port of instancePorts) instanceControl("heal", port);
  } catch {
    /* best effort cleanup */
  }
  await ctx?.close();
  sink?.close();
});

// =====================================================================================
// 1. Incidents
// =====================================================================================
test.describe("incidents", () => {
  test("the list shows live counts, and searches, filters, sorts, pages and exports", async () => {
    await page.goto("/incidents");
    await expect(page.getByRole("heading", { name: "Incidents", level: 1 })).toBeVisible();
    const grid = page.getByRole("table", { name: "Incidents" });
    const group = page.getByRole("group", { name: "Incident status filter" });
    const chip = (n: string) => group.getByRole("button", { name: new RegExp(`^${n}`) });
    await expect(chip("Active")).toHaveAttribute("aria-pressed", "true");

    // counts are consistent: All = Active + Resolved
    await expect
      .poll(async () => {
        const [a, r, all] = [
          await numberIn(chip("Active")),
          await numberIn(chip("Resolved")),
          await numberIn(chip("All")),
        ];
        return a >= 2 && all === a + r;
      })
      .toBe(true);
    const apiActive = (await api.json(await api.get("/incidents?status=active&limit=1"))).total;
    expect(Math.abs((await numberIn(chip("Active"))) - apiActive)).toBeLessThanOrEqual(4);

    // search narrows to one application
    await page.getByLabel("Search Incidents").fill(appA.name);
    const rowA = grid.getByRole("row").filter({ hasText: appA.name });
    await expect(rowA).toHaveCount(1);
    await expect(rowA.getByRole("link")).toHaveAttribute("href", `/incidents/${incA.id}`);
    const sev = lower((await api.json(await api.get(`/incidents/${incA.id}`))).severity); // may escalate from warning to critical
    const sevLabel = sev[0]!.toUpperCase() + sev.slice(1);
    await expect(rowA).toContainText(sevLabel);
    await expect(rowA).toContainText("Open");
    await expect(grid.getByRole("row").filter({ hasText: appB.name })).toHaveCount(0);
    await expect(page.locator(".healer-dt-footer-info")).toContainText("filtered from");

    // severity filter (status of my incident is critical)
    await page.getByLabel("Filter by severity").selectOption(sev === "info" ? "warning" : "info");
    await expect(rowA).toHaveCount(0);
    await page.getByLabel("Filter by severity").selectOption(sev);
    await expect(rowA).toHaveCount(1);
    const crit = (await api.json(await api.get(`/incidents?status=active&severity=${sev}&limit=1`)))
      .total;
    await page.getByLabel("Search Incidents").fill("");
    expect(Math.abs((await numberIn(chip("Active"))) - crit)).toBeLessThanOrEqual(4);
    await page.getByLabel("Filter by severity").selectOption("");

    // sorting
    const opened = grid.getByRole("columnheader", { name: /Opened/ });
    await opened.click();
    await expect(opened).toHaveAttribute("aria-sort", "ascending");
    await opened.click();
    await expect(opened).toHaveAttribute("aria-sort", "descending");
    const app = grid.getByRole("columnheader", { name: /Application/ });
    await app.click();
    await expect(app).toHaveAttribute("aria-sort", "ascending");

    // paging
    await page.getByLabel("Entries per page").selectOption("10");
    const info = page.locator(".healer-dt-footer-info");
    await expect(info).toContainText(/Showing 1 to \d+ of \d+ entries/);
    const total = Number(/of (\d+) entries/.exec(await info.innerText())?.[1]);
    if (total > 10) {
      await page.getByRole("button", { name: "Next ›" }).click();
      await expect(info).toContainText(/Showing 11 to/);
      await page.getByRole("button", { name: "Last »" }).click();
      await expect(page.getByRole("button", { name: "Next ›" })).toBeDisabled();
      await page.getByRole("button", { name: "« First" }).click();
      await expect(info).toContainText("Showing 1 to 10");
    } else {
      test.info().annotations.push({
        type: "note",
        description: `only ${total} incidents: next-page paging not exercised`,
      });
      await expect(page.getByRole("button", { name: "Next ›" })).toBeDisabled();
    }
    await page.getByLabel("Entries per page").selectOption("All");
    await expect(info).toContainText(new RegExp(`Showing 1 to ${total} of ${total}`));

    // a search with no result
    await page.getByLabel("Search Incidents").fill("zzz-nothing-matches");
    await expect(grid).toContainText("No entries match");
    await page.getByLabel("Search Incidents").fill(appA.name);

    // CSV export holds exactly what is filtered
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export CSV" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("healer-incidents.csv");
    const csv = fs
      .readFileSync((await download.path())!, "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    expect(csv[0]).toBe("Incident,Application,Severity,Status,Opened,Duration");
    expect(csv.length).toBe(2);
    expect(csv[1]).toContain(appA.name);
    expect(csv[1]).toContain(sevLabel);
    await noBadText(page);
  });

  test("the overview card counts active incidents and links through to the list and the detail page", async () => {
    await page.goto("/");
    const card = page.getByRole("region", { name: "Active incidents" });
    await expect(card.getByText(/\d+ active/)).toBeVisible();
    expect(await numberIn(card.getByText(/\d+ active/))).toBeGreaterThanOrEqual(2);
    const first = card.getByRole("list").getByRole("link").first();
    const href = (await first.getAttribute("href"))!;
    const title = (await first.innerText()).trim();
    expect(href).toMatch(/^\/incidents\/[0-9a-f-]{36}$/);
    await first.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 2, name: title })).toBeVisible();
    await page.goBack();
    await page
      .getByRole("region", { name: "Active incidents" })
      .getByRole("link", { name: "View all" })
      .click();
    await expect(page).toHaveURL(/\/incidents$/);
  });

  test("detail: summary and timeline, acknowledge, comment, and resolve with a required note", async () => {
    await page.goto(`/incidents/${incA.id}`);
    const summary = page.getByRole("region", { name: "Incident summary" });
    await expect(summary.getByRole("heading", { level: 2, name: incA.title })).toBeVisible();
    await expect(summary).toContainText(/Critical|Warning/);
    await expect(summary.getByRole("link", { name: appA.name })).toHaveAttribute(
      "href",
      `/applications/${appA.id}`,
    );
    await expect(summary.locator("dd", { hasText: "Not yet" })).toHaveCount(2);
    const timeline = page.getByRole("region", { name: "Timeline" });
    await expect(timeline.getByText("Opened", { exact: true }).first()).toBeVisible();
    await expect(timeline.getByText("Healer (automatic)").first()).toBeVisible();

    // acknowledge
    await summary.getByRole("button", { name: "Acknowledge" }).click();
    await expect(summary.getByText("Acknowledged", { exact: true }).first()).toBeVisible();
    await expect(summary.getByRole("button", { name: "Acknowledge" })).toHaveCount(0);
    await expect(timeline.getByText("Acknowledged", { exact: true }).first()).toBeVisible();
    await expect(timeline.getByText("admin", { exact: true }).first()).toBeVisible();
    expect(lower((await api.json(await api.get(`/incidents/${incA.id}`))).status)).toBe(
      "acknowledged",
    );

    // comment (button disabled until there is text)
    const add = page.getByRole("button", { name: "Add comment" });
    await expect(add).toBeDisabled();
    await page.getByLabel("Add a comment").fill("   ");
    await expect(add).toBeDisabled();
    const text = `Checked the logs, port is refusing connections ${RUN}`;
    await page.getByLabel("Add a comment").fill(text);
    await add.click();
    await expect(timeline.getByText(text)).toBeVisible();
    await expect(page.getByLabel("Add a comment")).toHaveValue("");
    const detail = await api.json(await api.get(`/incidents/${incA.id}`));
    expect(detail.events.some((e: any) => e.event_type === "comment" && e.message === text)).toBe(
      true,
    );

    // resolve needs a note
    await summary.getByRole("button", { name: "Resolve…" }).click();
    const dlg = page.getByRole("dialog", { name: "Resolve this incident?" });
    const go = dlg.getByRole("button", { name: "Resolve", exact: true });
    await expect(go).toBeDisabled();
    await dlg.getByLabel("Resolution note").fill("   ");
    await expect(go).toBeDisabled();
    await dlg.getByRole("button", { name: "Cancel" }).click();
    await expect(dlg).toHaveCount(0);
    expect(lower((await api.json(await api.get(`/incidents/${incA.id}`))).status)).toBe(
      "acknowledged",
    );

    await summary.getByRole("button", { name: "Resolve…" }).click();
    await dlg.getByLabel("Resolution note").fill(`Replaced the release ${RUN}`);
    await go.click();
    await expect(dlg).toHaveCount(0);
    await expect(summary.getByText("Resolved", { exact: true }).first()).toBeVisible();
    await expect(summary.locator("dd", { hasText: "Resolved manually" })).toBeVisible();
    await expect(timeline.getByText(`Replaced the release ${RUN}`)).toBeVisible();
    await expect(summary.getByRole("button", { name: "Resolve…" })).toHaveCount(0);
    await expect(page.getByLabel("Add a comment")).toHaveCount(0);
    const done = await api.json(await api.get(`/incidents/${incA.id}`));
    expect(lower(done.status)).toBe("resolved");
    expect(done.resolution).toBe("manual");
    await noBadText(page);

    // the Resolved filter now shows it and the Active filter does not
    await page.goto("/incidents");
    const grid = page.getByRole("table", { name: "Incidents" });
    await page.getByLabel("Search Incidents").fill(incA.title);
    await page.getByRole("button", { name: /^Resolved/ }).click();
    await expect(grid.getByRole("row").filter({ hasText: appA.name }).first()).toContainText(
      "Resolved",
    );
    await page.getByRole("button", { name: /^Active/ }).click();
    await expect(
      grid
        .getByRole("row")
        .filter({ hasText: `${appA.name}` })
        .filter({ hasText: "Resolved" }),
    ).toHaveCount(0);
  });

  test("detail: a missing incident shows a clear error", async () => {
    ignore(/404/);
    await page.goto("/incidents/00000000-0000-0000-0000-000000000000");
    await expect(page.locator(".healer-error")).toContainText("This incident does not exist.");
  });

  test("AI assistant: analyse, read causes and actions, request approval for an executable action only", async () => {
    const put = await api.put("/ai/settings", {
      enabled: true,
      provider: "openai_compatible",
      base_url: "http://127.0.0.1:8031/v1",
      model: "local-test-model",
      api_key: "sk-ui3-test-key",
      include_logs: false,
      max_log_lines: 50,
    });
    expect(put.status(), await put.text()).toBe(200);

    await page.goto(`/incidents/${incB.id}`);
    const ai = page.getByRole("region", { name: "AI assistant" });
    await expect(ai.getByText("AI suggestions can be wrong")).toBeVisible();
    await expect(ai.getByText(/Ask the assistant to read this incident/)).toBeVisible();
    await ai.getByRole("button", { name: "Analyse with AI" }).click();
    await expect(ai.getByText(/stopped answering health checks/)).toBeVisible();
    await expect(ai.getByRole("heading", { name: "Likely causes" })).toBeVisible();
    await expect(ai.getByText("The newest release fails during start-up")).toBeVisible();
    await expect(ai.getByText("high confidence")).toBeVisible();
    await expect(ai.getByText(/Evidence: Two restart attempts failed/)).toBeVisible();
    await expect(ai.getByRole("heading", { name: "Recommended actions" })).toBeVisible();
    await expect(ai.getByText("Roll back to the previous release")).toBeVisible();
    await expect(ai.getByText("Investigate", { exact: true })).toBeVisible();
    await expect(ai.getByText("Model: local-test-model")).toBeVisible();
    await expect(ai.getByText("Logs not included")).toBeVisible();
    await expect(ai.getByText("800 input tokens")).toBeVisible();
    await expect(ai.getByText("120 output tokens")).toBeVisible();
    // only the executable suggestion (rollback) can be sent for approval; "investigate" has no button
    await expect(ai.getByRole("button", { name: "Request approval" })).toHaveCount(1);
    expect((await api.json(await api.get(`/incidents/${incB.id}/ai-analyses`))).length).toBe(1);

    // asking again straight away is refused with a readable message (see the fixme test for its status code)
    ignore(/502|429/);
    await ai.getByRole("button", { name: "Analyse again" }).click();
    await expect(ai.getByRole("alert")).toContainText("an analysis was just made");
    // after the cool-down a second analysis moves the first under "Earlier analyses"
    await page.waitForTimeout(COOLDOWN_MS);
    await ai.getByRole("button", { name: "Analyse again" }).click();
    const earlier = ai.getByText("Earlier analyses (1)");
    await expect(earlier).toBeVisible();
    expect((await api.json(await api.get(`/incidents/${incB.id}/ai-analyses`))).length).toBe(2);

    // request approval: either a request is filed (with a link) or the platform says why not
    ignore(/40[0-9]|422/);
    await ai.getByRole("button", { name: "Request approval" }).click();
    const sent = ai.getByText(/Sent for approval/);
    const refused = ai.getByRole("alert");
    await expect(sent.or(refused)).toBeVisible();
    if (await sent.isVisible()) {
      const pending = await api.json(await api.get("/approvals?status=pending&limit=100"));
      const mine = pending.items.find((a: any) => a.incident_id === incB.id);
      expect(mine, "approval filed for the incident").toBeTruthy();
      expect(mine.origin).toBe("ai");
      created.approvals.push(mine.id);
      await ai.getByRole("link", { name: "View request" }).click();
      await expect(page).toHaveURL(new RegExp(`/approvals\\?id=${mine.id}`));
      await expect(page.getByText("Suggested by the AI assistant.")).toBeVisible();
    } else {
      test.info().annotations.push({
        type: "note",
        description: `request approval refused: ${await refused.innerText()}`,
      });
      await expect(refused).not.toBeEmpty();
    }
  });

  test.fixme(
    "AI assistant: the too-soon-to-analyse-again refusal is a client error (429/409), not 502 Bad Gateway",
    async () => {
      const first = await api.post(`/incidents/${incB.id}/ai-analyses`);
      expect([201, 429, 409, 502]).toContain(first.status());
      const again = await api.post(`/incidents/${incB.id}/ai-analyses`);
      expect(again.status()).toBe(429); // actual: 502 (routes/ai.py maps every AiError, including the cool-down, to 502)
    },
  );

  test("AI assistant switched off: the panel explains it and links to the settings", async () => {
    expect(
      (
        await api.put("/ai/settings", {
          enabled: false,
          provider: "openai_compatible",
          base_url: "http://127.0.0.1:8031/v1",
          model: "local-test-model",
          include_logs: false,
          max_log_lines: 50,
        })
      ).status(),
    ).toBe(200);
    ignore(/40[0-9]|422/);
    try {
      await page.goto(`/incidents/${incB.id}`);
      const ai = page.getByRole("region", { name: "AI assistant" });
      await ai.getByRole("button", { name: /Analyse/ }).click();
      await expect(ai.getByRole("alert")).toContainText(
        "The AI assistant is turned off or not set up yet.",
      );
      await ai.getByRole("link", { name: "Configure it in AI settings" }).click();
      await expect(page).toHaveURL(/\/settings\/ai$/);
    } finally {
      await api.put("/ai/settings", {
        enabled: true,
        provider: "openai_compatible",
        base_url: "http://127.0.0.1:8031/v1",
        model: "local-test-model",
        include_logs: false,
        max_log_lines: 50,
      });
    }
  });
});

// =====================================================================================
// 2. Approvals
// =====================================================================================
test.describe("approvals", () => {
  const policyRow = (action: string) =>
    page
      .getByRole("table", { name: "Approval policies" })
      .getByRole("row")
      .filter({ hasText: scaleApp.name })
      .filter({ hasText: action });
  const card = (action: string) =>
    page
      .locator("ul li")
      .filter({ hasText: scaleApp.name })
      .filter({ has: page.getByText(action, { exact: true }) });
  const pendingFor = async (): Promise<any[]> => {
    const res = await api.json(await api.get("/approvals?status=pending&limit=200"));
    return res.items.filter((a: any) => a.application_id === scaleApp.id);
  };
  const ids: Record<string, string> = {};

  test("policies tab: add, replace and delete a policy scoped to one application", async () => {
    await page.goto("/approvals");
    await page.getByRole("tab", { name: "Policies" }).click();
    const form = page.locator("form").filter({ hasText: "Add / change policy" });
    const appSel = form.locator("select").nth(1);
    await expect(appSel.locator("option", { hasText: "All applications" })).toHaveCount(1);
    const action = form.locator("select").first();
    await expect(action.locator("option")).toHaveText([
      "Deploy",
      "Blue-green release",
      "Roll back",
      "Scale",
      "Restart instance",
      "Stop instance",
    ]);

    await action.selectOption({ label: "Scale" });
    await appSel.selectOption({ label: scaleApp.name });
    await expect(form.getByLabel("Require approval before this action runs")).toBeChecked();
    // self-approval warning appears when allowed
    await form.getByLabel("Allow self-approval").check();
    await expect(form.getByRole("note")).toContainText("can bypass the second pair of eyes");
    await form.getByLabel("Allow self-approval").uncheck();
    await expect(form.getByRole("note")).toHaveCount(0);
    // expiry range is enforced
    const mins = form.getByLabel(/Expires after/);
    const save = form.getByRole("button", { name: "Save policy" });
    await mins.fill("3");
    await expect(save).toBeDisabled();
    await mins.fill("20000");
    await expect(save).toBeDisabled();
    await mins.fill("90");
    await expect(save).toBeEnabled();
    await save.click();
    await expect(flash(page, "Policy saved.")).toBeVisible();
    await expect(policyRow("Scale")).toHaveCount(1);
    await expect(policyRow("Scale")).toContainText("Required");
    await expect(policyRow("Scale")).toContainText("Not allowed");
    await expect(policyRow("Scale")).toContainText("90 min");

    // saving again replaces it (this is how a policy is edited)
    await mins.fill("60");
    await save.click();
    await expect(policyRow("Scale")).toHaveCount(1);
    await expect(policyRow("Scale")).toContainText("60 min");
    const pols = (await api.json(await api.get("/approvals/policies"))).filter(
      (p: any) => p.application_id === scaleApp.id && p.action === "scale",
    );
    expect(pols.length).toBe(1);
    expect(pols[0].expires_minutes).toBe(60);

    // a release policy for the same app (the "Deploy new release" button)
    await action.selectOption({ label: "Blue-green release" });
    await save.click();
    await expect(policyRow("Blue-green release")).toHaveCount(1);

    // a throwaway policy that is deleted through the confirm dialog
    await action.selectOption({ label: "Stop instance" });
    await save.click();
    await expect(policyRow("Stop instance")).toHaveCount(1);
    await policyRow("Stop instance")
      .getByRole("button", { name: /^Delete Stop instance policy/ })
      .click();
    const dlg = page.getByRole("dialog", { name: "Delete this policy?" });
    await expect(dlg).toContainText("this application");
    await dlg.getByRole("button", { name: "Keep policy" }).click();
    await expect(policyRow("Stop instance")).toHaveCount(1);
    await policyRow("Stop instance")
      .getByRole("button", { name: /^Delete Stop instance policy/ })
      .click();
    await dlg.getByRole("button", { name: "Delete policy" }).click();
    await expect(flash(page, "Policy deleted.")).toBeVisible();
    await expect(policyRow("Stop instance")).toHaveCount(0);
    const left = (await api.json(await api.get("/approvals/policies"))).filter(
      (p: any) => p.application_id === scaleApp.id,
    );
    expect(left.map((p: any) => p.action).sort()).toEqual(["release", "scale"]);
  });

  test("a gated Scale and Deploy on the application page show the approval notice instead of running", async () => {
    await page.goto(`/applications/${scaleApp.id}`);
    const before = await api.json(await api.get(`/applications/${scaleApp.id}`));
    const deploymentsBefore = (await api.json(await api.get(`/deployments`))).filter(
      (d: any) => d.application_id === scaleApp.id,
    ).length;

    await page.getByRole("button", { name: "Increase desired replica count" }).click();
    await page.getByRole("button", { name: "Change to 2" }).click();
    await expect(page.getByText("Apply 2 replica(s)?")).toBeVisible();
    await page.getByRole("button", { name: "Confirm" }).click();
    const notice = page.getByRole("status").filter({ hasText: "Waiting for approval" });
    await expect(notice).toHaveCount(1);
    await expect(notice.getByRole("link", { name: "View request" })).toHaveAttribute(
      "href",
      /\/approvals\?id=/,
    );

    await page.getByRole("button", { name: "Deploy new release" }).click();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Waiting for approval" })).toHaveCount(
      2,
    );

    // nothing ran
    const pend = await pendingFor();
    expect(pend.map((a) => a.action).sort()).toEqual(["release", "scale"]);
    for (const a of pend) ids[a.action] = a.id;
    expect(pend.find((a) => a.action === "scale").payload.desired_replicas).toBe(2);
    expect((await api.json(await api.get(`/applications/${scaleApp.id}`))).desired_replicas).toBe(
      before.desired_replicas,
    );
    expect(
      (await api.json(await api.get(`/deployments`))).filter(
        (d: any) => d.application_id === scaleApp.id,
      ).length,
    ).toBe(deploymentsBefore);
  });

  test("pending tab: own requests can be cancelled, not approved; the sidebar badge counts them", async () => {
    await page.goto("/approvals");
    const scale = card("Scale");
    const release = card("Blue-green release");
    await expect(scale).toHaveCount(1);
    await expect(release).toHaveCount(1);
    await expect(scale.getByRole("button", { name: "Approve" })).toHaveCount(0);
    await expect(scale.getByRole("button", { name: "Cancel request" })).toBeVisible();
    await expect(scale).toContainText("Asked by admin");
    await expect(scale).toContainText(/Expires in (\d+ min|\d+ h)/);
    await expect(scale.locator("dl[aria-label='Request details']")).toContainText(
      "desired_replicas",
    );
    await expect(page.getByRole("tab", { name: /^Pending \(\d+\)$/ })).toBeVisible();
    const badge = page
      .getByRole("navigation", { name: "Main navigation" })
      .getByLabel(/pending approval/);
    await expect(badge).toBeVisible();
    expect(await numberIn(badge)).toBeGreaterThanOrEqual(2);

    // the API refuses a self-approval too
    const self = await api.post(`/approvals/${ids.scale}/approve`, { note: "me" });
    expect(self.status()).toBe(403);

    // a deep link highlights the request
    await page.goto(`/approvals?id=${ids.release}`);
    await expect(card("Blue-green release")).toHaveAttribute("aria-current", "true");

    // cancel the release request
    await card("Blue-green release").getByRole("button", { name: "Cancel request" }).click();
    await expect(flash(page, "Request cancelled.")).toBeVisible();
    await expect(card("Blue-green release")).toHaveCount(0);
    expect(lower((await api.json(await api.get(`/approvals/${ids.release}`))).status)).toBe(
      "cancelled",
    );
    await page.getByRole("tab", { name: "History" }).click();
    const hist = page.getByRole("table", { name: "Decided approval requests" });
    await expect(
      hist
        .getByRole("row")
        .filter({ hasText: "Cancelled" })
        .filter({ hasText: scaleApp.name })
        .first(),
    ).toBeVisible();
  });

  test("a second administrator approves (with a note) and rejects in a second browser", async ({
    browser,
  }) => {
    const ctx2 = await browser.newContext({
      baseURL: BASE,
      viewport: { width: 1360, height: 900 },
    });
    const p2 = await ctx2.newPage();
    watch(p2, "second");
    try {
      await uiLogin(p2, secondName, SECOND_PW);
      await p2.goto("/approvals");
      const c = p2
        .locator("ul li")
        .filter({ hasText: scaleApp.name })
        .filter({ has: p2.getByText("Scale", { exact: true }) });
      await expect(c).toHaveCount(1);
      await expect(c).toContainText("Asked by admin");
      await expect(c.getByRole("button", { name: "Cancel request" })).toHaveCount(0);
      await expect(c.getByRole("button", { name: "Reject" })).toBeVisible();

      // the dialog can be dismissed without deciding
      await c.getByRole("button", { name: "Approve" }).click();
      const dlg = p2.getByRole("dialog", { name: "Approve this request?" });
      await expect(dlg).toContainText("Approving runs it now.");
      await dlg.getByRole("button", { name: "Cancel" }).click();
      await expect(dlg).toHaveCount(0);
      expect(lower((await api.json(await api.get(`/approvals/${ids.scale}`))).status)).toBe(
        "pending",
      );
      await c.getByRole("button", { name: "Approve" }).click();
      await p2.keyboard.press("Escape");
      await expect(dlg).toHaveCount(0);

      // approve with a note: it runs now
      await c.getByRole("button", { name: "Approve" }).click();
      await dlg.getByLabel("Note (optional)").fill(`ui3 approved ${RUN}`);
      await dlg.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(flash(p2, "Request approved.")).toBeVisible();
      await expect(c).toHaveCount(0);
      const done = await api.json(await api.get(`/approvals/${ids.scale}`));
      expect(lower(done.status)).toBe("approved");
      expect(done.decided_by_username).toBe(secondName);
      expect(done.decision_note).toBe(`ui3 approved ${RUN}`);
      await waitFor(async () => {
        const d = await api.json(await api.get(`/deployments/${done.result.deployment_id}`));
        return terminal(d) ? d : null;
      });
      expect((await api.json(await api.get(`/applications/${scaleApp.id}`))).desired_replicas).toBe(
        2,
      );

      // a second request, rejected with a note
      const again = await (
        await api.postWhenIdle(`/applications/${scaleApp.id}/scale`, { desired_replicas: 1 })
      ).json();
      expect(again.approval_required).toBe(true);
      await p2.reload();
      await expect(c).toHaveCount(1);
      await c.getByRole("button", { name: "Reject" }).click();
      const rdlg = p2.getByRole("dialog", { name: "Reject this request?" });
      await rdlg.getByLabel("Note (optional)").fill(`ui3 not now ${RUN}`);
      await rdlg.getByRole("button", { name: "Reject", exact: true }).click();
      await expect(flash(p2, "Request rejected.")).toBeVisible();
      const rej = await api.json(await api.get(`/approvals/${again.approval_id}`));
      expect(lower(rej.status)).toBe("rejected");
      expect(rej.decision_note).toBe(`ui3 not now ${RUN}`);
      expect((await second.post(`/approvals/${again.approval_id}/approve`, {})).status()).toBe(409);
      ids.rejected = again.approval_id;
    } finally {
      await ctx2.close();
    }

    // the requester sees both decisions in History, with who decided and the note
    await page.goto("/approvals");
    await page.getByRole("tab", { name: "History" }).click();
    const hist = page.getByRole("table", { name: "Decided approval requests" });
    const ok = hist.getByRole("row").filter({ hasText: `ui3 approved ${RUN}` });
    await expect(ok).toContainText("Approved");
    await expect(ok).toContainText(secondName);
    await expect(ok).toContainText("deployment_id");
    const no = hist.getByRole("row").filter({ hasText: `ui3 not now ${RUN}` });
    await expect(no).toContainText("Rejected");
    await expect(no).toContainText(secondName);
    await noBadText(page);

    // nothing of mine is pending any more, and the badge agrees with the API
    await page.reload();
    const count = (await api.json(await api.get("/approvals/pending-count"))).count;
    const badge = page
      .getByRole("navigation", { name: "Main navigation" })
      .getByLabel(/pending approval/);
    if (count === 0) await expect(badge).toHaveCount(0);
    else expect(Math.abs((await numberIn(badge)) - count)).toBeLessThanOrEqual(3);
    expect((await pendingFor()).length).toBe(0);
  });

  test("the overview links to approvals and shows the pending count", async () => {
    const extra = await (
      await api.postWhenIdle(`/applications/${scaleApp.id}/scale`, { desired_replicas: 1 })
    ).json();
    expect(extra.approval_required).toBe(true);
    ids.extra = extra.approval_id;
    await page.goto("/");
    const link = page.getByRole("link", { name: "Review pending approvals" });
    await expect(link).toBeVisible();
    await expect(page.getByRole("main").getByLabel(/pending approval/)).toBeVisible();
    const count = (await api.json(await api.get("/approvals/pending-count"))).count;
    expect(
      Math.abs((await numberIn(page.getByRole("main").getByLabel(/pending approval/))) - count),
    ).toBeLessThanOrEqual(3);
    await link.click();
    await expect(page).toHaveURL(/\/approvals$/);
    // cancel it so the badge goes back down
    await card("Scale").getByRole("button", { name: "Cancel request" }).click();
    await expect(flash(page, "Request cancelled.")).toBeVisible();
  });

  test("with a policy that allows self-approval, the API accepts the requester's own approval", async () => {
    const put = await api.put("/approvals/policies", {
      action: "scale",
      application_id: scaleApp.id,
      required: true,
      allow_self_approval: true,
      expires_minutes: 60,
    });
    expect(put.status()).toBe(200);
    const req = await (
      await api.postWhenIdle(`/applications/${scaleApp.id}/scale`, { desired_replicas: 1 })
    ).json();
    expect(req.approval_required).toBe(true);
    const self = await api.post(`/approvals/${req.approval_id}/approve`, { note: "self" });
    expect(self.status(), await self.text()).toBe(200);
    expect(lower((await api.json(await api.get(`/approvals/${req.approval_id}`))).status)).toBe(
      "approved",
    );
  });

  test.fixme(
    "with a policy that allows self-approval, the approvals screen offers the requester an Approve button",
    async () => {
      // BUG: ApprovalsView.tsx hides Approve for own requests unconditionally (`own ? Cancel : Approve`),
      // so a policy with allow_self_approval can never be used from the UI.
      await api.put("/approvals/policies", {
        action: "scale",
        application_id: scaleApp.id,
        required: true,
        allow_self_approval: true,
        expires_minutes: 60,
      });
      await waitFor(
        async () =>
          (
            await api.postWhenIdle(`/applications/${scaleApp.id}/scale`, { desired_replicas: 2 })
          ).status() === 202,
      );
      const pend = (await pendingFor()).find((a) => a.payload.desired_replicas === 2);
      created.approvals.push(pend.id);
      await page.goto(`/approvals?id=${pend.id}`);
      await expect(card("Scale").getByRole("button", { name: "Approve" })).toBeVisible({
        timeout: 5000,
      });
    },
  );
});

// =====================================================================================
// 3. Automation: jobs, channels, rules, deliveries
// =====================================================================================
test.describe("automation", () => {
  const types: Record<string, string> = {};
  const names = {
    backupBad: `ui3 backup missing ${RUN}`,
    backupOk: `ui3 backup ok ${RUN}`,
    digest: `ui3 digest ${RUN}`,
    scale: `ui3 scale ${RUN}`,
    restart: `ui3 rolling ${RUN}`,
    deploy: `ui3 deploy ${RUN}`,
    release: `ui3 release ${RUN}`,
  };
  const jobRow = (name: string) => page.getByRole("row").filter({ hasText: name });
  const jobId = async (name: string) =>
    (await api.json(await api.get("/automation/jobs"))).find((j: any) => j.name === name)
      ?.id as string;
  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), "ui3-backup-"));

  async function addJob(o: {
    name: string;
    type: string;
    app?: string;
    fields?: Record<string, string>;
    cron?: string;
    tz?: string;
    enabled?: boolean;
    uncheck?: string;
  }) {
    await page.getByRole("button", { name: "Add job" }).click();
    const dlg = page.getByRole("dialog", { name: "New scheduled job" });
    await dlg.getByLabel("Name", { exact: true }).fill(o.name);
    await dlg.getByLabel("Job type").selectOption({ label: types[o.type]! });
    if (o.app) await dlg.locator("select").nth(1).selectOption({ label: o.app });
    for (const [label, value] of Object.entries(o.fields ?? {}))
      await dlg.getByLabel(label).fill(value);
    if (o.uncheck) await dlg.getByLabel(o.uncheck).uncheck();
    if (o.cron) await dlg.getByLabel("Cron expression").fill(o.cron);
    if (o.tz) await dlg.getByLabel("Timezone").fill(o.tz);
    if (o.enabled === false) await dlg.getByLabel("Enabled").uncheck();
    await expect(dlg.locator("#job-cron-preview")).toContainText("Next runs:");
    await dlg.getByRole("button", { name: "Create job" }).click();
    await expect(dlg).toHaveCount(0);
    await expect(flash(page, `Job "${o.name}" created.`)).toBeVisible();
    created.jobs.push(await jobId(o.name));
    return jobRow(o.name);
  }

  test("jobs tab: the dialog offers every job type, previews the schedule and rejects a bad one", async () => {
    for (const t of await api.json(await api.get("/automation/job-types")))
      types[t.job_type] = t.label;
    expect(Object.keys(types)).toEqual(
      expect.arrayContaining([
        "backup_check",
        "scale",
        "digest",
        "deploy",
        "release",
        "rolling_restart",
      ]),
    );

    await page.goto("/automation");
    await expect(page.getByRole("tab", { name: "Jobs" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Add job" }).click();
    const dlg = page.getByRole("dialog", { name: "New scheduled job" });
    const preview = dlg.locator("#job-cron-preview");
    await expect(dlg.getByLabel("Job type").locator("option")).toHaveText([
      "Choose…",
      ...Object.values(types),
    ]);
    await expect(preview).toContainText("Next runs:"); // default 0 2 * * *
    await expect(preview).toContainText("Daily at 02:00");

    // presets
    await dlg.getByRole("button", { name: "Every 6 hours" }).click();
    await expect(dlg.getByLabel("Cron expression")).toHaveValue("0 */6 * * *");
    await expect(dlg.getByRole("button", { name: "Every 6 hours" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(preview).toContainText("Every 6 hours");
    await expect(preview.locator("li")).toHaveCount(3);

    // a valid expression with a timezone
    await dlg.getByLabel("Cron expression").fill("30 3 * * 1-5");
    await dlg.getByLabel("Timezone").fill("Asia/Kolkata");
    await expect(preview).toContainText("Weekdays at 03:30");
    await expect(preview.locator("li")).toHaveCount(3);

    // bad expression and bad timezone show an error instead of run times
    await dlg.getByLabel("Cron expression").fill("every day");
    await expect(preview.locator("span")).not.toBeEmpty();
    await expect(preview.locator("li")).toHaveCount(0);
    await expect(preview).not.toContainText("Next runs");
    await dlg.getByLabel("Cron expression").fill("30 3 * * *");
    await dlg.getByLabel("Timezone").fill("Mars/Olympus");
    await expect(preview).not.toContainText("Next runs");
    await expect(preview.locator("li")).toHaveCount(0);
    await dlg.getByLabel("Timezone").fill("UTC");

    // the server refuses a bad schedule at save time
    ignore(/422|400/);
    await dlg.getByLabel("Name", { exact: true }).fill(`ui3 bad ${RUN}`);
    await dlg.getByLabel("Job type").selectOption({ label: types.digest! });
    await dlg.getByLabel("Cron expression").fill("every day");
    await dlg.getByRole("button", { name: "Create job" }).click();
    await expect(dlg.getByRole("alert")).not.toBeEmpty();
    await expect(dlg).toBeVisible();
    // Escape closes, nothing was created
    await page.keyboard.press("Escape");
    await expect(dlg).toHaveCount(0);
    expect(
      (await api.json(await api.get("/automation/jobs"))).some(
        (j: any) => j.name === `ui3 bad ${RUN}`,
      ),
    ).toBe(false);
  });

  test("jobs tab: create one job of every type through the dialog", async () => {
    await page.goto("/automation");
    fs.writeFileSync(path.join(backupDir, `db-${RUN}.dump`), Buffer.alloc(20_000, 1));

    const missing = path.join(os.tmpdir(), `ui3-no-such-dir-${RUN}`);
    const r1 = await addJob({
      name: names.backupBad,
      type: "backup_check",
      fields: { "Backup directory": missing },
      cron: "30 3 * * *",
      tz: "Asia/Kolkata",
    });
    await expect(r1).toContainText("Daily at 03:30");
    await expect(r1).toContainText("30 3 * * * (Asia/Kolkata)");
    await expect(r1).toContainText("Never run");
    await addJob({
      name: names.backupOk,
      type: "backup_check",
      fields: { "Backup directory": backupDir, "File pattern": "*.dump" },
      uncheck: "Verify the backup contents",
      cron: "0 5 * * *",
    });
    await addJob({
      name: names.digest,
      type: "digest",
      fields: { "Days to summarise": "7" },
      cron: "0 8 * * 1",
    });
    const scaleRow = await addJob({
      name: names.scale,
      type: "scale",
      app: scaleApp.name,
      fields: { "Desired replicas": "1" },
      cron: "0 6 * * *",
    });
    await expect(scaleRow).toContainText(scaleApp.name);
    await addJob({
      name: names.restart,
      type: "rolling_restart",
      app: scaleApp.name,
      fields: { "Pause between instances": "0" },
      cron: "0 4 1 * *",
      enabled: false,
    });
    await addJob({
      name: names.deploy,
      type: "deploy",
      app: scaleApp.name,
      cron: "0 1 * * 0",
      enabled: false,
    });
    await addJob({
      name: names.release,
      type: "release",
      app: scaleApp.name,
      cron: "0 1 * * 6",
      enabled: false,
    });

    const jobs = await api.json(await api.get("/automation/jobs"));
    const by = (n: string) => jobs.find((j: any) => j.name === n);
    expect(by(names.backupBad)).toMatchObject({
      job_type: "backup_check",
      timezone: "Asia/Kolkata",
      cron: "30 3 * * *",
      enabled: true,
    });
    expect(by(names.backupBad).params.directory).toBe(missing);
    expect(by(names.backupOk).params).toMatchObject({ pattern: "*.dump", verify_contents: false });
    expect(by(names.digest).params.days).toBe(7);
    expect(by(names.scale)).toMatchObject({ job_type: "scale", application_id: scaleApp.id });
    expect(by(names.scale).params.desired_replicas).toBe(1);
    expect(by(names.restart)).toMatchObject({ job_type: "rolling_restart", enabled: false });
    expect(by(names.deploy)).toMatchObject({ job_type: "deploy", application_id: scaleApp.id });
    expect(by(names.release)).toMatchObject({ job_type: "release", application_id: scaleApp.id });
    // disabled jobs show "Paused" instead of a next run
    await expect(jobRow(names.restart)).toContainText("Paused");
    await expect(page.getByRole("switch", { name: `Enable ${names.restart}` })).not.toBeChecked();
    await expect(page.getByRole("switch", { name: `Enable ${names.digest}` })).toBeChecked();
    await noBadText(page);
  });

  test("jobs tab: run now shows the result, history lists the run", async () => {
    await page.goto("/automation");
    await expect(jobRow(names.backupBad)).toBeVisible();
    // a failing job
    await page.getByRole("button", { name: `Run ${names.backupBad} now` }).click();
    await expect(flash(page, new RegExp(`"${names.backupBad}" ran: Failed`))).toBeVisible();
    await expect(jobRow(names.backupBad)).toContainText("Failed");
    await expect(jobRow(names.backupBad)).not.toContainText("Never run");
    // a passing job
    await page.getByRole("button", { name: `Run ${names.backupOk} now` }).click();
    await expect(flash(page, new RegExp(`"${names.backupOk}" ran: Succeeded`))).toBeVisible();
    await page.getByRole("button", { name: `Run ${names.digest} now` }).click();
    await expect(flash(page, new RegExp(`"${names.digest}" ran: Succeeded`))).toBeVisible();

    // run history (a job that never ran says so)
    await jobRow(names.restart).getByRole("button", { name: "History" }).click();
    await expect(page.getByText("This job has not run yet.")).toBeVisible();
    await page.getByRole("button", { name: "Close history" }).click();
    await jobRow(names.backupBad).getByRole("button", { name: "History" }).click();
    const hist = page.getByRole("list", { name: `Run history for ${names.backupBad}` });
    await expect(hist.getByRole("listitem")).toHaveCount(1);
    await expect(hist.getByRole("listitem").first()).toContainText("Failed");
    await expect(hist.getByRole("listitem").first()).toContainText("by admin");
    await page.getByRole("button", { name: `Run ${names.backupBad} now` }).click();
    await expect(hist.getByRole("listitem")).toHaveCount(2);
    expect(
      (await api.json(await api.get(`/automation/jobs/${await jobId(names.backupBad)}/runs`)))
        .length,
    ).toBe(2);
    await page.getByRole("button", { name: "Close history" }).click();
    await expect(hist).toHaveCount(0);

    // a scale job under an approval policy waits for approval instead of running
    const pol = await api.put("/approvals/policies", {
      action: "scale",
      application_id: scaleApp.id,
      required: true,
      allow_self_approval: false,
      expires_minutes: 30,
    });
    expect(pol.status()).toBe(200);
    try {
      await page.getByRole("button", { name: `Run ${names.scale} now` }).click();
      await expect(
        flash(page, new RegExp(`"${names.scale}" ran: Waiting for approval`)),
      ).toBeVisible();
      const link = page.getByRole("link", { name: "Open approval request" }).first();
      await expect(link).toHaveAttribute("href", /\/approvals\?id=/);
      const href = await link.getAttribute("href");
      const id = new URL(href!, BASE).searchParams.get("id")!;
      const appr = await api.json(await api.get(`/approvals/${id}`));
      expect(lower(appr.status)).toBe("pending");
      expect(appr.origin).toBe("schedule");
      created.approvals.push(id);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/approvals\\?id=${id}`));
      await expect(page.getByText("Scheduled.")).toBeVisible();
      await api.post(`/approvals/${id}/cancel`);
    } finally {
      for (const p of await api.json(await api.get("/approvals/policies")))
        if (p.application_id === scaleApp.id) await api.del(`/approvals/policies/${p.id}`);
    }
  });

  test("jobs tab: edit, pause/resume and delete with confirmation", async () => {
    await page.goto("/automation");
    await page.getByRole("button", { name: `Edit ${names.digest}` }).click();
    const dlg = page.getByRole("dialog", { name: "Edit scheduled job" });
    await expect(dlg).toContainText("(the type and application cannot be changed");
    await expect(dlg.getByLabel("Job type")).toHaveCount(0);
    await expect(dlg.getByLabel("Days to summarise")).toHaveValue("7");
    const renamed = `${names.digest} edited`;
    await dlg.getByLabel("Name", { exact: true }).fill(renamed);
    await dlg.getByLabel("Days to summarise").fill("14");
    await dlg.getByLabel("Cron expression").fill("15 9 * * 1-5");
    await dlg.getByLabel("Timezone").fill("Europe/London");
    await dlg.getByRole("button", { name: "Save changes" }).click();
    await expect(flash(page, `Job "${renamed}" updated.`)).toBeVisible();
    await expect(jobRow(renamed)).toContainText("Weekdays at 09:15");
    await expect(jobRow(renamed)).toContainText("(Europe/London)");
    const job = (await api.json(await api.get("/automation/jobs"))).find(
      (x: any) => x.name === renamed,
    );
    expect(job.params.days).toBe(14);
    expect(job.cron).toBe("15 9 * * 1-5");

    // pause and resume
    const sw = page.getByRole("switch", { name: `Enable ${renamed}` });
    await sw.click();
    await expect(flash(page, `Job "${renamed}" disabled.`)).toBeVisible();
    await expect(jobRow(renamed)).toContainText("Paused");
    expect(
      (await api.json(await api.get("/automation/jobs"))).find((x: any) => x.name === renamed)
        .enabled,
    ).toBe(false);
    await sw.click();
    await expect(flash(page, `Job "${renamed}" enabled.`)).toBeVisible();
    await expect(jobRow(renamed)).not.toContainText("Paused");

    // delete: keep first, then delete
    await page.getByRole("button", { name: `Delete ${renamed}` }).click();
    const del = page.getByRole("dialog", { name: "Delete this job?" });
    await expect(del).toContainText("cannot be undone");
    await del.getByRole("button", { name: "Keep job" }).click();
    await expect(jobRow(renamed)).toHaveCount(1);
    await page.getByRole("button", { name: `Delete ${renamed}` }).click();
    await del.getByRole("button", { name: "Delete job" }).click();
    await expect(flash(page, `Job "${renamed}" deleted.`)).toBeVisible();
    await expect(jobRow(renamed)).toHaveCount(0);
    expect(
      (await api.json(await api.get("/automation/jobs"))).some((x: any) => x.id === job.id),
    ).toBe(false);
  });

  // ---- channels ----
  const ch = {
    hook: `ui3 hook ${RUN}`,
    dead: `ui3 dead hook ${RUN}`,
    slack: `ui3 slack ${RUN}`,
    teams: `ui3 teams ${RUN}`,
    email: `ui3 email ${RUN}`,
  };
  const chCard = (name: string) => page.locator("ul li").filter({ hasText: name });
  const chId = async (name: string) =>
    (await api.json(await api.get("/notification-channels"))).find((c: any) => c.name === name)
      ?.id as string;
  const addChannel = async (type: string, name: string, fill: (d: Locator) => Promise<void>) => {
    await page.getByRole("button", { name: "Add channel" }).click();
    const dlg = page.getByRole("dialog", { name: "Add channel" });
    await dlg.getByLabel("Name", { exact: true }).fill(name);
    await dlg.getByLabel("Channel type").selectOption({ label: type });
    await fill(dlg);
    await dlg.getByRole("button", { name: "Add channel" }).click();
    await expect(dlg).toHaveCount(0);
    await expect(flash(page, `Channel "${name}" added.`)).toBeVisible();
    created.channels.push(await chId(name));
  };

  test("channels tab: webhook validation errors, creation, test delivery and the secret never being shown", async () => {
    await page.goto("/automation?tab=channels");
    await expect(page.getByRole("tab", { name: "Channels & rules" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // validation: a bad URL is refused by the server, with a readable message
    ignore(/422|400/);
    await page.getByRole("button", { name: "Add channel" }).click();
    const dlg = page.getByRole("dialog", { name: "Add channel" });
    await expect(dlg.getByLabel("Channel type").locator("option")).toHaveText([
      "Email",
      "Webhook",
      "Slack",
      "Microsoft Teams",
    ]);
    await dlg.getByLabel("Name", { exact: true }).fill(ch.hook);
    await dlg.getByLabel("Channel type").selectOption({ label: "Webhook" });
    await dlg.getByLabel("Webhook URL").fill("not a url");
    await dlg.getByRole("button", { name: "Add channel" }).click();
    await expect(dlg.getByRole("alert")).not.toBeEmpty();
    await expect(dlg).toBeVisible();
    // the URL field is write-only (a password field)
    await expect(dlg.getByLabel("Webhook URL")).toHaveAttribute("type", "password");
    await dlg.getByLabel("Webhook URL").fill(sinkUrl);
    await dlg.getByLabel("Signing secret").fill("shh-ui3-secret-value");
    await dlg.getByRole("button", { name: "Add channel" }).click();
    await expect(dlg).toHaveCount(0);
    await expect(flash(page, `Channel "${ch.hook}" added.`)).toBeVisible();
    created.channels.push(await chId(ch.hook));

    const card = chCard(ch.hook);
    await expect(card).toContainText("Webhook");
    await expect(card).toContainText("Nothing sent yet");
    // secrets never echoed: not on the page, not in the API
    const html = await page.content();
    expect(html).not.toContain("shh-ui3-secret-value");
    expect(html).not.toContain(`ui3-hook-${RUN}`);
    const listed = JSON.stringify(await api.json(await api.get("/notification-channels")));
    expect(listed).not.toContain("shh-ui3-secret-value");
    expect(listed).not.toContain(`ui3-hook-${RUN}`);

    // test message: delivered, and signed
    const before = sinkReceived.length;
    await page.getByRole("button", { name: `Test ${ch.hook}` }).click();
    await expect(card.getByRole("status")).toContainText("Test message delivered.");
    await expect.poll(() => sinkReceived.length).toBeGreaterThan(before);
    const sig = Object.entries(sinkReceived.at(-1)!.headers).find(([k]) =>
      k.includes("signature"),
    )?.[1];
    expect(sig).toBeTruthy();
    await expect(card).toContainText(/Last sent/);
  });

  test("channels tab: slack, teams, email channels; failing tests show the error", async () => {
    await page.goto("/automation?tab=channels");
    ignore(/422|400/);
    await addChannel("Slack", ch.slack, async (d) => {
      await expect(d.getByLabel("Slack incoming-webhook URL")).toBeVisible();
      await expect(d.getByLabel("Signing secret")).toHaveCount(0);
      await d.getByLabel("Slack incoming-webhook URL").fill(`${sinkUrl}-slack`);
    });
    await addChannel("Microsoft Teams", ch.teams, async (d) => {
      await d.getByLabel("Microsoft Teams incoming-webhook URL").fill(`${sinkUrl}-teams`);
    });
    await expect(chCard(ch.slack)).toContainText("Slack");
    await expect(chCard(ch.teams)).toContainText("Microsoft Teams");

    // an unreachable webhook: the test failure is shown
    await addChannel("Webhook", ch.dead, async (d) => {
      await d.getByLabel("Webhook URL").fill("http://127.0.0.1:9/never");
    });
    await page.getByRole("button", { name: `Test ${ch.dead}` }).click();
    await expect(chCard(ch.dead).getByRole("status")).toContainText("Test failed:");
    await expect(chCard(ch.dead)).toContainText("Last error:");

    // email: server-side validation of recipients, then a real (unreachable) SMTP host
    await page.getByRole("button", { name: "Add channel" }).click();
    const dlg = page.getByRole("dialog", { name: "Add channel" });
    await dlg.getByLabel("Name", { exact: true }).fill(ch.email);
    await dlg.getByLabel("Channel type").selectOption({ label: "Email" });
    await expect(dlg.getByLabel("SMTP host")).toBeVisible();
    await expect(dlg.getByLabel("Port")).toHaveValue("587");
    await dlg.getByLabel("SMTP host").fill("127.0.0.1");
    await dlg.getByLabel("Port").fill("9");
    await dlg.getByLabel("Connection security").selectOption("none");
    await dlg.getByLabel("From address").fill("healer@example.com");
    await dlg.getByLabel("Send to").fill("not-an-email");
    await dlg.getByRole("button", { name: "Add channel" }).click();
    await expect(dlg.getByRole("alert")).not.toBeEmpty();
    await dlg.getByLabel("Send to").fill("ops@example.com, oncall@example.com");
    await dlg.getByLabel("Password", { exact: true }).fill("smtp-ui3-password");
    await dlg.getByRole("button", { name: "Add channel" }).click();
    await expect(dlg).toHaveCount(0);
    created.channels.push(await chId(ch.email));
    expect(await page.content()).not.toContain("smtp-ui3-password");
    expect(JSON.stringify(await api.json(await api.get("/notification-channels")))).not.toContain(
      "smtp-ui3-password",
    );
    await page.getByRole("button", { name: `Test ${ch.email}` }).click();
    await expect(chCard(ch.email).getByRole("status")).toContainText("Test failed:");
  });

  test("channels tab: edit keeps secrets, disable shows a badge, delete asks first", async () => {
    await page.goto("/automation?tab=channels");
    await page.getByRole("button", { name: `Edit ${ch.hook}` }).click();
    const dlg = page.getByRole("dialog", { name: "Edit channel" });
    await expect(dlg).toContainText("Type: Webhook");
    await expect(dlg.getByLabel("Channel type")).toHaveCount(0);
    await expect(dlg.getByLabel("Webhook URL")).toHaveValue("");
    await expect(dlg.getByLabel("Webhook URL")).toHaveAttribute(
      "placeholder",
      "Leave blank to keep",
    );
    await expect(dlg.getByLabel("Signing secret")).toHaveAttribute(
      "placeholder",
      "Leave blank to keep",
    );
    const dialogHtml = await dlg.innerHTML();
    expect(dialogHtml).not.toContain("shh-ui3-secret-value");
    expect(dialogHtml).not.toContain(`ui3-hook-${RUN}`);
    const renamed = `${ch.hook} edited`;
    await dlg.getByLabel("Name", { exact: true }).fill(renamed);
    await dlg.getByLabel("Enabled").uncheck();
    await dlg.getByRole("button", { name: "Save changes" }).click();
    await expect(flash(page, `Channel "${renamed}" updated.`)).toBeVisible();
    await expect(chCard(renamed)).toContainText("Disabled");
    const c = (await api.json(await api.get("/notification-channels"))).find(
      (x: any) => x.name === renamed,
    );
    expect(c.enabled).toBe(false);

    // re-enable; the saved URL and secret still work without being re-entered
    await page.getByRole("button", { name: `Edit ${renamed}` }).click();
    await dlg.getByLabel("Enabled").check();
    await dlg.getByRole("button", { name: "Save changes" }).click();
    await expect(chCard(renamed)).not.toContainText("Disabled");
    const before = sinkReceived.length;
    await page.getByRole("button", { name: `Test ${renamed}` }).click();
    await expect(chCard(renamed).getByRole("status")).toContainText("Test message delivered.");
    await expect.poll(() => sinkReceived.length).toBeGreaterThan(before);
    expect(Object.keys(sinkReceived.at(-1)!.headers).some((k) => k.includes("signature"))).toBe(
      true,
    );
    ch.hook = renamed;

    // delete (the slack channel): keep, then delete
    await page.getByRole("button", { name: `Delete ${ch.slack}` }).click();
    const del = page.getByRole("dialog", { name: "Delete this channel?" });
    await expect(del).toContainText(ch.slack);
    await del.getByRole("button", { name: "Keep it" }).click();
    await expect(chCard(ch.slack)).toHaveCount(1);
    await page.getByRole("button", { name: `Delete ${ch.slack}` }).click();
    await del.getByRole("button", { name: "Delete" }).click();
    await expect(flash(page, `Channel "${ch.slack}" deleted.`)).toBeVisible();
    await expect(chCard(ch.slack)).toHaveCount(0);
  });

  test("channels tab: add a rule (pattern, minimum severity, application), toggle it and delete it", async () => {
    await page.goto("/automation?tab=channels");
    await expect(page.getByRole("button", { name: "Add rule" })).toBeEnabled();
    await page.getByRole("button", { name: "Add rule" }).click();
    const dlg = page.getByRole("dialog", { name: "Add notification rule" });
    await dlg.getByLabel("Send to channel").selectOption({ label: ch.hook });
    await expect(dlg.getByLabel("Event pattern")).toHaveValue("*");
    await dlg.getByRole("button", { name: "approval.requested" }).click();
    await expect(dlg.getByLabel("Event pattern")).toHaveValue("approval.requested");
    await dlg.getByRole("button", { name: "* (everything)" }).click();
    await expect(dlg.getByLabel("Event pattern")).toHaveValue("*");
    await dlg.getByLabel("Event pattern").fill("incident.*");
    await dlg.getByLabel("Minimum severity").selectOption({ label: "Critical" });
    await dlg.getByLabel("Application (optional)").selectOption({ label: appB.name });
    await dlg.getByRole("button", { name: "Add rule" }).click();
    await expect(flash(page, "Rule added.")).toBeVisible();
    const row = page
      .getByRole("row")
      .filter({ hasText: ch.hook })
      .filter({ hasText: "incident.*" });
    await expect(row).toContainText("critical");
    await expect(row).toContainText(appB.name);
    const rules = await api.json(await api.get("/notification-channels/rules/all"));
    const rule = rules.find(
      (r: any) => r.channel_name === ch.hook && r.event_pattern === "incident.*",
    );
    expect(rule).toMatchObject({
      min_severity: "critical",
      application_id: appB.id,
      enabled: true,
    });

    // toggle
    const sw = row.getByRole("switch");
    await sw.click();
    await expect
      .poll(
        async () =>
          (await api.json(await api.get("/notification-channels/rules/all"))).find(
            (r: any) => r.id === rule.id,
          ).enabled,
      )
      .toBe(false);
    await sw.click();
    await expect
      .poll(
        async () =>
          (await api.json(await api.get("/notification-channels/rules/all"))).find(
            (r: any) => r.id === rule.id,
          ).enabled,
      )
      .toBe(true);

    // delete
    await row.getByRole("button", { name: /^Delete rule/ }).click();
    const del = page.getByRole("dialog", { name: "Delete this rule?" });
    await expect(del).toContainText("will no longer go to");
    await del.getByRole("button", { name: "Keep it" }).click();
    await expect(row).toHaveCount(1);
    await row.getByRole("button", { name: /^Delete rule/ }).click();
    await del.getByRole("button", { name: "Delete" }).click();
    await expect(flash(page, "Rule deleted.")).toBeVisible();
    await expect(row).toHaveCount(0);
  });

  test("delivery log: a real incident reaches the webhook, the dead endpoint shows its error", async () => {
    // two rules: the live sink and the dead endpoint, for every new incident
    await page.goto("/automation?tab=channels");
    for (const name of [ch.hook, ch.dead]) {
      await page.getByRole("button", { name: "Add rule" }).click();
      const dlg = page.getByRole("dialog", { name: "Add notification rule" });
      await dlg.getByLabel("Send to channel").selectOption({ label: name });
      await dlg.getByLabel("Event pattern").fill("incident.opened");
      await dlg.getByLabel("Minimum severity").selectOption({ label: "Info" });
      await dlg.getByRole("button", { name: "Add rule" }).click();
      await expect(flash(page, "Rule added.")).toBeVisible();
    }
    const before = sinkReceived.length;
    const c = await makeIncident(api, state().serverId, `UI3 IncC ${RUN}`, ports(10, 3));
    instancePorts.push(c.instance.port);
    await expect
      .poll(() => sinkReceived.some((r, i) => i >= before && r.body.includes(`UI3 IncC ${RUN}`)), {
        timeout: 60_000,
      })
      .toBe(true);

    await page.getByRole("tab", { name: "Delivery log" }).click();
    await expect(page.getByRole("heading", { name: "Recent deliveries" })).toBeVisible();
    const mine = (name: string) =>
      page
        .getByRole("row")
        .filter({ hasText: name })
        .filter({ hasText: `UI3 IncC ${RUN}` });
    await expect(async () => {
      await page.getByRole("button", { name: "Refresh" }).click();
      await expect(mine(ch.hook)).toHaveCount(1, { timeout: 2000 });
    }).toPass({ timeout: 40_000 });
    await expect(mine(ch.hook)).toContainText("incident.opened");
    await expect(mine(ch.hook)).toContainText("Sent");
    await expect(async () => {
      await page.getByRole("button", { name: "Refresh" }).click();
      await expect(mine(ch.dead)).toHaveCount(1, { timeout: 2000 });
    }).toPass({ timeout: 40_000 });
    await expect(mine(ch.dead)).toContainText(/Pending|Failed/);
    await expect(mine(ch.dead)).not.toContainText("Sent");
    const dead = (
      await api.json(await api.get("/notification-channels/deliveries/recent?limit=100"))
    ).find((d: any) => d.channel_name === ch.dead && d.subject.includes(`UI3 IncC ${RUN}`));
    expect(dead.error).toBeTruthy();
    await expect(mine(ch.dead)).toContainText(String(dead.error).slice(0, 12));
    await noBadText(page);
  });
});

// =====================================================================================
// 4. Reports
// =====================================================================================
test.describe("reports", () => {
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  const panel = () => page.getByRole("tabpanel");

  test("overview: stats, period selector, sortable table, CSV export", async () => {
    await page.goto("/reports");
    await expect(page.getByRole("heading", { name: "Reports", level: 1 })).toBeVisible();
    await expect(tab("Overview")).toHaveAttribute("aria-selected", "true");
    for (const label of [
      "Availability",
      "Incidents",
      "Avg time to recover",
      "Auto-recovery rate",
      "Deployments",
      "Approval wait",
    ]) {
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
      await expect(panel().getByRole("group", { name: "Incidents" })).toContainText(
        String(summary.incidents.total),
      );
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
    const inc = table.getByRole("columnheader", { name: /Incidents/ });
    await inc.getByRole("button").click();
    await expect(inc).toHaveAttribute("aria-sort", "ascending");
    await inc.getByRole("button").click();
    await expect(inc).toHaveAttribute("aria-sort", "descending");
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
      "application,availability_pct,checks,avg_response_ms,incidents,open_incidents,mttr_seconds,deployments,failed_deployments",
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

  test("the overview page cards reflect the current incident and notification counts", async () => {
    await page.goto("/");
    const unread = (await api.json(await api.get("/notifications"))).filter(
      (n: any) => !n.read_at,
    ).length;
    const card = page
      .locator(".healer-card")
      .filter({ has: page.getByText("Unread notifications", { exact: true }) });
    await expect(card).toBeVisible();
    expect(Math.abs((await numberIn(card.locator("div").nth(1))) - unread)).toBeLessThanOrEqual(5);
    await expect(page.getByRole("region", { name: "Active incidents" })).toContainText(
      /\d+ active/,
    );
    await noBadText(page);
  });
});

// =====================================================================================
// 5. Phone width: no sideways scrolling, no console errors
// =====================================================================================
test.describe("responsive", () => {
  test("operations pages fit a 390px screen", async () => {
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
      await visit("/incidents");
      await visit(`/incidents/${incB.id}`);
      await visit("/approvals");
      await visit("/approvals", click("tab", "History"));
      await visit("/approvals", click("tab", "Policies"));
      await visit("/automation");
      await visit("/automation?tab=channels");
      await visit("/automation?tab=deliveries");
      await visit("/automation", async () => {
        await page.getByRole("button", { name: "Add job" }).click();
        await noSideScroll(page);
        const box = await page.getByRole("dialog").boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(391);
        await page.keyboard.press("Escape");
      });
      for (const t of ["Overview", "Availability", "Capacity", "Cost"])
        await visit("/reports", click("tab", t));
    } finally {
      await page.setViewportSize({ width: 1360, height: 900 });
    }
  });
});
