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
    });
    expect(onAnalysis).toHaveBeenCalledWith(RESULT);
    expect(onPlan.mock.calls[0]?.[0].DJANGO_SECRET_KEY.action).toBe("generate");
    const body = JSON.parse(fetchMock.mock.calls[0]?.[1].body);
    expect(body).toEqual({ server_id: "srv-1", path: "C:/apps/erp" });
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
