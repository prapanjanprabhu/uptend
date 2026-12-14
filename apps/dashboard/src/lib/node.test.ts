import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANAGED_NODE,
  END_OF_LIFE_NODE_VERSIONS,
  MANAGED_NODE_VERSIONS,
  describeNodeRuntime,
  managedNodeLabel,
} from "./node";

describe("managed Node.js versions", () => {
  it("offers the default and marks end-of-life versions", () => {
    expect(MANAGED_NODE_VERSIONS).toContain(DEFAULT_MANAGED_NODE);
    for (const version of END_OF_LIFE_NODE_VERSIONS) {
      expect(MANAGED_NODE_VERSIONS).toContain(version);
      expect(managedNodeLabel(version)).toBe(`Node.js ${version} (end of life)`);
    }
    expect(managedNodeLabel("24")).toBe("Node.js 24 (recommended)");
    expect(managedNodeLabel("22")).toBe("Node.js 22");
  });
});

describe("describeNodeRuntime", () => {
  const rows = (section: Parameters<typeof describeNodeRuntime>[0]) =>
    Object.fromEntries(describeNodeRuntime(section).map((row) => [row.label, row.value]));

  it("describes a Node.js server started by a script or a file", () => {
    expect(rows({ runtime: "node", node_version: "22", start_script: "start" })).toEqual({
      "Runs as": "Node.js server",
      "Node.js": "Uptend-managed Node.js 22",
      Build: 'the "build" script, if package.json has one',
      Start: 'the "start" script',
    });
    expect(
      rows({
        runtime: "node",
        node_version: "24",
        build_script: "",
        start_file: "dist/main.js",
        start_args: ["--trace-warnings"],
      }),
    ).toMatchObject({ Build: "no build step", Start: "node dist/main.js --trace-warnings" });
  });

  it("describes a built static site and plain files", () => {
    expect(
      rows({ runtime: "static", node_version: "24", output_dir: "dist", spa_fallback: true }),
    ).toEqual({
      "Runs as": "Static site (single-page app)",
      "Site folder": "dist",
      "Node.js": "Uptend-managed Node.js 24",
      Build: 'the "build" script, if package.json has one',
    });
    expect(rows({ runtime: "static", output_dir: "." })).toEqual({
      "Runs as": "Static site",
      "Site folder": ".",
      "Node.js": "none (plain files)",
    });
  });
});
