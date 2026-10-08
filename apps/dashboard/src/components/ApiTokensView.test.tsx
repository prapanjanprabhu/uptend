import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiTokensView } from "./ApiTokensView";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const EXISTING = {
  id: "t1",
  name: "old-ci",
  prefix: "hlr_ab12",
  scopes: ["view"],
  owner_username: "ada",
  created_at: "2026-10-01T00:00:00Z",
  expires_at: null,
  last_used_at: null,
  revoked_at: null,
};

function mockApi() {
  const calls: { path: string; method: string; body: Record<string, unknown> | null }[] = [];
  let list = [EXISTING];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ path, method, body: init?.body ? JSON.parse(init.body as string) : null });
      if (method === "GET" && path === "/api-tokens") return json(list);
      if (method === "GET" && path === "/api-tokens/scopes") return json(["view", "deploy"]);
      if (method === "POST" && path === "/api-tokens") {
        const body = JSON.parse(init!.body as string);
        const made = { ...EXISTING, id: "t2", name: body.name, prefix: "hlr_zz99" };
        list = [...list, made];
        return json({ ...made, token: "hlr_zz99_SECRETVALUE" }, 201);
      }
      if (method === "DELETE") {
        list = [];
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 404 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ApiTokensView", () => {
  it("lists existing tokens and the usage example", async () => {
    mockApi();
    render(<ApiTokensView />);
    expect(await screen.findByText("old-ci")).toBeInTheDocument();
    expect(screen.getByText(/Authorization: Bearer hlr_/)).toBeInTheDocument();
  });

  it("creates a token and shows the raw value once", async () => {
    const calls = mockApi();
    render(<ApiTokensView />);
    await screen.findByText("old-ci");

    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "ci" } });
    fireEvent.click(screen.getByLabelText("deploy"));
    fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));

    expect(await screen.findByText("hlr_zz99_SECRETVALUE")).toBeInTheDocument();
    expect(screen.getByText(/shown only once/)).toBeInTheDocument();
    const post = calls.find((c) => c.method === "POST");
    expect(post?.body).toEqual({ name: "ci", scopes: ["deploy"], expires_in_days: 30 });

    fireEvent.click(screen.getByRole("button", { name: "I have copied it" }));
    expect(screen.queryByText("hlr_zz99_SECRETVALUE")).not.toBeInTheDocument();
  });

  it("sends null expiry for tokens that never expire", async () => {
    const calls = mockApi();
    render(<ApiTokensView />);
    await screen.findByText("old-ci");
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "forever" } });
    fireEvent.click(screen.getByLabelText("view"));
    fireEvent.change(screen.getByLabelText("Expires"), { target: { value: "never" } });
    fireEvent.click(screen.getByRole("button", { name: "Create token" }));
    await screen.findByText("hlr_zz99_SECRETVALUE");
    expect(calls.find((c) => c.method === "POST")?.body?.expires_in_days).toBeNull();
  });

  it("revokes a token via DELETE after confirming", async () => {
    const calls = mockApi();
    render(<ApiTokensView />);
    fireEvent.click(await screen.findByRole("button", { name: "Revoke token old-ci" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Revoked token"));
    expect(calls.some((c) => c.method === "DELETE" && c.path === "/api-tokens/t1")).toBe(true);
  });
});
