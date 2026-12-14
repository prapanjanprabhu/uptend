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

describe("ApplicationForm Node.js applications and static sites", () => {
  async function save(container: HTMLElement, saved: { body: UptendYamlConfig | null }) {
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(saved.body).not.toBeNull());
    return saved.body!;
  }

  it("saves a Node.js server with only its own settings", async () => {
    const saved = mockApi();
    const { container } = render(<ApplicationForm initialConfig={BASE} />);
    fireEvent.click(screen.getByRole("radio", { name: "Node.js server" }));
    expect(screen.queryByLabelText("Python version")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Node.js version")).toHaveValue("24");
    expect(screen.getByRole("option", { name: "Node.js 20 (end of life)" })).toBeInTheDocument();
    expect(screen.getByLabelText("Health check path")).toHaveValue("/");

    fireEvent.change(screen.getByLabelText("Node.js version"), { target: { value: "22" } });
    const body = await save(container, saved);
    expect(body.windows).toMatchObject({
      runtime: "node",
      node_version: "22",
      build_script: null,
      start_script: "start",
      start_file: null,
      start_args: [],
    });
    expect(body.windows).not.toHaveProperty("wsgi_module");
    expect(body.windows).not.toHaveProperty("python_version");
    expect(body.health?.path).toBe("/");
  });

  it("starts a Node.js server from a file with arguments and no build", async () => {
    const saved = mockApi();
    const { container } = render(<ApplicationForm initialConfig={BASE} />);
    fireEvent.click(screen.getByRole("radio", { name: "Node.js server" }));
    fireEvent.change(screen.getByLabelText("Build step"), { target: { value: "none" } });
    fireEvent.click(screen.getByRole("radio", { name: "A file node runs" }));
    fireEvent.change(screen.getByLabelText(/Start file/), { target: { value: "server.js" } });
    fireEvent.change(screen.getByLabelText(/Arguments/), {
      target: { value: "--trace-warnings  --max-old-space-size=512 " },
    });
    const body = await save(container, saved);
    expect(body.windows).toMatchObject({
      runtime: "node",
      build_script: "",
      start_script: null,
      start_file: "server.js",
      start_args: ["--trace-warnings", "--max-old-space-size=512"],
    });
  });

  it("saves a static site of plain files as a single-page app", async () => {
    const saved = mockApi();
    const { container } = render(<ApplicationForm initialConfig={BASE} />);
    fireEvent.click(screen.getByRole("radio", { name: "Static site" }));
    fireEvent.change(screen.getByLabelText("Build with"), { target: { value: "" } });
    expect(screen.queryByLabelText("Build step")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Site folder/), { target: { value: "public" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Single-page app/ }));
    const body = await save(container, saved);
    expect(body.windows).toMatchObject({
      runtime: "static",
      node_version: null,
      build_script: null,
      output_dir: "public",
      spa_fallback: true,
    });
  });

  it("loads a saved Node.js application and a saved static site as they were", () => {
    mockApi();
    const { unmount } = render(
      <ApplicationForm
        applicationId="app-1"
        initialConfig={
          {
            ...BASE,
            adapter: "linux-systemd",
            linux_systemd: {
              runtime: "node",
              node_version: "26",
              build_script: "build:prod",
              start_file: "dist/main.js",
              start_args: ["--inspect=0"],
              requirements_file: "requirements.txt",
              manage_py: "manage.py",
            },
          } as UptendYamlConfig
        }
      />,
    );
    expect(screen.getByRole("radio", { name: "Node.js server" })).toBeChecked();
    expect(screen.getByLabelText("Node.js version")).toHaveValue("26");
    expect(screen.getByLabelText("Build step")).toHaveValue("script");
    expect(screen.getByLabelText("Build script")).toHaveValue("build:prod");
    expect(screen.getByRole("radio", { name: "A file node runs" })).toBeChecked();
    expect(screen.getByLabelText(/Arguments/)).toHaveValue("--inspect=0");
    unmount();

    render(
      <ApplicationForm
        applicationId="app-1"
        initialConfig={
          {
            ...BASE,
            windows: {
              runtime: "static",
              node_version: null,
              output_dir: ".",
              requirements_file: "requirements.txt",
              manage_py: "manage.py",
            },
          } as UptendYamlConfig
        }
      />,
    );
    expect(screen.getByRole("radio", { name: "Static site" })).toBeChecked();
    expect(screen.getByLabelText("Build with")).toHaveValue("");
    expect(screen.getByLabelText(/Site folder/)).toHaveValue(".");
  });
});

