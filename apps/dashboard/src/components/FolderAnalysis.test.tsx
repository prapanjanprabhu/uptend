import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FolderAnalysis,
  applyEnvPlan,
  defaultEnvPlan,
  plannedSecretNames,
  type AnalyzedEnvVar,
  type FolderAnalysisResult,
} from "./FolderAnalysis";

const secretKey: AnalyzedEnvVar = {
  name: "DJANGO_SECRET_KEY",
  required: true,
  conditional: true,
  has_default: false,
  secret_like: true,
  generatable: true,
  in_dotenv: true,
  in_example: false,
};
const dbPassword: AnalyzedEnvVar = {
  name: "DB_PASSWORD",
  required: true,
  has_default: false,
  secret_like: true,
  generatable: false,
  in_dotenv: true,
  in_example: false,
};
const apiToken: AnalyzedEnvVar = { ...dbPassword, name: "API_TOKEN", in_dotenv: false };
const optional: AnalyzedEnvVar = {
  ...dbPassword,
  name: "CACHE_URL",
  required: false,
  has_default: true,
  secret_like: false,
  in_dotenv: false,
};

const RESULT: FolderAnalysisResult = {
  path: "C:appserp",
  project_dir: "C:appserp",
  nested: false,
  fields: {
    wsgi_module: { value: "erp.wsgi", status: "detected" },
    settings_module: { value: "erp.settings", status: "detected" },
    python_executable: { value: "C:Python312python.exe", status: "guess", note: "newest" },
    requirements_file: { value: "requirements.txt", status: "missing" },
  },
  env_vars: [secretKey, dbPassword, apiToken, optional],
  python_candidates: [],
  has_dotenv: true,
  warnings: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("defaultEnvPlan", () => {
  it("generates a Django key, imports .env secrets, asks for the rest, skips optional ones", () => {
    const plan = defaultEnvPlan(RESULT.env_vars);
    expect(plan.DJANGO_SECRET_KEY?.action).toBe("generate");
    expect(plan.DB_PASSWORD?.action).toBe("import");
    expect(plan.API_TOKEN?.action).toBe("value");
    expect(plan.CACHE_URL?.action).toBe("skip");
    expect(plannedSecretNames(plan)).toEqual(["DJANGO_SECRET_KEY", "DB_PASSWORD", "API_TOKEN"]);
  });
});

describe("FolderAnalysis", () => {
  it("analyzes, reports detected settings and applies only the ones that were found", async () => {
    // A fresh Response per call: the automatic analysis can fire a second
    // request on a slow run, and a Response body can be read only once.
    const fetchMock = vi.fn().mockImplementation(async () => new Response(JSON.stringify(RESULT)));
    vi.stubGlobal("fetch", fetchMock);
    const onApply = vi.fn();
    const onAnalysis = vi.fn();
    const onPlan = vi.fn();

    render(
      <FolderAnalysis
        serverId="srv-1"
        path="C:/apps/erp"
        analysis={null}
        plan={{}}
        onAnalysis={onAnalysis}
        onPlan={onPlan}
        onApply={onApply}
        onUsePath={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /analyze folder/i }));

    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0]?.[0]).toEqual({
      wsgi_module: "erp.wsgi",
      settings_module: "erp.settings",
      python_executable: "C:Python312python.exe",
      runtime: "python",
    });
    expect(onAnalysis).toHaveBeenCalledWith(RESULT);
    expect(onPlan.mock.calls[0]?.[0].DJANGO_SECRET_KEY.action).toBe("generate");
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(body).toEqual({ server_id: "srv-1", path: "C:/apps/erp" });
  });

  it("applies what it found in a Node.js project and shows the framework", async () => {
    const nodeResult: FolderAnalysisResult = {
      kind: "node",
      framework: "next",
      framework_label: "Next.js",
      path: "/srv/shop",
      project_dir: "/srv/shop",
      nested: false,
      fields: {
        runtime: { value: "node", status: "detected", note: "Next.js" },
        node_version: { value: "22", status: "detected", note: 'satisfies engines.node ">=20"' },
        package_manager: { value: "pnpm", status: "detected", note: "pnpm-lock.yaml" },
        build_script: { value: "build", status: "detected", note: "next build" },
        start_script: { value: "start", status: "detected", note: "next start" },
      },
      env_vars: [
        { ...optional, name: "DATABASE_URL", has_default: false },
        { ...optional, name: "LOG_LEVEL" },
      ],
      python_candidates: [],
      has_dotenv: false,
      warnings: ["the code never reads process.env.PORT"],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify(nodeResult))),
    );
    const onApply = vi.fn();
    const { rerender } = render(
      <FolderAnalysis
        serverId="srv-1"
        path="/srv/shop"
        analysis={null}
        plan={{}}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={onApply}
        onUsePath={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /analyze folder/i }));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    // package_manager is reported, not a setting.
    expect(onApply.mock.calls[0]?.[0]).toEqual({
      runtime: "node",
      node_version: "22",
      build_script: "build",
      start_script: "start",
    });

    rerender(
      <FolderAnalysis
        serverId="srv-1"
        path="/srv/shop"
        analysis={nodeResult}
        plan={{}}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={onApply}
        onUsePath={vi.fn()}
      />,
    );
    expect(screen.getByText("Next.js", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText("Node.js server")).toBeInTheDocument();
    expect(screen.getByText("pnpm")).toBeInTheDocument();
    expect(screen.queryByText("WSGI module")).not.toBeInTheDocument();
    // Read without a fallback: listed. Read with one: counted as hidden.
    expect(screen.getByText("DATABASE_URL")).toBeInTheDocument();
    expect(screen.queryByText("LOG_LEVEL")).not.toBeInTheDocument();
    expect(screen.getByText(/with fallbacks in your code are not listed/)).toBeInTheDocument();
    expect(screen.getByText("the code never reads process.env.PORT")).toBeInTheDocument();
  });

  it("applies what it found in a .NET project and shows the kind of application", async () => {
    const dotnetResult: FolderAnalysisResult = {
      kind: "dotnet",
      framework: "aspnetcore",
      framework_label: "ASP.NET Core",
      path: "C:/src/shop",
      project_dir: "C:/src/shop",
      nested: false,
      fields: {
        runtime: { value: "dotnet", status: "detected", note: "ASP.NET Core" },
        project_file: {
          value: "src/Shop.Web/Shop.Web.csproj",
          status: "detected",
          note: "the web project among 3 projects",
        },
        dotnet_version: {
          value: "10.0",
          status: "detected",
          note: "Shop.Web.csproj targets net10.0",
        },
        build_configuration: { value: "Release", status: "guess", note: "default" },
      },
      env_vars: [
        {
          ...dbPassword,
          name: "ConnectionStrings__Default",
          in_dotenv: false,
          in_example: true,
          required: false,
          has_default: true,
        },
        { ...optional, name: "STRIPE_API_KEY", secret_like: true, has_default: false },
        { ...optional, name: "FeatureFlags__Beta" },
      ],
      python_candidates: [],
      has_dotenv: false,
      warnings: ["the folder also has a package.json"],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async () => new Response(JSON.stringify(dotnetResult))),
    );
    const onApply = vi.fn();
    const { rerender } = render(
      <FolderAnalysis
        serverId="srv-1"
        path="C:/src/shop"
        analysis={null}
        plan={{}}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={onApply}
        onUsePath={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /analyze folder/i }));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0]?.[0]).toEqual({
      runtime: "dotnet",
      project_file: "src/Shop.Web/Shop.Web.csproj",
      dotnet_version: "10.0",
      build_configuration: "Release",
    });

    rerender(
      <FolderAnalysis
        serverId="srv-1"
        path="C:/src/shop"
        analysis={dotnetResult}
        plan={{}}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={onApply}
        onUsePath={vi.fn()}
      />,
    );
    expect(screen.getByText("ASP.NET Core", { selector: "strong" })).toBeInTheDocument();
    expect(screen.getByText(".NET application")).toBeInTheDocument();
    expect(screen.getByText("Uptend-managed .NET")).toBeInTheDocument();
    expect(screen.queryByText("WSGI module")).not.toBeInTheDocument();
    expect(screen.queryByText("Start script")).not.toBeInTheDocument();
    // In appsettings.json, or read without a fallback: listed.
    expect(screen.getByText("ConnectionStrings__Default")).toBeInTheDocument();
    expect(screen.getByText("STRIPE_API_KEY")).toBeInTheDocument();
    expect(screen.queryByText("FeatureFlags__Beta")).not.toBeInTheDocument();
  });

  it("passes on the suggested Uptend-managed Python and explains it", async () => {
    const result: FolderAnalysisResult = {
      ...RESULT,
      fields: {
        ...RESULT.fields,
        python_version: {
          value: "3.10",
          status: "detected",
          note: "Django 3.2 supports Python 3.6–3.10 — using 3.10",
        },
      },
      django_version: "3.2",
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(result))),
    );
    const onApply = vi.fn();
    const { rerender } = render(
      <FolderAnalysis
        serverId="srv-1"
        path="C:/apps/erp"
        analysis={null}
        plan={{}}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={onApply}
        onUsePath={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /analyze folder/i }));
    await waitFor(() => expect(onApply).toHaveBeenCalled());
    expect(onApply.mock.calls[0]?.[0]).toMatchObject({
      python_version: "3.10",
      python_executable: "C:Python312python.exe",
    });

    rerender(
      <FolderAnalysis
        serverId="srv-1"
        path="C:/apps/erp"
        analysis={result}
        plan={{}}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={onApply}
        onUsePath={vi.fn()}
      />,
    );
    const row = screen.getByText("Uptend-managed Python").closest("tr")!;
    expect(row).toHaveTextContent("3.10");
    expect(row).toHaveTextContent("Django 3.2 supports Python 3.6–3.10");
  });

  it("needs a selected server before it can analyze", () => {
    render(
      <FolderAnalysis
        serverId=""
        path="C:/apps/erp"
        analysis={null}
        plan={{}}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={vi.fn()}
        onUsePath={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: /analyze folder/i })).toBeDisabled();
  });

  it("lists the variables with their chosen action and hides optional ones", () => {
    render(
      <FolderAnalysis
        serverId="srv-1"
        path="C:/apps/erp"
        analysis={RESULT}
        plan={defaultEnvPlan(RESULT.env_vars)}
        onAnalysis={vi.fn()}
        onPlan={vi.fn()}
        onApply={vi.fn()}
        onUsePath={vi.fn()}
      />,
    );
    expect(screen.getByText("DJANGO_SECRET_KEY")).toBeInTheDocument();
    expect(screen.getByText("required in production")).toBeInTheDocument();
    expect(screen.queryByText("CACHE_URL")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Action for API_TOKEN")).toHaveValue("value");
    expect(screen.getByLabelText("Value for API_TOKEN")).toHaveAttribute("type", "password");
  });
});

