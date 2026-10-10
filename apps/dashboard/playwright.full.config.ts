import { defineConfig, devices } from "@playwright/test";

// Full-stack suite: every screen and service against a real Control Plane +
// dashboard + Postgres, with a stand-in Agent (e2e/support/e2e_agent.py) that
// really listens on instance ports. See e2e/full/README.md for how to start it.
export default defineConfig({
  testDir: "./e2e/full",
  // Concurrent runs (different E2E_NS) must not wipe each other's artifacts.
  outputDir: `./test-results/full-${process.env.E2E_NS ?? "main"}`,
  globalSetup: "./e2e/full/global-setup.ts",
  globalTeardown: "./e2e/full/global-teardown.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["json", { outputFile: `test-results/full-report-${process.env.E2E_NS ?? "main"}.json` }],
  ],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3021",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1360, height: 900 },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1360, height: 900 } } }],
});
