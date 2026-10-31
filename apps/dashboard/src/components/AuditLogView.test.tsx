import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuditLogView } from "./AuditLogView";
import { CurrentUserProvider } from "./CurrentUserProvider";

// A platform administrator: may delete entries and verify the chain.
const PLATFORM_ADMIN = { id: "u1", username: "admin", roles: ["Administrator"], is_platform: true };
const CUSTOMER_ADMIN = { ...PLATFORM_ADMIN, is_platform: false };

function renderView(user = PLATFORM_ADMIN) {
  return render(
    <CurrentUserProvider user={user}>
      <AuditLogView />
    </CurrentUserProvider>,
  );
}

const ENTRIES = Array.from({ length: 4 }, (_, i) => ({
  id: `id-${i + 1}`,
  actor_id: null,
  actor_username: i === 0 ? "system" : "admin",
  action: `thing.happened_${i + 1}`,
  target_type: "server",
  target_id: `t${i + 1}`,
  detail: null,
  occurred_at: `2026-10-0${i + 1}T10:00:00Z`,
}));

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function mockApi(overrides: Record<string, () => Response> = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({
        url: path,
        method,
        body: init?.body ? JSON.parse(init.body as string) : null,
      });
      const key = `${method} ${path.split("?")[0]}`;
      if (overrides[key]) return overrides[key]();
      if (method === "GET" && path.startsWith("/audit-log")) {
        return new Response(JSON.stringify(ENTRIES));
      }
      if (path === "/audit-log/count") return new Response(JSON.stringify({ count: 3 }));
      if (path === "/audit-log/delete") return new Response(JSON.stringify({ deleted: 3 }));
      return new Response(null, { status: 404 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderLoaded() {
  renderView();
  await screen.findByText("thing.happened_1");
}

describe("AuditLogView", () => {
  it("shows a customer their log without any delete or verify controls", async () => {
    mockApi();
    renderView(CUSTOMER_ADMIN);
    await screen.findByText("thing.happened_1");
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull();
    expect(screen.queryByRole("button", { name: "Verify integrity" })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("explains when the viewer is not an administrator", async () => {
    mockApi({ "GET /audit-log": () => new Response("{}", { status: 403 }) });
    renderView();
    expect(await screen.findByText(/requires the Administrator role/)).toBeInTheDocument();
  });

  it("deletes one entry after confirming", async () => {
    const calls = mockApi();
    await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: "Delete entry thing.happened_2" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete this audit entry?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Deleted 3"));
    const del = calls.find((c) => c.url === "/audit-log/delete");
    expect(del?.body).toEqual({ ids: ["id-2"] });
  });

  it("bulk-deletes the selected rows", async () => {
    const calls = mockApi();
    await renderLoaded();
    const boxes = screen.getAllByRole("checkbox", { name: "Select row" });
    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[2]!);

    const bulk = screen.getByRole("button", { name: /Delete selected \(2\)/ });
    fireEvent.click(bulk);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete 2 audit entries?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(calls.some((c) => c.url === "/audit-log/delete")).toBe(true));
    expect(calls.find((c) => c.url === "/audit-log/delete")?.body).toEqual({
      ids: ["id-1", "id-3"],
    });
  });

  it("disables bulk delete until something is selected and can select a whole page", () => {
    mockApi();
    renderView();
    return screen.findByText("thing.happened_1").then(() => {
      expect(screen.getByRole("button", { name: /Delete selected/ })).toBeDisabled();
      fireEvent.click(screen.getByRole("checkbox", { name: "Select all rows on this page" }));
      expect(screen.getByRole("button", { name: /Delete selected \(4\)/ })).toBeEnabled();
    });
  });

  it("previews the count for a date range before deleting", async () => {
    const calls = mockApi();
    await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: "Delete by date…" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: "Delete" })).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Older than 30 days" }));
    expect(await within(dialog).findByText("3 entries will be permanently deleted.")).toBeVisible();
    const count = calls.find((c) => c.url === "/audit-log/count");
    expect(count?.body).toMatchObject({ date_to: expect.any(String) });
    expect(count?.body).not.toHaveProperty("date_from", expect.any(String));

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/audit-log/delete")).toBe(true));
  });

  it("requires typing DELETE to clear the whole log", async () => {
    const calls = mockApi();
    await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
    const dialog = await screen.findByRole("dialog");
    const confirmButton = within(dialog).getByRole("button", { name: "Delete" });
    expect(await within(dialog).findByText(/3 entries will be permanently/)).toBeVisible();
    expect(confirmButton).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText("Type DELETE to confirm"), {
      target: { value: "DELETE" },
    });
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);

    await waitFor(() => expect(calls.some((c) => c.url === "/audit-log/delete")).toBe(true));
    expect(calls.find((c) => c.url === "/audit-log/delete")?.body).toEqual({
      all: true,
      confirm: true,
    });
  });

  it("shows a successful integrity check with a copyable head hash", async () => {
    const hash = "0123456789abcdef".repeat(4);
    const calls = mockApi({
      "GET /audit-log/verify": () =>
        new Response(JSON.stringify({ ok: true, checked: 42, head_hash: hash, problem: null })),
    });
    await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: "Verify integrity" }));
    expect(await screen.findByText(/42 entries verified/)).toHaveTextContent(
      "head 0123456789abcdef…",
    );
    expect(screen.getByRole("button", { name: "Copy full hash" })).toBeInTheDocument();
    expect(
      screen.getByText(/somewhere the database administrator cannot change/),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.url === "/audit-log/verify")).toBe(true);
  });

  it("shows the problem when the chain is broken", async () => {
    mockApi({
      "GET /audit-log/verify": () =>
        new Response(
          JSON.stringify({
            ok: false,
            checked: 7,
            head_hash: null,
            problem: { seq: 8, id: "abc-123", reason: "hash mismatch" },
          }),
        ),
    });
    await renderLoaded();
    fireEvent.click(screen.getByRole("button", { name: "Verify integrity" }));
    const msg = await screen.findByText(/Integrity problem/);
    expect(msg).toHaveTextContent("#8");
    expect(msg).toHaveTextContent("abc-123");
    expect(msg).toHaveTextContent("hash mismatch");
  });
});
