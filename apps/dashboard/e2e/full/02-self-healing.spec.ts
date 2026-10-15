import { expect, test } from "@playwright/test";
import { Api, createAndDeploy, instanceControl, state, waitFor } from "./helpers";

// The automatic-recovery loop end to end: a real health monitor probes a real
// listening port, an instance really dies, and the platform restarts or replaces
// it and notifies people when it gives up. Each step is read back from the audit log.
test.describe.configure({ mode: "serial" });

let api: Api;
const lower = (v: unknown) => String(v).toLowerCase();

test.beforeAll(async () => {
  api = await Api.login();
});

/** Waits until the audit log holds `action` for `targetId` and returns that entry. */
async function auditEntry(action: string, targetId: string, timeoutMs: number) {
  return waitFor(async () => {
    const entries = await api.json(await api.get(`/audit-log?action=${action}&limit=200`));
    return entries.find((e: any) => e.target_id === targetId) ?? null;
  }, timeoutMs);
}

test("a crashed instance is taken out of routing, restarted and recovers", async () => {
  test.setTimeout(150_000);
  const { app, instance } = await createAndDeploy(api, state().serverId, {
    name: "Heal Restart",
    hostname: "heal-restart.e2e.test",
    ports: { start: 9110, end: 9112 },
    health: { interval_seconds: 2, timeout_seconds: 2 },
  });
  instanceControl("close", instance.port); // the process "dies"

  await auditEntry("instance.removed_unhealthy", instance.id, 90_000);
  await auditEntry("instance.restart_attempted", instance.id, 90_000);
  await auditEntry("instance.recovered", instance.id, 90_000);
  const after = await api.json(await api.get(`/applications/${app.id}/instances`));
  expect(lower(after[0].status)).toBe("running");
});

test("when restarting keeps failing the instance is replaced on a new port", async () => {
  test.setTimeout(150_000);
  const { app, instance } = await createAndDeploy(api, state().serverId, {
    name: "Heal Replace",
    hostname: "heal-replace.e2e.test",
    ports: { start: 9120, end: 9123 },
    health: { interval_seconds: 2, timeout_seconds: 2 },
    recovery: { max_restart_attempts: 2, restart_cooldown_seconds: 0, replace_failed_instances: true },
  });
  instanceControl("poison", instance.port);

  const replaced = await auditEntry("instance.replaced", instance.id, 120_000);
  await auditEntry("instance.recovered", replaced.detail.replacement_instance_id, 120_000);
  const instances = await api.json(await api.get(`/applications/${app.id}/instances`));
  const running = instances.filter((i: any) => lower(i.status) === "running");
  expect(running.length).toBe(1);
  expect(running[0].port).not.toBe(instance.port);
});

test("when recovery gives up, administrators are notified", async () => {
  test.setTimeout(150_000);
  const { instance } = await createAndDeploy(api, state().serverId, {
    name: "Heal GiveUp",
    hostname: "heal-giveup.e2e.test",
    ports: { start: 9130, end: 9132 },
    health: { interval_seconds: 2, timeout_seconds: 2 },
    recovery: { max_restart_attempts: 1, restart_cooldown_seconds: 0, replace_failed_instances: false },
  });
  instanceControl("poison", instance.port);

  await auditEntry("instance.recovery_failed", instance.id, 120_000);
  const notes = await api.json(await api.get("/notifications"));
  expect(JSON.stringify(notes)).toContain("Heal GiveUp");
  instanceControl("heal", instance.port);
});
