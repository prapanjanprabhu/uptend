import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Api, CONTROL_DIR, NS, PORT_BASE, STATE_FILE, waitFor } from "./helpers";

const PY =
  process.env.E2E_PYTHON ?? path.resolve(__dirname, "../../../../services/control-plane/.venv/Scripts/python.exe");
const AGENT = path.resolve(__dirname, "../support/e2e_agent.py");

export default async function globalSetup() {
  const api = await Api.login();

  // A small Django-looking project the stand-in agent can really read.
  const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), `uptend-e2e-proj-${NS}-`));
  fs.writeFileSync(path.join(projectDir, "manage.py"), "os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'erp.settings')\n");
  fs.mkdirSync(path.join(projectDir, "erp"));
  fs.writeFileSync(path.join(projectDir, "erp", "settings.py"), "# settings\n");
  fs.writeFileSync(path.join(projectDir, "erp", "wsgi.py"), "# wsgi\n");
  fs.writeFileSync(path.join(projectDir, "requirements.txt"), "django\n");
  fs.writeFileSync(
    path.join(projectDir, ".env"),
    "DJANGO_SECRET_KEY=abc123secret\nDEFAULT_DB_NAME=erp\nDEFAULT_DB_USER=root\nDEFAULT_DB_PASSWORD=pw-from-env\nDEFAULT_DB_HOST=127.0.0.1\n",
  );

  const serverName = `E2E Host ${Date.now()}`;
  const server = await api.json(await api.post("/servers", { name: serverName, hostname: `127.${1 + Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}.1`, os: "windows" }), 201);
  const token = await api.json(await api.post(`/servers/${server.id}/enrollment-tokens`), 201);

  const child = spawn(PY, [AGENT, "--api", "http://localhost:8021", `--token=${token.token}`, "--os", "windows", "--interval", "3"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, FAIL_PORTS: String(PORT_BASE + 99), E2E_CONTROL_DIR: CONTROL_DIR },
  });
  const credential: string = await new Promise((resolve, reject) => {
    let buf = "";
    child.stdout!.on("data", (d) => {
      buf += d;
      const m = buf.match(/\{"credential": "([^"]+)"\}/);
      if (m?.[1]) resolve(m[1]);
    });
    child.stderr!.on("data", (d) => process.stderr.write(`[agent] ${d}`));
    child.on("exit", (c) => reject(new Error(`agent exited early (${c})`)));
    setTimeout(() => reject(new Error("agent did not enrol")), 20_000);
  });
  fs.writeFileSync(path.join(__dirname, `.agent-${NS}.pid`), String(child.pid));
  child.unref();

  await waitFor(async () => {
    const s = await api.json(await api.get(`/servers/${server.id}`));
    return s.online === true ? s : null;
  }, 30_000);

  fs.writeFileSync(STATE_FILE, JSON.stringify({ serverId: server.id, serverName, host: server.hostname, projectDir, agentCredential: credential }));
}
