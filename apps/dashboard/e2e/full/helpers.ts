import { expect, type APIRequestContext, type Page, request as pwRequest } from "@playwright/test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const API = process.env.E2E_API_URL ?? "http://localhost:8021";
export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3021";
export const ADMIN = { username: "admin", password: process.env.E2E_ADMIN_PASSWORD ?? "E2e-Password-123" };
/** Several suite runs can share one stack side by side: give each its own namespace and port block. */
export const NS = process.env.E2E_NS ?? "main";
export const PORT_BASE = Number(process.env.E2E_PORT_BASE ?? 9100);
/** A block of `count` instance ports starting `offset` above this run's base. */
export const ports = (offset: number, count = 3) => ({ start: PORT_BASE + offset, end: PORT_BASE + offset + count - 1 });
export const STATE_FILE = path.join(__dirname, `.state-${NS}.json`);
export const CONTROL_DIR = path.join(os.tmpdir(), `healer-e2e-control-${NS}`);

export interface E2EState {
  serverId: string;
  serverName: string;
  host: string;
  projectDir: string;
  agentCredential: string;
}

export function state(): E2EState {
  return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
}

/** A signed-in API client (cookie session + CSRF header), like the dashboard itself. */
export class Api {
  constructor(
    public ctx: APIRequestContext,
    private csrf: () => Promise<string>,
  ) {}

  static async login(username = ADMIN.username, password = ADMIN.password): Promise<Api> {
    const ctx = await pwRequest.newContext({ baseURL: API });
    const res = await ctx.post("/auth/login", { data: { username, password } });
    if (!res.ok()) throw new Error(`login ${username}: ${res.status()} ${await res.text()}`);
    const csrf = async () => {
      const cookies = (await ctx.storageState()).cookies;
      return cookies.find((c) => c.name === "healer_csrf")?.value ?? "";
    };
    return new Api(ctx, csrf);
  }

  private async headers() {
    return { "X-CSRF-Token": await this.csrf() };
  }
  get(url: string) {
    return this.ctx.get(url);
  }
  async post(url: string, data?: unknown) {
    return this.ctx.post(url, { data: data ?? {}, headers: await this.headers() });
  }
  /** Like post(), but retries while the app still holds its per-application operation lock
   *  (the lock is released a few milliseconds after a deployment flips to succeeded). */
  async postWhenIdle(url: string, data?: unknown) {
    let res = await this.post(url, data);
    for (let i = 0; i < 20 && res.status() === 409 && (await res.text()).includes("in progress"); i++) {
      await new Promise((r) => setTimeout(r, 500));
      res = await this.post(url, data);
    }
    return res;
  }
  async put(url: string, data?: unknown) {
    return this.ctx.put(url, { data: data ?? {}, headers: await this.headers() });
  }
  async patch(url: string, data?: unknown) {
    return this.ctx.patch(url, { data: data ?? {}, headers: await this.headers() });
  }
  async del(url: string) {
    return this.ctx.delete(url, { headers: await this.headers() });
  }
  async json<T = any>(res: Awaited<ReturnType<Api["get"]>>, status = 200): Promise<T> {
    if (res.status() !== status) throw new Error(`expected ${status}, got ${res.status()}: ${await res.text()}`);
    return (await res.json()) as T;
  }
}

