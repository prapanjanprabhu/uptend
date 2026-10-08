import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApplicationForm } from "./ApplicationForm";
import type { HealerYamlConfig } from "@/lib/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const SERVER = {
  id: "s1",
  name: "win1",
  hostname: "win1",
  os: "windows",
  online: true,
  agent_version: "1.0.0",
};

function mockApi() {
  const saved: { body: HealerYamlConfig | null } = { body: null };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = url.replace(/^https?:\/\/[^/]+/, "");
      if (path === "/servers") return new Response(JSON.stringify([SERVER]));
      if (init?.method === "PATCH" || init?.method === "POST") {
        saved.body = JSON.parse(init.body as string);
        return new Response(JSON.stringify({ id: "app-1" }));
      }
      return new Response("{}", { status: 404 });
    }),
  );
  return saved;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const BASE: HealerYamlConfig = {
  version: 1,
  name: "shop",
  adapter: "windows-waitress-service",
  server_id: "s1",
  server_ids: ["s1"],
};

describe("ApplicationForm recovery section", () => {
  it("shows defaults when the application has no recovery config", async () => {
    mockApi();
    render(<ApplicationForm applicationId="app-1" initialConfig={BASE} />);
    expect(screen.getByRole("heading", { name: "Automatic recovery" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Restart attempts/)).toHaveValue(3);
    expect(screen.getByLabelText(/Cooldown between restarts/)).toHaveValue(30);
    expect(screen.getByRole("checkbox", { name: /Replace an instance/ })).toBeChecked();
    expect(screen.getByLabelText("If recovery gives up")).toHaveValue("off");
    expect(screen.getByText(/never happens without a person approving/)).toBeInTheDocument();
  });

  it("loads existing values and saves edited recovery settings", async () => {
    const saved = mockApi();
    const { container } = render(
      <ApplicationForm
        applicationId="app-1"
        initialConfig={{
          ...BASE,
          recovery: {
            max_restart_attempts: 5,
            restart_cooldown_seconds: 60,
            replace_failed_instances: false,
            rollback: "propose",
          },
        }}
      />,
    );
    expect(screen.getByLabelText(/Restart attempts/)).toHaveValue(5);
    expect(screen.getByLabelText("If recovery gives up")).toHaveValue("propose");
    expect(screen.getByRole("checkbox", { name: /Replace an instance/ })).not.toBeChecked();

    fireEvent.change(screen.getByLabelText(/Restart attempts/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Cooldown between restarts/), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Replace an instance/ }));
    fireEvent.change(screen.getByLabelText("If recovery gives up"), { target: { value: "off" } });

    // Other required fields are blank in this fixture; submit bypassing browser validation.
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(saved.body).not.toBeNull());
    expect(saved.body?.recovery).toEqual({
      max_restart_attempts: 2,
      restart_cooldown_seconds: 10,
      replace_failed_instances: true,
      rollback: "off",
    });
  });
});