describe("ApplicationForm Git source", () => {
  const GIT: UptendYamlConfig = {
    ...BASE,
    source: { type: "git", location: "https://github.com/acme/shop.git", ref: "main" },
    windows: {
      runtime: "static",
      output_dir: "dist",
      node_version: "22",
      requirements_file: "requirements.txt",
      manage_py: "manage.py",
    },
  };

  function mockGitApi() {
    const calls: { method: string; path: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const path = url.replace(/^https?:\/\/[^/]+/, "");
        if (path === "/servers") return new Response(JSON.stringify([SERVER]));
        const method = init?.method ?? "GET";
        calls.push({ method, path, body: init?.body ? JSON.parse(init.body as string) : null });
        if (method === "PATCH" || method === "POST") {
          return new Response(JSON.stringify({ id: "app-1" }));
        }
        if (path === "/applications/app-1/source/token") return new Response(null, { status: 204 });
        return new Response("{}", { status: 404 });
      }),
    );
    return calls;
  }

  it("offers Git as a deployable source", () => {
    mockGitApi();
    render(<ApplicationForm initialConfig={BASE} />);
    expect(screen.getByRole("radio", { name: "Git repository" })).toBeInTheDocument();
    expect(screen.queryByText(/not yet deployable/)).not.toBeInTheDocument();
    expect(screen.queryByText(/does not deploy Git sources/)).not.toBeInTheDocument();
  });

  it("saves the repository settings, then the access token on its own", async () => {
    const calls = mockGitApi();
    const { container } = render(<ApplicationForm applicationId="app-1" initialConfig={GIT} />);
    fireEvent.change(screen.getByLabelText(/Folder inside the repository/), {
      target: { value: "web" },
    });
    fireEvent.change(screen.getByLabelText(/^Access token/), { target: { value: "ghp_secret" } });
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    const saved = calls.find((c) => c.method === "PATCH")!.body as UptendYamlConfig;
    expect(saved.source).toEqual({
      type: "git",
      location: "https://github.com/acme/shop.git",
      ref: "main",
      username: null,
      subdirectory: "web",
    });
    expect(JSON.stringify(saved)).not.toContain("ghp_secret");
    expect(calls.find((c) => c.method === "PUT")).toEqual({
      method: "PUT",
      path: "/applications/app-1/source/token",
      body: { token: "ghp_secret" },
    });
  });

  it("keeps a saved token unless asked to remove it", async () => {
    const calls = mockGitApi();
    const { container } = render(
      <ApplicationForm applicationId="app-1" initialConfig={GIT} sourceTokenSet />,
    );
    expect(screen.getByLabelText(/^Access token/)).toHaveAttribute(
      "placeholder",
      "saved — leave blank to keep it",
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /Remove the saved access token/ }));
    fireEvent.submit(container.querySelector("form")!);
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("warns that moving the repository to another host drops the saved token", () => {
    mockGitApi();
    render(<ApplicationForm applicationId="app-1" initialConfig={GIT} sourceTokenSet />);
    fireEvent.change(screen.getByLabelText(/Repository address/), {
      target: { value: "https://gitlab.example.com/acme/shop.git" },
    });
    expect(screen.getByText(/is removed when you save this address/)).toBeInTheDocument();
  });

  it("explains an SSH address before saving", () => {
    mockGitApi();
    render(<ApplicationForm initialConfig={GIT} />);
    fireEvent.change(screen.getByLabelText(/Repository address/), {
      target: { value: "git@github.com:acme/shop.git" },
    });
    expect(screen.getByText(/SSH addresses are not supported/)).toBeInTheDocument();
  });
});
