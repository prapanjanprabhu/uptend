import { describe, expect, it } from "vitest";
import { nativeSectionToSave } from "./ApplicationForm";
import type { NativeSection } from "@/lib/types";

const section: NativeSection = {
  requirements_file: "requirements.txt",
  manage_py: "manage.py",
  python_version: "3.12",
  wsgi_module: "erp.wsgi",
  settings_module: "erp.settings",
  node_version: "24",
  start_script: "start",
  output_dir: "dist",
  dotnet_version: "10.0",
  project_file: " src/Shop.Web/Shop.Web.csproj ",
  entry_assembly: "publish/Shop.dll",
  build_configuration: "",
};
const choices = {
  pythonSource: "managed" as const,
  buildMode: "auto" as const,
  startMode: "script" as const,
};

describe("nativeSectionToSave for .NET", () => {
  it("saves only the .NET settings of a project built from source", () => {
    const saved = nativeSectionToSave("dotnet", section, { ...choices, dotnetSource: "source" });
    expect(saved).toMatchObject({
      runtime: "dotnet",
      dotnet_version: "10.0",
      project_file: "src/Shop.Web/Shop.Web.csproj",
      entry_assembly: null,
      build_configuration: null,
    });
    for (const key of [
      "python_version",
      "wsgi_module",
      "node_version",
      "start_script",
      "output_dir",
    ]) {
      expect(saved).not.toHaveProperty(key);
    }
  });

  it("saves the published .dll and builds nothing", () => {
    const saved = nativeSectionToSave(
      "dotnet",
      { ...section, dotnet_version: "" },
      { ...choices, dotnetSource: "published" },
    );
    expect(saved).toMatchObject({
      runtime: "dotnet",
      dotnet_version: null,
      project_file: null,
      entry_assembly: "publish/Shop.dll",
      build_configuration: null,
    });
  });

  it("saves a published site for IIS to serve", () => {
    const saved = nativeSectionToSave(
      "dotnet",
      { ...section, dotnet_version: "", site_dir: " publish " },
      { ...choices, dotnetSource: "site", dotnetHosting: "iis" },
    );
    expect(saved).toMatchObject({
      runtime: "dotnet",
      hosting: "iis",
      site_dir: "publish",
      project_file: null,
      entry_assembly: null,
      build_configuration: null,
    });
    const atTheTop = nativeSectionToSave(
      "dotnet",
      { ...section, site_dir: "" },
      { ...choices, dotnetSource: "site", dotnetHosting: "iis" },
    );
    expect(atTheTop.site_dir).toBe(".");
  });

  it("builds a project for IIS, and never serves a site folder as a service", () => {
    const built = nativeSectionToSave("dotnet", section, {
      ...choices,
      dotnetSource: "source",
      dotnetHosting: "iis",
    });
    expect(built).toMatchObject({ hosting: "iis", site_dir: null });
    expect(built.project_file).toBe("src/Shop.Web/Shop.Web.csproj");
    const service = nativeSectionToSave(
      "dotnet",
      { ...section, site_dir: "publish" },
      { ...choices, dotnetSource: "site", dotnetHosting: "service" },
    );
    expect(service).toMatchObject({ hosting: "service", site_dir: null });
  });

  it("leaves .NET settings out of the other runtimes", () => {
    for (const kind of ["python", "node", "static"] as const) {
      const saved = nativeSectionToSave(kind, section, choices);
      expect(saved).not.toHaveProperty("dotnet_version");
      expect(saved).not.toHaveProperty("entry_assembly");
    }
  });
});
