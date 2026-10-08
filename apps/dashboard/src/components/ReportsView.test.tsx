import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProvider } from "./CurrentUserProvider";
import { ReportsView } from "./ReportsView";
import { csvEscape, summaryCsv, toCsv, type ReportSummary } from "@/lib/reports";

function summary(over: Partial<ReportSummary> = {}): ReportSummary {
  return {
    period: { days: 30, from: "2026-01-01", to: "2026-01-31" },
    overall_availability_pct: 99.95,
    incidents: {
      total: 7,
      open: 2,
      by_severity: { info: 1, warning: 4, critical: 2 },
      resolved: 5,
      auto_recovered: 3,
      auto_recovery_rate_pct: 60,
      mttr_seconds: 240,
      longest_seconds: 9000,
      mtbf_seconds: 5000,
    },
    deployments: {
      total: 12,
      succeeded: 11,
      failed: 1,
      failure_rate_pct: 8.3,
      avg_duration_seconds: 90,
      by_kind: {},
    },
    approvals: { total: 3, by_status: {}, avg_wait_seconds: 9000 },
    applications: [
      {
        id: "app-1",
        name: "shop",
        availability_pct: 99.95,
        checks: 100,
        avg_response_ms: 120,
        incidents: 3,
        open_incidents: 1,
        mttr_seconds: 240,
        deployments: 5,
        failed_deployments: 1,
      },
      {
        id: "app-2",
        name: "blog",
        availability_pct: 97,
        checks: 100,
        avg_response_ms: 80,
        incidents: 1,
        open_incidents: 0,
        mttr_seconds: null,
        deployments: 2,
        failed_deployments: 0,
      },
    ],
    ...over,
  };
}

type Handler = (url: string, init?: RequestInit) => { ok: boolean; status?: number; body: unknown };

function stub(handler: Handler) {
  const fetchMock = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
    const r = handler(url, init);
    const response = {
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 400),
      json: async () => r.body,
      clone: () => response,
    };
    return response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderView(roles: string[] = ["Administrator"]) {
  return render(
    <CurrentUserProvider user={{ id: "u1", username: "bob", roles }}>
      <ReportsView />
    </CurrentUserProvider>,
  );
}

function callsTo(fetchMock: ReturnType<typeof vi.fn>, fragment: string, method = "GET"): any[][] {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).includes(fragment) && (init?.method ?? "GET") === method,
  );
}

