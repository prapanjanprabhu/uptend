import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProvider } from "./CurrentUserProvider";
import { AiAssistantPanel, type AiAnalysis } from "./AiAssistantPanel";

const ANALYSIS: AiAnalysis = {
  id: "an-1",
  incident_id: "i1",
  created_at: "2026-10-01T10:00:00Z",
  model: "claude-test",
  provider: "anthropic",
  summary: "The database connection pool is exhausted.",
  likely_causes: [{ cause: "Pool exhaustion", confidence: "high", evidence: "timeouts in logs" }],
  recommended_actions: [
    { action: "restart", reason: "Frees stuck connections" },
    { action: "investigate", reason: "Check slow queries" },
  ],
  included_logs: true,
  input_tokens: 1200,
  output_tokens: 300,
};

interface Call {
  url: string;
  method: string;
  body: unknown;
}

function mockApi(routes: Record<string, () => Response>) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ url: path, method, body: init?.body ? JSON.parse(init.body as string) : null });
      const route = routes[`${method} ${path}`];
      return route ? route() : new Response("{}", { status: 404 });
    }),
  );
  return calls;
}

function json(body: unknown, status = 200) {
  return () => new Response(JSON.stringify(body), { status });
}

function renderAs(role: string) {
  return render(
    <CurrentUserProvider user={{ id: "u1", username: "op", roles: [role] }}>
      <AiAssistantPanel incidentId="i1" />
    </CurrentUserProvider>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AiAssistantPanel", () => {
  it("runs an analysis, shows the result and links the approval request", async () => {
    let resolvePost: (r: Response) => void = () => {};
    const calls = mockApi({
      "GET /incidents/i1/ai-analyses": json([]),
      "POST /incidents/i1/ai-analyses": () => {
        throw new Error("replaced below");
      },
      "POST /incidents/i1/ai-analyses/an-1/proposals": json(
        { approval_id: "ap-5", message: "ok" },
        201,
      ),
    });
    const base = globalThis.fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>;
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init?: RequestInit) => {
        if ((init?.method ?? "GET") === "POST" && url.endsWith("/incidents/i1/ai-analyses")) {
          return new Promise<Response>((resolve) => {
            resolvePost = resolve;
          });
        }
        return base(url, init);
      }),
    );

    renderAs("Operator");
    expect(screen.getByText(/AI suggestions can be wrong/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Analyse with AI" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Analysing…");

    resolvePost(new Response(JSON.stringify(ANALYSIS), { status: 201 }));
    expect(await screen.findByText(ANALYSIS.summary)).toBeInTheDocument();
    expect(screen.getByText("high confidence")).toBeInTheDocument();
    expect(screen.getByText(/timeouts in logs/)).toBeInTheDocument();
    expect(screen.getByText("Restart the failing instance")).toBeInTheDocument();
    expect(screen.getByText("Investigate")).toBeInTheDocument();
    expect(screen.getByText("Model: claude-test")).toBeInTheDocument();
    expect(screen.getByText("Logs included")).toBeInTheDocument();
    expect(screen.getByText("1200 input tokens")).toBeInTheDocument();
    // Only restart/rollback/scale_up are proposable.
    expect(screen.getAllByRole("button", { name: "Request approval" })).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "Request approval" }));
    const link = await screen.findByRole("link", { name: "View request" });
    expect(link).toHaveAttribute("href", "/approvals?id=ap-5");
    expect(screen.getByText(/Sent for approval/)).toBeInTheDocument();
    expect(calls.find((c) => c.url === "/incidents/i1/ai-analyses/an-1/proposals")?.body).toEqual({
      index: 0,
    });
    expect(screen.getByRole("button", { name: "Analyse again" })).toBeInTheDocument();
  });

  it("points administrators to AI settings when the assistant is not configured", async () => {
    mockApi({
      "GET /incidents/i1/ai-analyses": json([]),
      "POST /incidents/i1/ai-analyses": json({ detail: "AI assistant is disabled" }, 409),
    });
    renderAs("Administrator");
    fireEvent.click(await screen.findByRole("button", { name: "Analyse with AI" }));
    const link = await screen.findByRole("link", { name: /AI settings/ });
    expect(link).toHaveAttribute("href", "/settings/ai");
  });

  it("tells non-admins to ask an administrator", async () => {
    mockApi({
      "GET /incidents/i1/ai-analyses": json([]),
      "POST /incidents/i1/ai-analyses": json({ detail: "off" }, 409),
    });
    renderAs("Operator");
    fireEvent.click(await screen.findByRole("button", { name: "Analyse with AI" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Ask an administrator");
    expect(screen.queryByRole("link", { name: /AI settings/ })).not.toBeInTheDocument();
  });

  it("shows the provider error plainly", async () => {
    mockApi({
      "GET /incidents/i1/ai-analyses": json([]),
      "POST /incidents/i1/ai-analyses": json({ detail: "Provider timed out" }, 502),
    });
    renderAs("Operator");
    fireEvent.click(await screen.findByRole("button", { name: "Analyse with AI" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Provider timed out");
  });

  it("shows the proposal 422 text", async () => {
    mockApi({
      "GET /incidents/i1/ai-analyses": json([ANALYSIS]),
      "POST /incidents/i1/ai-analyses/an-1/proposals": json(
        { detail: "Nothing can be restarted right now" },
        422,
      ),
    });
    renderAs("Operator");
    fireEvent.click(await screen.findByRole("button", { name: "Request approval" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing can be restarted");
    expect(screen.getByRole("button", { name: "Request approval" })).toBeEnabled();
  });

  it("hides the buttons for viewers and collapses earlier analyses", async () => {
    mockApi({
      "GET /incidents/i1/ai-analyses": json([
        ANALYSIS,
        { ...ANALYSIS, id: "an-0", summary: "Older summary" },
      ]),
    });
    renderAs("Viewer");
    await screen.findByText(ANALYSIS.summary);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText("Earlier analyses (1)")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("Older summary")).toBeInTheDocument());
  });
});
