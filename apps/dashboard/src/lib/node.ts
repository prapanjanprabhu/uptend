// Node.js versions the Agent can install itself ("Uptend-managed Node.js").
// Must match MANAGED_NODE_VERSIONS in the Control Plane's
// app/schemas/uptend_yaml.py and the Agent's managed_node.go; the Agent's
// tests check all three agree.
export const MANAGED_NODE_VERSIONS = ["20", "22", "24", "26"];

/** Past their end of life (no security fixes); offered for old projects. */
export const END_OF_LIFE_NODE_VERSIONS = ["20"];

/** The long-term-support line with the widest package support. */
export const DEFAULT_MANAGED_NODE = "24";

export function managedNodeLabel(version: string): string {
  if (END_OF_LIFE_NODE_VERSIONS.includes(version)) return `Node.js ${version} (end of life)`;
  if (version === DEFAULT_MANAGED_NODE) return `Node.js ${version} (recommended)`;
  return `Node.js ${version}`;
}

export type NativeRuntimeName = "python" | "node" | "static" | "dotnet";

/** How a Node.js application or static site is described on its detail page. */
export function describeNodeRuntime(section: {
  runtime?: NativeRuntimeName | null;
  node_version?: string | null;
  build_script?: string | null;
  start_script?: string | null;
  start_file?: string | null;
  start_args?: string[] | null;
  output_dir?: string | null;
  spa_fallback?: boolean | null;
}): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  if (section.runtime === "static") {
    rows.push({
      label: "Runs as",
      value: section.spa_fallback ? "Static site (single-page app)" : "Static site",
    });
    rows.push({ label: "Site folder", value: section.output_dir ?? "" });
  } else {
    rows.push({ label: "Runs as", value: "Node.js server" });
  }
  rows.push({
    label: "Node.js",
    value: section.node_version
      ? `Uptend-managed Node.js ${section.node_version}`
      : "none (plain files)",
  });
  if (section.runtime === "static" && !section.node_version) return rows;
  rows.push({
    label: "Build",
    value:
      section.build_script === ""
        ? "no build step"
        : section.build_script
          ? `the "${section.build_script}" script`
          : `the "build" script, if package.json has one`,
  });
  if (section.runtime === "node") {
    rows.push({
      label: "Start",
      value: section.start_file
        ? ["node", section.start_file, ...(section.start_args ?? [])].join(" ")
        : `the "${section.start_script ?? "start"}" script`,
    });
  }
  return rows;
}