const costBody = {
  currency: "USD",
  mixed_currencies: false,
  servers: [
    {
      server_id: "s-1",
      name: "edge-1",
      monthly_cost: 20,
      currency: "USD",
      running_instances: 0,
      idle: true,
    },
  ],
  applications: [{ id: "app-1", name: "shop", monthly_cost: 20 }],
  total_monthly_cost: 20,
};

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("ReportsView", () => {
  it("renders headline stat cards and the application table", async () => {
    stub(() => ({ ok: true, body: summary() }));
    renderView();
    const avail = await screen.findByRole("group", { name: "Availability" });
    expect(within(avail).getByText(/99\.95%/)).toBeInTheDocument();
    const incidents = screen.getByRole("group", { name: "Incidents" });
    expect(within(incidents).getByText("7")).toBeInTheDocument();
    expect(within(incidents).getByText(/2 open/)).toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Avg time to recover" })).getByText("4 min"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Auto-recovery rate" })).getByText("60%"),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Approval wait" })).getByText("2.5 h"),
    ).toBeInTheDocument();
    expect(screen.getByRole("row", { name: /shop/ })).toBeInTheDocument();
  });

  it("sorts the application table", async () => {
    stub(() => ({ ok: true, body: summary() }));
    renderView();
    await screen.findByRole("row", { name: /shop/ });
    const names = () => screen.getAllByRole("rowheader").map((r) => r.textContent);
    expect(names()).toEqual(["blog", "shop"]);
    fireEvent.click(screen.getByRole("button", { name: /availability$/i }));
    expect(names()).toEqual(["blog", "shop"]);
    fireEvent.click(screen.getByRole("button", { name: /availability/i }));
    expect(names()).toEqual(["shop", "blog"]);
  });

  it("refetches with days=7 when the period changes", async () => {
    const fetchMock = stub(() => ({ ok: true, body: summary() }));
    renderView();
    await screen.findByRole("group", { name: "Availability" });
    expect(callsTo(fetchMock, "/reports/summary?days=30")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText(/period/i), { target: { value: "7" } });
    await waitFor(() => expect(callsTo(fetchMock, "/reports/summary?days=7")).toHaveLength(1));
  });

  it("shows the empty state when no checks exist", async () => {
    stub(() => ({
      ok: true,
      body: summary({
        overall_availability_pct: null,
        applications: [
          {
            id: "a",
            name: "new",
            availability_pct: null,
            checks: 0,
            avg_response_ms: null,
            incidents: 0,
            open_incidents: 0,
            mttr_seconds: null,
            deployments: 0,
            failed_deployments: 0,
          },
        ],
      }),
    }));
    renderView();
    expect(await screen.findByText(/No health checks recorded yet/)).toBeInTheDocument();
  });

  it("shows an error state", async () => {
    stub(() => ({ ok: false, status: 500, body: {} }));
    renderView();
    expect(await screen.findByText(/Could not load report/)).toBeInTheDocument();
  });

  it("shows capacity warnings and trend text, honouring ?tab=", async () => {
    window.history.replaceState({}, "", "/reports?tab=capacity");
    stub(() => ({
      ok: true,
      body: [
        {
          server_id: "s-1",
          name: "edge-1",
          latest: null,
          series: [
            {
              day: "2026-01-01",
              cpu_avg: 10,
              cpu_max: 30,
              memory_avg: 40,
              memory_max: 50,
              disk_avg: 70,
              disk_max: 71,
            },
            {
              day: "2026-01-02",
              cpu_avg: null,
              cpu_max: null,
              memory_avg: null,
              memory_max: null,
              disk_avg: null,
              disk_max: null,
            },
          ],
          cpu_trend_per_day: 0,
          memory_trend_per_day: 0.2,
          disk_trend_per_day: 0.8,
          disk_days_to_full: 45,
          warnings: ["Disk will be full in about 45 days"],
        },
      ],
    }));
    renderView();
    expect(await screen.findByText("Disk will be full in about 45 days")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Capacity" })).toHaveAttribute("aria-selected", "true");
    expect(
      screen.getByText(/disk growing 0\.8 points\/day — about 45 days until full/i),
    ).toBeInTheDocument();
    expect(screen.getByRole("img", { name: /CPU usage for edge-1/ })).toBeInTheDocument();
  });

  it("renders the availability tab with gaps", async () => {
    stub((url) =>
      url.includes("/reports/availability")
        ? {
            ok: true,
            body: {
              "app-1": {
                checks: 10,
                healthy: 9,
                availability_pct: 90,
                avg_response_ms: 150,
                series: [
                  { day: "2026-01-01", availability_pct: 100, checks: 5 },
                  { day: "2026-01-02", availability_pct: null, checks: 0 },
                ],
              },
            },
          }
        : { ok: true, body: summary() },
    );
    renderView();
    fireEvent.click(screen.getByRole("tab", { name: "Availability" }));
    expect(
      await screen.findByRole("img", { name: /Daily availability for shop/ }),
    ).toBeInTheDocument();
    expect(screen.getByText(/avg response 150 ms/)).toBeInTheDocument();
  });

  it("moves between tabs with the arrow keys", async () => {
    stub(() => ({ ok: true, body: summary() }));
    renderView();
    const overview = screen.getByRole("tab", { name: "Overview" });
    fireEvent.keyDown(overview, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Availability" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("edits a server cost with the expected PUT body", async () => {
    window.history.replaceState({}, "", "/reports?tab=cost");
    const fetchMock = stub((_url, init) =>
      init?.method === "PUT"
        ? { ok: true, body: { server_id: "s-1", monthly_cost: 25.5, currency: "EUR" } }
        : { ok: true, body: costBody },
    );
    renderView();
    expect(await screen.findByText("Idle — no running instances")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /edit cost for edge-1/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/monthly cost/i), { target: { value: "25.5" } });
    fireEvent.change(within(dialog).getByLabelText(/currency/i), { target: { value: "eur" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /save cost/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/reports/costs/servers/s-1", "PUT")).toHaveLength(1),
    );
    expect(JSON.parse(callsTo(fetchMock, "/reports/costs/servers/s-1", "PUT")[0]![1].body)).toEqual(
      {
        monthly_cost: 25.5,
        currency: "EUR",
      },
    );
  });

  it("sends null when the amount is cleared", async () => {
    window.history.replaceState({}, "", "/reports?tab=cost");
    const fetchMock = stub((_url, init) =>
      init?.method === "PUT" ? { ok: true, body: {} } : { ok: true, body: costBody },
    );
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: /edit cost for edge-1/i }));
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText(/monthly cost/i), { target: { value: "" } });
    fireEvent.click(within(dialog).getByRole("button", { name: /save cost/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/reports/costs/servers/s-1", "PUT")).toHaveLength(1),
    );
    expect(JSON.parse(callsTo(fetchMock, "/reports/costs/servers/s-1", "PUT")[0]![1].body)).toEqual(
      {
        monthly_cost: null,
        currency: "USD",
      },
    );
  });

  it("hides cost editing without manage_servers", async () => {
    window.history.replaceState({}, "", "/reports?tab=cost");
    stub(() => ({ ok: true, body: costBody }));
    renderView(["Viewer"]);
    await screen.findByText("Idle — no running instances");
    expect(screen.queryByRole("button", { name: /edit cost/i })).not.toBeInTheDocument();
    expect(screen.getByText(/Total per month: \$20\.00/)).toBeInTheDocument();
  });
});

describe("CSV helpers", () => {
  it("escapes commas, quotes and newlines", () => {
    expect(csvEscape("a,b")).toBe('"a,b"');
    expect(csvEscape('say "hi"')).toBe('"say ""hi"""');
    expect(csvEscape("line\nbreak")).toBe('"line\nbreak"');
    expect(csvEscape(null)).toBe("");
    expect(csvEscape(12.5)).toBe("12.5");
  });

  it("neutralises spreadsheet formulas", () => {
    expect(csvEscape("=SUM(A1)")).toBe("'=SUM(A1)");
  });

  it("builds a CSV document", () => {
    expect(toCsv(["a", "b"], [["x,y", 1]])).toBe('a,b\r\n"x,y",1\r\n');
    const csv = summaryCsv(summary());
    expect(csv.split("\r\n")[0]).toMatch(/^application,availability_pct/);
    expect(csv).toContain("shop,99.95,100,120,3,1,240,5,1");
  });
});
