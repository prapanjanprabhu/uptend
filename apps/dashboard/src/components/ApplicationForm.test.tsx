import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApplicationForm } from "./ApplicationForm";
import type { UptendYamlConfig } from "@/lib/types";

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
  const saved: { body: UptendYamlConfig | null } = { body: null };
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

const BASE: UptendYamlConfig = {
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
          },
        }}
      />,
    );
    expect(screen.getByLabelText(/Restart attempts/)).toHaveValue(5);
    expect(screen.getByRole("checkbox", { name: /Replace an instance/ })).not.toBeChecked();

    fireEvent.change(screen.getByLabelText(/Restart attempts/), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText(/Cooldown between restarts/), {
      target: { value: "10" },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /Replace an instance/ }));

    // Other required fields are blank in this fixture; submit bypassing browser validation.
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(saved.body).not.toBeNull());
    expect(saved.body?.recovery).toEqual({
      max_restart_attempts: 2,
      restart_cooldown_seconds: 10,
      replace_failed_instances: true,
    });
  });
});

describe("ApplicationForm Python choice", () => {
  const runtime = { wsgi_module: "shop.wsgi", settings_module: "shop.settings" };

  async function save(container: HTMLElement, saved: { body: UptendYamlConfig | null }) {
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(saved.body).not.toBeNull());
    return saved.body!;
  }

  it("starts a new application on an Uptend-managed Python 3.12 and saves only the version", async () => {
    const saved = mockApi();
    const { container } = render(<ApplicationForm initialConfig={BASE} />);
    expect(screen.getByRole("radio", { name: "Uptend-managed Python" })).toBeChecked();
    expect(screen.getByLabelText("Python version")).toHaveValue("3.12");
    expect(screen.queryByLabelText("Python executable")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Python 3.10 (end of life)" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Python version"), { target: { value: "3.10" } });
    const body = await save(container, saved);
    expect(body.windows?.python_version).toBe("3.10");
    expect(body.windows?.python_executable).toBeNull();
  });

  it("can use a Python already on the server instead, and then saves only the path", async () => {
    const saved = mockApi();
    const { container } = render(<ApplicationForm initialConfig={BASE} />);
    fireEvent.click(screen.getByRole("radio", { name: "Python already on the server" }));
    expect(screen.queryByLabelText("Python version")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Python executable"), {
      target: { value: "C:\\Python311\\python.exe" },
    });
    const body = await save(container, saved);
    expect(body.windows?.python_executable).toBe("C:\\Python311\\python.exe");
    expect(body.windows?.python_version).toBeNull();
  });

  it("keeps a saved application on its server path", () => {
    mockApi();
    render(
      <ApplicationForm
        applicationId="app-1"
        initialConfig={
          {
            ...BASE,
            windows: { ...runtime, python_executable: "C:\\Python39\\python.exe" },
          } as UptendYamlConfig
        }
      />,
    );
    expect(screen.getByRole("radio", { name: "Python already on the server" })).toBeChecked();
    expect(screen.getByLabelText("Python executable")).toHaveValue("C:\\Python39\\python.exe");
  });

  it("loads a saved managed version and saves it under linux_systemd for the native adapter", async () => {
    const saved = mockApi();
    const { container } = render(
      <ApplicationForm
        applicationId="app-1"
        initialConfig={
          {
            ...BASE,
            adapter: "linux-systemd",
            linux_systemd: { ...runtime, python_version: "3.13", python_executable: null },
          } as UptendYamlConfig
        }
      />,
    );
    expect(screen.getByRole("radio", { name: "Uptend-managed Python" })).toBeChecked();
    expect(screen.getByLabelText("Python version")).toHaveValue("3.13");
    const body = await save(container, saved);
    expect(body.windows).toBeNull();
    expect(body.linux_systemd?.python_version).toBe("3.13");
    expect(body.linux_systemd?.python_executable).toBeNull();
  });
});
