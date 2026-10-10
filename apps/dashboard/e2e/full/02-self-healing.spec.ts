import { expect, test } from "@playwright/test";
import { Api, createAndDeploy, incidentsFor, instanceControl, state, terminal, waitFor } from "./helpers";

// The automatic-recovery loop end to end: a real health monitor probes a real
// listening port, an instance really dies, and the platform restarts / replaces
// it, opens and resolves incidents, notifies people and proposes a rollback.
test.describe.configure({ mode: "serial" });

let api: Api;
const lower = (v: unknown) => String(v).toLowerCase();

test.beforeAll(async () => {
  api = await Api.login();
});

test("a crashed instance is taken out of routing, restarted and the incident auto-resolves", async () => {
  test.setTimeout(150_000);
  const { app, instance } = await createAndDeploy(api, state().serverId, {
    name: "Heal Restart",
    hostname: "heal-restart.e2e.test",
    ports: { start: 9110, end: 9112 },
    health: { interval_seconds: 2, timeout_seconds: 2 },
  });
  instanceControl("close", instance.port); // the process "dies"

  const incident = await waitFor(async () => (await incidentsFor(api, app.id))[0], 90_000);
  expect(incident.title).toContain("Heal Restart");
  const resolved = await waitFor(async () => {
    const d = await api.json(await api.get(`/incidents/${incident.id}`));
    return lower(d.status) === "resolved" ? d : null;
  }, 90_000);
  expect(lower(resolved.resolution ?? resolved.resolved_how ?? JSON.stringify(resolved))).toContain("auto_recovered");
  const kinds = resolved.events.map((e: any) => e.kind ?? e.event_type);
  expect(kinds).toEqual(expect.arrayContaining(["removed_from_routing", "restart_attempted"]));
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
    recovery: { max_restart_attempts: 2, restart_cooldown_seconds: 0, replace_failed_instances: true, rollback: "off" },
  });
  instanceControl("poison", instance.port);

  const incident = await waitFor(async () => (await incidentsFor(api, app.id))[0], 90_000);
  const resolved = await waitFor(async () => {
    const d = await api.json(await api.get(`/incidents/${incident.id}`));
    return lower(d.status) === "resolved" ? d : null;
  }, 120_000);
  expect(JSON.stringify(resolved)).toContain("replaced");
  const instances = await api.json(await api.get(`/applications/${app.id}/instances`));
  const running = instances.filter((i: any) => lower(i.status) === "running");
  expect(running.length).toBe(1);
  expect(running[0].port).not.toBe(instance.port);
});

test("when recovery gives up the incident goes critical, people are notified and it can be acknowledged and resolved", async () => {
  test.setTimeout(150_000);
  const { app, instance } = await createAndDeploy(api, state().serverId, {
    name: "Heal GiveUp",
    hostname: "heal-giveup.e2e.test",
    ports: { start: 9130, end: 9132 },
    health: { interval_seconds: 2, timeout_seconds: 2 },
    recovery: { max_restart_attempts: 1, restart_cooldown_seconds: 0, replace_failed_instances: false, rollback: "off" },
  });
  instanceControl("poison", instance.port);

  const critical = await waitFor(async () => {
    const list = await incidentsFor(api, app.id);
    return list.find((i) => lower(i.severity) === "critical") ?? null;
  }, 120_000);
  expect(lower(critical.status)).not.toBe("resolved");

  const notes = await api.json(await api.get("/notifications"));
  expect(JSON.stringify(notes)).toContain("Heal GiveUp");

  const ack = await api.post(`/incidents/${critical.id}/acknowledge`);
  expect(ack.status(), await ack.text()).toBeLessThan(300);
  expect((await api.post(`/incidents/${critical.id}/comments`, { text: "Looking at it now" })).status()).toBeLessThan(300);
  expect((await api.post(`/incidents/${critical.id}/resolve`, { note: "" })).status()).toBe(422);
  const done = await api.post(`/incidents/${critical.id}/resolve`, { note: "Process was killed; redeploying" });
  expect(done.status(), await done.text()).toBeLessThan(300);
  const detail = await api.json(await api.get(`/incidents/${critical.id}`));
  expect(lower(detail.status)).toBe("resolved");
  expect(JSON.stringify(detail.events)).toContain("Looking at it now");

  const list = await api.json(await api.get(`/incidents?status=resolved&application_id=${app.id}`));
  expect((list.items ?? list).length).toBeGreaterThan(0);
  instanceControl("heal", instance.port);
});

test("with rollback set to 'propose' a failed app files a rollback for a person to approve, and approving it restores the old release", async () => {
  test.setTimeout(240_000);
  const { app, instance } = await createAndDeploy(api, state().serverId, {
    name: "Heal Rollback",
    hostname: "heal-rollback.e2e.test",
    ports: { start: 9140, end: 9143 },
    health: { interval_seconds: 2, timeout_seconds: 2 },
    recovery: { max_restart_attempts: 1, restart_cooldown_seconds: 0, replace_failed_instances: false, rollback: "propose" },
  });
  const releases1 = await api.json(await api.get(`/applications/${app.id}/releases`));
  await new Promise((r) => setTimeout(r, 1200));
  const bg = await api.json(await api.postWhenIdle(`/applications/${app.id}/releases`), 202);
  await waitFor(async () => {
    const d = await api.json(await api.get(`/deployments/${bg.deployment_id}`));
    return terminal(d) ? d : null;
  }, 90_000);
  const releases2 = await api.json(await api.get(`/applications/${app.id}/releases`));
  expect(releases2.length).toBe(2);
  const current = await api.json(await api.get(`/applications/${app.id}`));
  expect(current.active_release_id).not.toBe(releases1[0].id);

  const live = (await api.json(await api.get(`/applications/${app.id}/instances`))).find((i: any) => lower(i.status) === "running");
  instanceControl("poison", live.port);

  const proposal = await waitFor(async () => {
    const res = await api.json(await api.get("/approvals?status=pending"));
    return (res.items ?? res).find((a: any) => a.action === "rollback" && a.application_id === app.id) ?? null;
  }, 120_000);
  expect(proposal.origin ?? JSON.stringify(proposal)).toContain("self_healing");

  const approved = await api.post(`/approvals/${proposal.id}/approve`, { note: "ok to roll back" });
  expect(approved.status(), await approved.text()).toBeLessThan(300);
  const final = await api.json(await api.get(`/approvals/${proposal.id}`));
  expect(lower(final.status), JSON.stringify(final)).toBe("approved"); // "approved" = approved and started
  await waitFor(async () => {
    const d = await api.json(await api.get(`/deployments/${final.result.deployment_id}`));
    return terminal(d) ? d : null;
  }, 90_000);
  const restored = await api.json(await api.get(`/applications/${app.id}`));
  expect(restored.active_release_id).toBe(releases1[0].id);
  instanceControl("heal", instance.port);
  instanceControl("heal", live.port);
});