export async function uiLogin(page: Page, username = ADMIN.username, password = ADMIN.password) {
  await page.goto("/login");
  await page.locator('input[autocomplete="username"]').fill(username);
  await page.locator('input[type="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(`${BASE}/`, { timeout: 20_000 });
}

/** Unique per test run, so domain names never collide when the suite is re-run on the same database. */
export const RUN = Date.now().toString(36);
export const hostFor = (host: string) => `${host.replace(/\.e2e\.test$/, "")}-${RUN}.e2e.test`;

export function appConfig(serverId: string, over: Record<string, any> = {}) {
  const name = over.name ?? "E2E App";
  return {
    version: 1,
    name,
    adapter: "windows-waitress-service",
    server_id: serverId,
    source: { type: "folder", location: over.location ?? "C:\\HealerTest\\erp", ref: null },
    windows: {
      python_executable: "C:\\Python\\python.exe",
      requirements_file: "requirements.txt",
      manage_py: "manage.py",
      wsgi_module: "erp.wsgi",
      settings_module: "erp.settings",
      static_dir: "static",
      media_dir: "media",
      log_dir: "logs",
      exclude: [],
    },
    linux: null,
    health: { path: "/", interval_seconds: 10, timeout_seconds: 5, healthy_threshold: 1, unhealthy_threshold: 2, ...(over.health ?? {}) },
    recovery: over.recovery ?? { max_restart_attempts: 3, restart_cooldown_seconds: 0, replace_failed_instances: true, rollback: "off" },
    ports: over.ports ?? ports(0, 6),
    replicas: over.replicas ?? { min: 1, max: Math.min(4, (over.ports ?? ports(0, 6)).end - (over.ports ?? ports(0, 6)).start + 1) },
    domain: {
      hostname: hostFor(over.hostname ?? `${String(name).toLowerCase().replace(/\W+/g, "-")}.e2e.test`),
      cert_path: null,
      key_path: null,
    },
    secrets: [],
  };
}

export async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, ms = 60_000, every = 1_000): Promise<T> {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, every));
  }
  throw new Error(`timed out waiting${last ? `: ${String(last)}` : ""}`);
}

/** Crash (close) or revive (open) the instance listener the stand-in agent holds on a port. */
export function instanceControl(action: "close" | "open" | "poison" | "heal", port: number) {
  fs.mkdirSync(CONTROL_DIR, { recursive: true });
  fs.writeFileSync(path.join(CONTROL_DIR, `${action}-${port}`), "");
}

export const terminal = (d: { status: string }) => ["succeeded", "failed"].includes(String(d.status).toLowerCase());

/** Create an application and deploy it; resolves when it has one healthy running instance. */
export async function createAndDeploy(api: Api, serverId: string, over: Record<string, any>) {
  const app = await api.json(await api.post("/applications", appConfig(serverId, over)), 201);
  const res = await api.json(await api.post(`/applications/${app.id}/deploy`), 202);
  const dep = await waitFor(async () => {
    const d = await api.json(await api.get(`/deployments/${res.deployment_id}`));
    return terminal(d) ? d : null;
  }, 60_000);
  if (String(dep.status).toLowerCase() !== "succeeded") throw new Error(`deploy failed: ${JSON.stringify(dep.steps)}`);
  const instances = await api.json(await api.get(`/applications/${app.id}/instances`));
  return { app, instance: instances[0] };
}

export async function incidentsFor(api: Api, appId: string) {
  const res = await api.json(await api.get(`/incidents?application_id=${appId}`));
  return (res.items ?? res) as any[];
}

// ---- two-step sign-in helpers (RFC 6238 TOTP, SHA-1, 6 digits, 30 s) ----
function b32decode(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of s.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
export function totp(secret: string, stepOffset = 0): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000) + stepOffset));
  const h = crypto.createHmac("sha1", b32decode(secret)).update(buf).digest();
  const o = (h[h.length - 1] ?? 0) & 0xf;
  return (((h.readUInt32BE(o) & 0x7fffffff) % 1000000)).toString().padStart(6, "0");
}

/** Crashes a fresh app on purpose and returns the critical incident it raises. */
export async function makeIncident(api: Api, serverId: string, name: string, ports: { start: number; end: number }) {
  const { app, instance } = await createAndDeploy(api, serverId, {
    name,
    ports,
    health: { interval_seconds: 2, timeout_seconds: 2 },
    recovery: { max_restart_attempts: 0, restart_cooldown_seconds: 0, replace_failed_instances: false, rollback: "off" },
  });
  instanceControl("poison", instance.port);
  const incident = await waitFor(async () => (await incidentsFor(api, app.id))[0], 90_000);
  return { app, instance, incident };
}

export function psql(sql: string): string {
  const { execFileSync } = require("node:child_process");
  return execFileSync(
    process.env.E2E_PSQL ?? "C:/Program Files/PostgreSQL/17/bin/psql.exe",
    ["-h", "127.0.0.1", "-p", "5440", "-U", "postgres", "-d", "healer_e2e", "-tAc", sql],
    { encoding: "utf8" },
  ).trim();
}
