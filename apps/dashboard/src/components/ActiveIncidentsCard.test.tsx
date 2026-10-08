import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActiveIncidentsCard } from "./ActiveIncidentsCard";

function mk(id: string, severity: string, opened: string) {
  return {
    id,
    application_id: "a",
    application_name: "App",
    instance_id: null,
    kind: "k",
    severity,
    status: "open",
    title: `Incident ${id}`,
    summary: null,
    opened_at: opened,
    acknowledged_at: null,
    resolved_at: null,
    resolution: null,
    auto_recovered: false,
    duration_seconds: 10,
  };
}

function stub(items: unknown[], ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ok
        ? new Response(JSON.stringify({ items, total: items.length }))
        : new Response("{}", { status: 500 }),
    ),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ActiveIncidentsCard", () => {
  it("says there are no active incidents", async () => {
    stub([]);
    render(<ActiveIncidentsCard />);
    expect(await screen.findByText("No active incidents")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View all" })).toHaveAttribute("href", "/incidents");
  });

  it("shows severity counts and the three most recent incidents", async () => {
    stub([
      mk("1", "critical", "2026-10-01T10:00:00Z"),
      mk("2", "warning", "2026-10-01T11:00:00Z"),
      mk("3", "warning", "2026-10-01T12:00:00Z"),
      mk("4", "info", "2026-10-01T13:00:00Z"),
    ]);
    render(<ActiveIncidentsCard />);
    expect(await screen.findByText("4 active")).toBeInTheDocument();
    expect(screen.getByText("1 critical")).toBeInTheDocument();
    expect(screen.getByText("2 warning")).toBeInTheDocument();
    expect(screen.getByText("1 info")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Incident 4" })).toHaveAttribute(
      "href",
      "/incidents/4",
    );
    expect(screen.getByRole("link", { name: "Incident 2" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Incident 1" })).not.toBeInTheDocument();
  });

  it("degrades quietly when the API fails", async () => {
    stub([], false);
    render(<ActiveIncidentsCard />);
    expect(await screen.findByText(/unavailable/)).toBeInTheDocument();
  });
});
