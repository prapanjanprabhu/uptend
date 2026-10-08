import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProvider } from "./CurrentUserProvider";
import { IncidentDetailView } from "./IncidentDetailView";
import type { IncidentDetail } from "@/lib/incidents";

const BASE: IncidentDetail = {
  id: "i1",
  application_id: "app-1",
  application_name: "Billing API",
  instance_id: null,
  kind: "unhealthy",
  severity: "critical",
  status: "open",
  title: "Billing API is down",
  summary: "Health checks failing",
  opened_at: "2026-10-01T10:00:00Z",
  acknowledged_at: null,
  resolved_at: null,
  resolution: null,
  auto_recovered: false,
  duration_seconds: 200,
  events: [
    {
      id: "e1",
      occurred_at: "2026-10-01T10:00:00Z",
      event_type: "opened",
      message: "Incident opened",
      detail: null,
      actor_username: null,
    },
    {
      id: "e2",
      occurred_at: "2026-10-01T10:01:00Z",
      event_type: "restart_attempted",
      message: "Restarting instance",
      detail: null,
      actor_username: null,
    },
    {
      id: "e3",
      occurred_at: "2026-10-01T10:02:00Z",
      event_type: "approval_requested",
      message: "Rollback needs approval",
      detail: { approval_id: "ap-9" },
      actor_username: null,
    },
  ],
};

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function mockApi(errors: Record<string, Response> = {}) {
  const calls: Call[] = [];
  let current = BASE;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url: path, method, body: init?.body ? JSON.parse(init.body as string) : null });
      const key = `${method} ${path}`;
      if (errors[key]) return errors[key].clone();
      if (method === "POST") {
        if (path.endsWith("/acknowledge")) current = { ...current, status: "acknowledged" };
        if (path.endsWith("/resolve")) current = { ...current, status: "resolved" };
      }
      return new Response(JSON.stringify(current));
    }),
  );
  return calls;
}

function renderAs(role: string) {
  return render(
    <CurrentUserProvider user={{ id: "u1", username: "op", roles: [role] }}>
      <IncidentDetailView id="i1" pollMs={60_000} />
    </CurrentUserProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("IncidentDetailView", () => {
  it("renders the header and the timeline in order with an approval link", async () => {
    mockApi();
    renderAs("Viewer");
    await screen.findByRole("heading", { name: "Billing API is down" });
    expect(screen.getByRole("link", { name: "Billing API" })).toHaveAttribute(
      "href",
      "/applications/app-1",
    );
    expect(screen.getByText("3m 20s")).toBeInTheDocument();
    expect(screen.getByText("Health checks failing")).toBeInTheDocument();

    const items = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Incident opened");
    expect(items[1]).toHaveTextContent("Restarting instance");
    expect(items[2]).toHaveTextContent("Rollback needs approval");
    expect(within(items[2]!).getByRole("link", { name: "View approval" })).toHaveAttribute(
      "href",
      "/approvals?id=ap-9",
    );
  });

  it("hides action buttons and the comment box without the incidents permission", async () => {
    mockApi();
    renderAs("Viewer");
    await screen.findByRole("heading", { name: "Billing API is down" });
    expect(screen.queryByRole("button", { name: "Acknowledge" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Resolve/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Add a comment")).not.toBeInTheDocument();
  });

  it("acknowledges the incident", async () => {
    const calls = mockApi();
    renderAs("Operator");
    fireEvent.click(await screen.findByRole("button", { name: "Acknowledge" }));
    await waitFor(() =>
      expect(calls.some((c) => c.method === "POST" && c.url === "/incidents/i1/acknowledge")).toBe(
        true,
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Acknowledge" })).not.toBeInTheDocument(),
    );
  });

  it("posts a comment with its text", async () => {
    const calls = mockApi();
    renderAs("Operator");
    const box = await screen.findByLabelText("Add a comment");
    fireEvent.change(box, { target: { value: "  Looking into it  " } });
    fireEvent.click(screen.getByRole("button", { name: "Add comment" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/incidents/i1/comments")).toBe(true));
    expect(calls.find((c) => c.url === "/incidents/i1/comments")?.body).toEqual({
      text: "Looking into it",
    });
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("resolves through a modal that requires a note", async () => {
    const calls = mockApi();
    renderAs("Administrator");
    fireEvent.click(await screen.findByRole("button", { name: "Resolve…" }));
    const dialog = await screen.findByRole("dialog");
    const confirm = within(dialog).getByRole("button", { name: "Resolve" });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Resolution note"), {
      target: { value: "Fixed config" },
    });
    fireEvent.click(confirm);
    await waitFor(() => expect(calls.some((c) => c.url === "/incidents/i1/resolve")).toBe(true));
    expect(calls.find((c) => c.url === "/incidents/i1/resolve")?.body).toEqual({
      note: "Fixed config",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("shows the API error when resolving fails", async () => {
    mockApi({
      "POST /incidents/i1/resolve": new Response(JSON.stringify({ detail: "Already resolved" }), {
        status: 409,
      }),
    });
    renderAs("Operator");
    fireEvent.click(await screen.findByRole("button", { name: "Resolve…" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Resolution note"), {
      target: { value: "done" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Resolve" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Already resolved");
  });

  it("shows a not-found message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 404 })),
    );
    renderAs("Viewer");
    expect(await screen.findByRole("alert")).toHaveTextContent("does not exist");
  });
});
