import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProvider } from "./CurrentUserProvider";
import { ApprovalsView } from "./ApprovalsView";
import type { Approval } from "@/lib/approvals";

function approval(over: Partial<Approval> = {}): Approval {
  return {
    id: "a-1",
    action: "deploy",
    application_id: "app-1",
    application_name: "shop",
    summary: "Deploy shop to production",
    payload: { replicas: 2 },
    origin: "user",
    reason: null,
    status: "pending",
    requested_by_username: "alice",
    requested_at: "2026-01-01T00:00:00Z",
    expires_at: "2099-01-01T00:00:00Z",
    decided_by_username: null,
    decided_at: null,
    decision_note: null,
    result: null,
    incident_id: null,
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

function renderView(roles: string[] = ["Administrator"], username = "bob") {
  return render(
    <CurrentUserProvider user={{ id: "u1", username, roles }}>
      <ApprovalsView />
    </CurrentUserProvider>,
  );
}

function callsTo(fetchMock: ReturnType<typeof vi.fn>, fragment: string, method = "GET"): any[][] {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).includes(fragment) && (init?.method ?? "GET") === method,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("ApprovalsView", () => {
  it("lists pending requests and approves with a note", async () => {
    const fetchMock = stub((_url, init) => {
      if (init?.method === "POST") return { ok: true, body: approval({ status: "approved" }) };
      return { ok: true, body: { items: [approval()], total: 1 } };
    });
    renderView();

    expect(await screen.findByText("Deploy shop to production")).toBeInTheDocument();
    expect(screen.getByText(/Asked by alice/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: "looks good" } });
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /^approve$/i }));

    await waitFor(() =>
      expect(callsTo(fetchMock, "/approvals/a-1/approve", "POST")).toHaveLength(1),
    );
    const init = callsTo(fetchMock, "/approvals/a-1/approve", "POST")[0]![1];
    expect(JSON.parse(init.body)).toEqual({ note: "looks good" });
    expect(await screen.findByText(/request approved/i)).toBeInTheDocument();
  });

  it("rejects a request", async () => {
    const fetchMock = stub((_url, init) => {
      if (init?.method === "POST") return { ok: true, body: approval({ status: "rejected" }) };
      return { ok: true, body: { items: [approval()], total: 1 } };
    });
    renderView();
    await screen.findByText("Deploy shop to production");
    fireEvent.click(screen.getByRole("button", { name: /^reject$/i }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^reject$/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/approvals/a-1/reject", "POST")).toHaveLength(1),
    );
  });

  it("surfaces the API error text for a refused self-approval", async () => {
    stub((_url, init) => {
      if (init?.method === "POST")
        return { ok: false, status: 403, body: { detail: "You cannot approve your own request." } };
      return { ok: true, body: { items: [approval()], total: 1 } };
    });
    renderView();
    await screen.findByText("Deploy shop to production");
    fireEvent.click(screen.getByRole("button", { name: /^approve$/i }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /^approve$/i }));
    expect(await screen.findByText("You cannot approve your own request.")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("shows Cancel instead of Approve for the requester's own request", async () => {
    const fetchMock = stub((_url, init) => {
      if (init?.method === "POST") return { ok: true, body: approval({ status: "cancelled" }) };
      return { ok: true, body: { items: [approval()], total: 1 } };
    });
    renderView(["Operator"], "alice");
    await screen.findByText("Deploy shop to production");
    expect(screen.queryByRole("button", { name: /^approve$/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /cancel request/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/approvals/a-1/cancel", "POST")).toHaveLength(1),
    );
  });

  it("labels automation proposals and shows the reason", async () => {
    stub(() => ({
      ok: true,
      body: {
        items: [
          approval({ origin: "self_healing", reason: "Instance failed health checks 3 times" }),
        ],
        total: 1,
      },
    }));
    renderView(["Viewer"]);
    expect(await screen.findByText(/Proposed by automatic recovery/)).toBeInTheDocument();
    expect(screen.getByText(/failed health checks 3 times/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^approve$/i })).not.toBeInTheDocument();
  });

  it("shows decided requests on the History tab", async () => {
    stub((url) => {
      if (url.includes("/approvals?")) {
        return {
          ok: true,
          body: {
            items: [
              approval(),
              approval({
                id: "a-2",
                summary: "Scale shop to 4",
                status: "rejected",
                decided_by_username: "carol",
                decision_note: "not now",
              }),
            ],
            total: 2,
          },
        };
      }
      return { ok: true, body: [] };
    });
    renderView();
    fireEvent.click(screen.getByRole("tab", { name: /history/i }));
    expect(await screen.findByText("Scale shop to 4")).toBeInTheDocument();
    expect(screen.getByText("Rejected")).toBeInTheDocument();
    expect(screen.getByText("carol")).toBeInTheDocument();
    expect(screen.getByText("not now")).toBeInTheDocument();
    expect(screen.queryByText("Deploy shop to production")).not.toBeInTheDocument();
  });

  it("saves a policy with the expected PUT body", async () => {
    const fetchMock = stub((url, init) => {
      if (url.endsWith("/approvals/policies") && init?.method === "PUT")
        return { ok: true, body: {} };
      if (url.endsWith("/approvals/policies")) return { ok: true, body: [] };
      if (url.endsWith("/applications")) return { ok: true, body: [{ id: "app-1", name: "shop" }] };
      return { ok: true, body: { items: [], total: 0 } };
    });
    renderView();
    fireEvent.click(screen.getByRole("tab", { name: /policies/i }));
    await screen.findByText(/add \/ change policy/i);
    await screen.findByRole("option", { name: "shop" });
    fireEvent.change(screen.getByLabelText(/^action$/i), { target: { value: "scale" } });
    fireEvent.change(screen.getByLabelText(/^application$/i), { target: { value: "app-1" } });
    fireEvent.click(screen.getByLabelText(/allow self-approval/i));
    expect(screen.getByText(/can bypass the second pair of eyes/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/expires after/i), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: /save policy/i }));

    await waitFor(() => expect(callsTo(fetchMock, "/approvals/policies", "PUT")).toHaveLength(1));
    expect(JSON.parse(callsTo(fetchMock, "/approvals/policies", "PUT")[0]![1].body)).toEqual({
      action: "scale",
      application_id: "app-1",
      required: true,
      allow_self_approval: true,
      expires_minutes: 30,
    });
  });

  it("deletes a policy after confirmation and is read-only without manage_approvals", async () => {
    const policy = {
      id: "p-1",
      action: "deploy",
      application_id: null,
      required: true,
      allow_self_approval: false,
      expires_minutes: 60,
    };
    const fetchMock = stub((url, init) => {
      if (init?.method === "DELETE") return { ok: true, status: 204, body: null };
      if (url.endsWith("/approvals/policies")) return { ok: true, body: [policy] };
      return { ok: true, body: [] };
    });
    const { unmount } = renderView();
    fireEvent.click(screen.getByRole("tab", { name: /policies/i }));
    fireEvent.click(await screen.findByRole("button", { name: /delete deploy policy/i }));
    fireEvent.click(screen.getByRole("button", { name: /^delete policy$/i }));
    await waitFor(() =>
      expect(callsTo(fetchMock, "/approvals/policies/p-1", "DELETE")).toHaveLength(1),
    );
    unmount();

    renderView(["Viewer"]);
    fireEvent.click(screen.getByRole("tab", { name: /policies/i }));
    expect(await screen.findByText("60 min")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /save policy/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /delete/i })).not.toBeInTheDocument();
  });

  it("opens a decided request from the ?id= deep link on the History tab", async () => {
    window.history.replaceState({}, "", "/approvals?id=a-9");
    stub((url) => {
      if (url.includes("/approvals/a-9"))
        return {
          ok: true,
          body: approval({ id: "a-9", summary: "Old restart", status: "approved" }),
        };
      return { ok: true, body: { items: [], total: 0 } };
    });
    renderView();
    expect(await screen.findByText("Old restart")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /history/i })).toHaveAttribute("aria-selected", "true");
  });
});
