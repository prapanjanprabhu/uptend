import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// On Windows a working folder with a lowercase drive letter ("c:\...", as VS Code
// opens its terminal) makes Vite load some modules twice, once under each
// spelling: every test file then fails with "No test suite found", and vi.mock
// misses modules such as next/navigation. Spelling the drive letter in capitals,
// for the root and for the working folder the test workers inherit, keeps one copy.
function upperDrive(path: string): string {
  return path.replace(/^[a-z]:/, (drive) => drive.toUpperCase());
}

if (process.platform === "win32") process.chdir(upperDrive(process.cwd()));

export default defineConfig({
  root: upperDrive(fileURLToPath(new URL(".", import.meta.url))),
  plugins: [react()],
  resolve: {
    alias: {
      "@": upperDrive(fileURLToPath(new URL("./src", import.meta.url))),
    },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
