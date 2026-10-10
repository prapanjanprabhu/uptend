import fs from "node:fs";
import path from "node:path";
import { NS, STATE_FILE } from "./helpers";

export default async function globalTeardown() {
  const pidFile = path.join(__dirname, `.agent-${NS}.pid`);
  try {
    process.kill(Number(fs.readFileSync(pidFile, "utf8")));
  } catch {
    /* already gone */
  }
  for (const f of [pidFile, STATE_FILE]) fs.rmSync(f, { force: true });
}