describe("applyEnvPlan", () => {
  it("generates, sets and imports secrets and reports problems", async () => {
    const calls: [string, unknown][] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push([url, init?.body ? JSON.parse(init.body as string) : null]);
      if (url.endsWith("/import-env")) {
        return new Response(JSON.stringify({ imported: ["A"], missing: ["B"] }));
      }
      return new Response(null, { status: 204 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const failures = await applyEnvPlan("app-1", {
      DJANGO_SECRET_KEY: { action: "generate", value: "" },
      API_TOKEN: { action: "value", value: "tok" },
      EMPTY: { action: "value", value: "" },
      A: { action: "import", value: "" },
      B: { action: "import", value: "" },
      SKIPPED: { action: "skip", value: "" },
    });

    expect(failures).toEqual(["EMPTY: no value entered", "B: not found in the .env file"]);
    const urls = calls.map(([url]) => url.replace(/^.*\/applications\//, ""));
    expect(urls).toEqual(["app-1/secrets/generate", "app-1/secrets", "app-1/secrets/import-env"]);
    expect(calls[2]?.[1]).toEqual({ keys: ["A", "B"] });
  });
});

describe("FolderAnalysis of a Git repository", () => {
  const GIT_RESULT: FolderAnalysisResult = {
    ...RESULT,
    kind: "node",
    framework: "vite",
    framework_label: "Vite",
    path: "https://github.com/acme/shop.git",
    project_dir: "web",
    nested: true,
    subdirectory: "web",
    fields: { runtime: { value: "static", status: "detected" } },
    env_vars: [],
    has_dotenv: false,
    checkout: 'checked out branch main at 0123456789ab ("Release 2")',
  };

  it("analyzes on a click with the typed token and offers the project's folder", async () => {
    let sent: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        sent = JSON.parse(init!.body as string);
        return new Response(JSON.stringify(GIT_RESULT));
      }),
    );
    const onAnalysis = vi.fn();
    const onUseSubdirectory = vi.fn();
    const { rerender } = render(
      <FolderAnalysis
        serverId="s1"
        path="https://github.com/acme/shop.git"
        analysis={null}
        plan={{}}
        onAnalysis={onAnalysis}
        onPlan={() => {}}
        onApply={() => {}}
        onUsePath={() => {}}
        git={{
          location: "https://github.com/acme/shop.git",
          ref: "",
          username: "",
          subdirectory: "",
          token: "ghp_typed",
          applicationId: "app-1",
        }}
        onUseSubdirectory={onUseSubdirectory}
      />,
    );
    // A repository is downloaded only when asked.
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(sent).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Analyze repository" }));
    await waitFor(() => expect(onAnalysis).toHaveBeenCalled());
    expect(sent).toEqual({
      server_id: "s1",
      git: {
        type: "git",
        location: "https://github.com/acme/shop.git",
        ref: null,
        username: null,
        subdirectory: null,
      },
      token: "ghp_typed",
    });

    rerender(
      <FolderAnalysis
        serverId="s1"
        path="https://github.com/acme/shop.git"
        analysis={GIT_RESULT}
        plan={{}}
        onAnalysis={onAnalysis}
        onPlan={() => {}}
        onApply={() => {}}
        onUsePath={() => {}}
        git={{
          location: "https://github.com/acme/shop.git",
          ref: "",
          username: "",
          subdirectory: "",
          token: "",
          applicationId: "app-1",
        }}
        onUseSubdirectory={onUseSubdirectory}
      />,
    );
    expect(screen.getByText(/Checked out branch main at 0123456789ab/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Deploy that folder" }));
    expect(onUseSubdirectory).toHaveBeenCalledWith("web");
  });

  it("uses the saved application's token when none is typed", async () => {
    let sent: Record<string, unknown> | null = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        sent = JSON.parse(init!.body as string);
        return new Response(JSON.stringify(GIT_RESULT));
      }),
    );
    render(
      <FolderAnalysis
        serverId="s1"
        path="https://github.com/acme/shop.git"
        analysis={null}
        plan={{}}
        onAnalysis={() => {}}
        onPlan={() => {}}
        onApply={() => {}}
        onUsePath={() => {}}
        git={{
          location: "https://github.com/acme/shop.git",
          ref: "v2",
          username: "",
          subdirectory: "web",
          token: "",
          applicationId: "app-1",
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Analyze repository" }));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent).toMatchObject({
      application_id: "app-1",
      git: { ref: "v2", subdirectory: "web" },
    });
    expect(sent).not.toHaveProperty("token");
  });
});
