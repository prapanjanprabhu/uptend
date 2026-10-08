import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProvider } from "./CurrentUserProvider";
import { AiSettingsView, type AiSettings } from "./AiSettingsView";

const SETTINGS: AiSettings = {
  enabled: true,
  provider: "anthropic",
  providers: ["anthropic", "openai_compatible"],
  base_url: null,
  model: "claude-sonnet-4-5",
  has_api_key: true,
  include_logs: true,
  max_log_lines: 100,
  updated_at: null,
};

interface Call {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

function mockApi(routes: Record<string, () => Response> = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url: path, method, body: init?.body ? JSON.parse(init.body as string) : null });
      const route = routes[`${method} ${path}`];
      if (route) return route();
      if (path === "/ai/settings") return new Response(JSON.stringify(SETTINGS));
      return new Response("{}", { status: 404 });
    }),
  );
  return calls;
}

function renderAs(role: string) {
  return render(
    <CurrentUserProvider user={{ id: "u1", username: "a", roles: [role] }}>
      <AiSettingsView />
    </CurrentUserProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AiSettingsView", () => {
  it("omits the API key when blank and clears it after sending a new one", async () => {
    const calls = mockApi();
    renderAs("Administrator");
    expect(await screen.findByText("A key is stored")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "claude-haiku-4-5" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const first = calls.find((c) => c.method === "PUT")!;
    expect(first.body).toEqual({
      enabled: true,
      provider: "anthropic",
      model: "claude-haiku-4-5",
      include_logs: true,
      max_log_lines: 100,
    });
    expect(first.body).not.toHaveProperty("api_key");
    expect(await screen.findByText("Settings saved.")).toBeInTheDocument();

    const keyInput = screen.getByLabelText("API key");
    fireEvent.change(keyInput, { target: { value: "sk-secret" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PUT")[1]!.body).toMatchObject({
      api_key: "sk-secret",
    });
    await waitFor(() => expect(keyInput).toHaveValue(""));
  });

  it("shows provider-specific help and sends base_url", async () => {
    const calls = mockApi();
    renderAs("Administrator");
    await screen.findByText("A key is stored");
    fireEvent.change(screen.getByLabelText("Provider"), { target: { value: "openai_compatible" } });
    expect(screen.getByText(/http:\/\/localhost:11434\/v1/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Base URL/), {
      target: { value: "http://localhost:11434/v1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")!.body).toMatchObject({
      provider: "openai_compatible",
      base_url: "http://localhost:11434/v1",
    });
  });

  it("shows the server's validation message", async () => {
    mockApi({
      "PUT /ai/settings": () =>
        new Response(JSON.stringify({ detail: "model is required" }), { status: 422 }),
    });
    renderAs("Administrator");
    await screen.findByText("A key is stored");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("model is required");
  });

  it("removes the stored key", async () => {
    const calls = mockApi({
      "DELETE /ai/settings/api-key": () => new Response(null, { status: 204 }),
    });
    renderAs("Administrator");
    fireEvent.click(await screen.findByRole("button", { name: "Remove key" }));
    await waitFor(() => expect(screen.queryByText("A key is stored")).not.toBeInTheDocument());
    expect(calls.some((c) => c.method === "DELETE" && c.url === "/ai/settings/api-key")).toBe(true);
  });

  it("shows the test reply, then an error", async () => {
    let ok = true;
    mockApi({
      "POST /ai/settings/test": () =>
        new Response(
          JSON.stringify(
            ok
              ? { ok: true, reply: "pong", error: null }
              : { ok: false, reply: null, error: "401 bad key" },
          ),
        ),
    });
    renderAs("Administrator");
    fireEvent.click(await screen.findByRole("button", { name: "Test connection" }));
    expect(await screen.findByRole("status")).toHaveTextContent("pong");
    ok = false;
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("401 bad key");
  });

  it("is read-only without manage_ai", async () => {
    mockApi();
    renderAs("Operator");
    await screen.findByText("A key is stored");
    expect(screen.getByLabelText("Model")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove key" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Test connection" })).not.toBeInTheDocument();
  });
});
