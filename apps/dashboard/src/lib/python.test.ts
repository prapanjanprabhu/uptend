import { describe, expect, it } from "vitest";
import {
  DEFAULT_MANAGED_PYTHON,
  END_OF_LIFE_PYTHON_VERSIONS,
  MANAGED_PYTHON_VERSIONS,
  describePython,
  managedPythonLabel,
} from "./python";

describe("managed Python versions", () => {
  it("offers the default and marks end-of-life versions", () => {
    expect(MANAGED_PYTHON_VERSIONS).toContain(DEFAULT_MANAGED_PYTHON);
    for (const version of END_OF_LIFE_PYTHON_VERSIONS) {
      expect(MANAGED_PYTHON_VERSIONS).toContain(version);
      expect(managedPythonLabel(version)).toBe(`Python ${version} (end of life)`);
    }
    expect(managedPythonLabel("3.12")).toBe("Python 3.12 (recommended)");
    expect(managedPythonLabel("3.13")).toBe("Python 3.13");
    expect(managedPythonLabel("3.15")).toBe("Python 3.15 (newest, fewer packages ready)");
  });

  it("describes either kind of Python for the detail page", () => {
    expect(describePython({ python_version: "3.11", python_executable: null })).toBe(
      "Uptend-managed Python 3.11",
    );
    expect(describePython({ python_executable: "/usr/bin/python3" })).toBe("/usr/bin/python3");
    expect(describePython({})).toBe("");
  });
});
