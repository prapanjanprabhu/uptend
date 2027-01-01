import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANAGED_DOTNET,
  END_OF_LIFE_DOTNET_VERSIONS,
  MANAGED_DOTNET_VERSIONS,
  describeDotnetRuntime,
  dotnetSourceOf,
  managedDotnetLabel,
} from "./dotnet";

describe("managed .NET versions", () => {
  it("offers the default and marks end-of-support versions", () => {
    expect(MANAGED_DOTNET_VERSIONS).toContain(DEFAULT_MANAGED_DOTNET);
    for (const version of END_OF_LIFE_DOTNET_VERSIONS) {
      expect(MANAGED_DOTNET_VERSIONS).toContain(version);
      expect(managedDotnetLabel(version)).toBe(`.NET ${version} (end of support)`);
    }
    expect(managedDotnetLabel("10.0")).toBe(".NET 10.0 (LTS, recommended)");
    expect(managedDotnetLabel("11.0")).toBe(".NET 11.0");
  });
});

describe("describeDotnetRuntime", () => {
  const rows = (section: Parameters<typeof describeDotnetRuntime>[0]) =>
    Object.fromEntries(describeDotnetRuntime(section).map((row) => [row.label, row.value]));

  it("describes a project built from source", () => {
    expect(rows({ dotnet_version: "10.0", project_file: "src/Shop.Web/Shop.Web.csproj" })).toEqual({
      "Runs as": ".NET application",
      ".NET": "Uptend-managed .NET 10.0",
      Project: "src/Shop.Web/Shop.Web.csproj",
      Build: "dotnet publish (Release)",
    });
    expect(rows({ build_configuration: "Staging" })).toEqual({
      "Runs as": ".NET application",
      ".NET": "the version the project targets",
      Project: "found in the source",
      Build: "dotnet publish (Staging)",
    });
  });

  it("describes published output", () => {
    expect(rows({ entry_assembly: "publish/Shop.dll" })).toEqual({
      "Runs as": "Published .NET application",
      ".NET": "the version it was built for (none for a self-contained build)",
      Application: "dotnet publish/Shop.dll",
    });
    expect(dotnetSourceOf({ entry_assembly: "publish/Shop.dll" })).toBe("published");
    expect(dotnetSourceOf({ entry_assembly: null })).toBe("source");
  });

  it("describes a published site under IIS", () => {
    expect(rows({ hosting: "iis", site_dir: "publish" })).toEqual({
      "Runs as": "Published site under IIS",
      "Hosted by": "IIS: a site and an application pool for each instance",
      Site: "publish",
      ".NET": "Windows' own .NET Framework 4.x, or the .NET an ASP.NET Core site was built for",
    });
    expect(rows({ hosting: "iis", site_dir: "." }).Site).toBe("the top of the source");
    expect(dotnetSourceOf({ site_dir: "publish" })).toBe("site");
  });

  it("says when a project is hosted by IIS", () => {
    expect(rows({ hosting: "iis", project_file: "Shop.csproj" })).toMatchObject({
      "Runs as": ".NET application",
      "Hosted by": "IIS: a site and an application pool for each instance",
      Project: "Shop.csproj",
    });
    expect(rows({ hosting: "service" })).not.toHaveProperty("Hosted by");
  });
});
