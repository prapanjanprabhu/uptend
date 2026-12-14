// Python versions the Agent can install itself ("Uptend-managed Python").
// Must match MANAGED_PYTHON_VERSIONS in the Control Plane's
// app/schemas/uptend_yaml.py and the Agent's managed_python.go; the Agent's
// tests check all three agree.
export const MANAGED_PYTHON_VERSIONS = ["3.9", "3.10", "3.11", "3.12", "3.13", "3.14", "3.15"];

/** No longer receive security fixes from CPython; offered for old projects. */
export const END_OF_LIFE_PYTHON_VERSIONS = ["3.9", "3.10"];

/** The version most third-party packages publish ready-made wheels for. */
export const DEFAULT_MANAGED_PYTHON = "3.12";

export function managedPythonLabel(version: string): string {
  if (END_OF_LIFE_PYTHON_VERSIONS.includes(version)) return `Python ${version} (end of life)`;
  if (version === DEFAULT_MANAGED_PYTHON) return `Python ${version} (recommended)`;
  if (version === MANAGED_PYTHON_VERSIONS[MANAGED_PYTHON_VERSIONS.length - 1]) {
    return `Python ${version} (newest, fewer packages ready)`;
  }
  return `Python ${version}`;
}

/** How an application's Python is described on its detail page. */
export function describePython(runtime: {
  python_version?: string | null;
  python_executable?: string | null;
}): string {
  if (runtime.python_version) return `Uptend-managed Python ${runtime.python_version}`;
  return runtime.python_executable ?? "";
}
