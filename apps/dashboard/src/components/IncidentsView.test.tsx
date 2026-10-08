import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IncidentsView } from "./IncidentsView";
import type { Incident } from "@/lib/incidents";

function incident(over: Partial<Incident>): Incident {
  return {
    id: "i1",
    application_id: "app-1",
    application_name: "Billing API",
    instance_id: null,
    kind: "unhealthy",
    severity: "critical",
    status: "open",
    title: "Billing API is down",
    summary: null,
    opened_at: "2026-10-01T10:00:00Z",
    acknowledged_at: null,
    resolved_at: null,
    resolution: null,
    auto_recovered: false,
    duration_seconds: 200,
    ...over,
  };
}

const ACTIVE = [
  incident({}),
  incident({ id: "i2", title: "Search slow", severity: "warning", status: "acknowledged" }),
];
const RESOLVED = [
  incident({
    id: "i3",
    title: "Cache restarted",
    status: "resolved",
    auto_recovered: true,
    resolution: "auto_recovered",
  }),
];

function mockApi(opts: { fail?: boolean; active?: Incident[] } = {}) {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      urls.push(path);
      if (opts.fail) throw new TypeError("network");
      const params = new URLSearchParams(path.split("?")[1]);
      const status = params.get("status");
      const active = opts.active ?? ACTIVE;
      const items =
        status === "active" ? active : status === "resolved" ? RESOLVED : [...active, ...RESOLVED];
      return new Response(JSON.stringify({ items, total: items.length }));
    }),
  );
  return urls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("IncidentsView", () => {
  it("lists active incidents by default with badges, counts and links", async () => {
    const urls = mockApi();
    render(<IncidentsView />);
    const link = await screen.findByRole("link", { name: "Billing API is down" });
    expect(link).toHaveAttribute("href", "/incidents/i1");
    expect(screen.getByText("Search slow")).toBeInTheDocument();
    expect(screen.queryByText("Cache restarted")).not.toBeInTheDocument();
    expect(urls.some((u) => u.startsWith("/incidents?status=active&limit=200"))).toBe(true);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Active\s*2/ })).toHaveAttribute(
        "aria-pressed",
        "true",
      ),
    );
    expect(screen.getByRole("button", { name: /Resolved\s*1/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /All\s*3/ })).toBeInTheDocument();
  });

  it("switches the query when a filter chip or severity is chosen", async () => {
    const urls = mockApi();
    render(<IncidentsView />);
    await screen.findByText("Search slow");

    fireEvent.click(screen.getByRole("button", { name: /Resolved/ }));
    expect(await screen.findByText("Cache restarted")).toBeInTheDocument();
    expect(screen.getByText("auto-recovered")).toBeInTheDocument();
    expect(urls.some((u) => u.startsWith("/incidents?status=resolved&limit=200"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: /All/ }));
    await screen.findByText("Billing API is down");
    expect(urls.some((u) => u === "/incidents?limit=200")).toBe(true);

    fireEvent.change(screen.getByLabelText("Filter by severity"), {
      target: { value: "critical" },
    });
    await waitFor(() =>
      expect(urls.some((u) => u.includes("severity=critical") && u.includes("limit=200"))).toBe(
        true,
      ),
    );
  });

  it("shows the healthy empty state", async () => {
    mockApi({ active: [] });
    render(<IncidentsView />);
    expect(await screen.findByText("No incidents — everything is healthy.")).toBeInTheDocument();
  });

  it("shows an error when the API is unreachable", async () => {
    mockApi({ fail: true });
    render(<IncidentsView />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not reach the Control Plane/);
  });

  it("polls again on an interval", async () => {
    const urls = mockApi();
    render(<IncidentsView pollMs={30} />);
    await screen.findByText("Search slow");
    const before = urls.length;
    await waitFor(() => expect(urls.length).toBeGreaterThan(before));
  });
});
