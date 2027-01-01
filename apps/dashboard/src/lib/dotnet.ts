// .NET release channels the Agent can install itself ("Uptend-managed
// .NET SDK"). Must match MANAGED_DOTNET_VERSIONS in the Control Plane's
// app/schemas/uptend_yaml.py and the Agent's managed_dotnet.go; the Agent's
// tests check all three agree.
export const MANAGED_DOTNET_VERSIONS = ["8.0", "9.0", "10.0", "11.0"];

/** Past their end of support (no security fixes); offered for old projects. */
export const END_OF_LIFE_DOTNET_VERSIONS = ["8.0", "9.0"];

/** The current long-term-support release. */
export const DEFAULT_MANAGED_DOTNET = "10.0";

export function managedDotnetLabel(version: string): string {
  if (END_OF_LIFE_DOTNET_VERSIONS.includes(version)) return `.NET ${version} (end of support)`;
  if (version === DEFAULT_MANAGED_DOTNET) return `.NET ${version} (LTS, recommended)`;
  return `.NET ${version}`;
}

/**
 * source: `dotnet publish` of a project; published: run a published .dll as
 * it is; site: a published site folder IIS serves as it is (hosting iis),
 * such as a .NET Framework site.
 */
export type DotnetSource = "source" | "published" | "site";

/** service: each instance is a service the Agent runs; iis: an IIS site (Windows). */
export type DotnetHosting = "service" | "iis";

export function dotnetSourceOf(section: {
  entry_assembly?: string | null;
  site_dir?: string | null;
}): DotnetSource {
  if (section.entry_assembly) return "published";
  return section.site_dir ? "site" : "source";
}

/** How a .NET application is described on its detail page. */
export function describeDotnetRuntime(section: {
  dotnet_version?: string | null;
  project_file?: string | null;
  entry_assembly?: string | null;
  build_configuration?: string | null;
  hosting?: DotnetHosting | null;
  site_dir?: string | null;
}): { label: string; value: string }[] {
  const source = dotnetSourceOf(section);
  const iis = section.hosting === "iis";
  const hosted = iis
    ? [{ label: "Hosted by", value: "IIS: a site and an application pool for each instance" }]
    : [];
  if (source === "site") {
    return [
      { label: "Runs as", value: "Published site under IIS" },
      ...hosted,
      {
        label: "Site",
        value: section.site_dir === "." ? "the top of the source" : `${section.site_dir}`,
      },
      {
        label: ".NET",
        value: section.dotnet_version
          ? `Uptend-managed .NET ${section.dotnet_version} (ASP.NET Core)`
          : "Windows' own .NET Framework 4.x, or the .NET an ASP.NET Core site was built for",
      },
    ];
  }
  const published = source === "published";
  const rows: { label: string; value: string }[] = [
    { label: "Runs as", value: published ? "Published .NET application" : ".NET application" },
    ...hosted,
    {
      label: ".NET",
      value: section.dotnet_version
        ? `Uptend-managed .NET ${section.dotnet_version}`
        : published
          ? "the version it was built for (none for a self-contained build)"
          : "the version the project targets",
    },
  ];
  if (published) {
    rows.push({ label: "Application", value: `dotnet ${section.entry_assembly}` });
    return rows;
  }
  rows.push({ label: "Project", value: section.project_file || "found in the source" });
  rows.push({
    label: "Build",
    value: `dotnet publish (${section.build_configuration || "Release"})`,
  });
  return rows;
}
