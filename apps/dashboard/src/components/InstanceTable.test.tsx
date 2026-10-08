import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CurrentUserProvider } from "./CurrentUserProvider";
import { InstanceTable } from "./InstanceTable";

const INSTANCE = {
  id: "i-1",
  port: 8001,
  server_name: "srv",
  status: "running",
  healthy: true,
  response_time_ms: 12,
  release_version: "v1",
  failure_reason: null,
  healing_attempts: 0,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("InstanceTable approval gating", () => {
  it("shows the approval notice when a restart needs approval", async () => {
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        return {
          ok: true,
          status: 202,
          json: async () => ({
            approval_required: true,
            approval_id: "appr-4",
            message: "Restart needs approval.",
          }),
        };
      }
      return { ok: true, status: 200, json: async () => [INSTANCE] };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <CurrentUserProvider user={{ id: "u1", username: "op", roles: ["Operator"] }}>
        <InstanceTable applicationId="app-1" />
      </CurrentUserProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /^restart$/i }));

    expect(await screen.findByText(/waiting for approval/i)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("link", { name: /view request/i })).toHaveAttribute(
        "href",
        "/approvals?id=appr-4",
      ),
    );
    expect(screen.queryByText(/could not/i)).not.toBeInTheDocument();
  });
});
