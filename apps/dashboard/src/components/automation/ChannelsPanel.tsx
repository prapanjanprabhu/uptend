"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  channelTypeLabel,
  readError,
  type AppRef,
  type Channel,
  type EventInfo,
  type Rule,
} from "@/lib/automation";
import { LocalDateTime } from "@/components/LocalDateTime";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { ChannelDialog } from "./ChannelDialog";
import { RuleDialog } from "./RuleDialog";
import { Modal } from "./Modal";
import { StatusBadge } from "./JobsPanel";
import styles from "../automation.module.css";

type Dialog =
  | { kind: "channel"; channel: Channel | null }
  | { kind: "rule" }
  | { kind: "delete-channel"; channel: Channel }
  | { kind: "delete-rule"; rule: Rule }
  | null;

type TestResult = { ok: boolean; text: string };

export function ChannelsPanel() {
  const canManage = useHasPermission("manage_notifications");
  const [channels, setChannels] = useState<Channel[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [events, setEvents] = useState<EventInfo[]>([]);
  const [apps, setApps] = useState<AppRef[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult>>({});

  const load = useCallback(async () => {
    try {
      const [c, r] = await Promise.all([
        apiFetch("/notification-channels"),
        apiFetch("/notification-channels/rules/all"),
      ]);
      if (!c.ok) {
        setError(await readError(c, "Could not load notification channels."));
        return;
      }
      setChannels(await c.json());
      if (r.ok) setRules(await r.json());
      setError(null);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
    (async () => {
      try {
        const [e, a] = await Promise.all([
          apiFetch("/notification-channels/events"),
          apiFetch("/applications"),
        ]);
        if (e.ok) setEvents((await e.json()).events ?? []);
        if (a.ok) setApps(await a.json());
      } catch {
        // Quick-picks and the application filter are optional.
      }
    })();
  }, [load]);

  async function test(channel: Channel) {
    setBusy(`test-${channel.id}`);
    setTests((t) => {
      const next = { ...t };
      delete next[channel.id];
      return next;
    });
    try {
      const r = await apiFetch(`/notification-channels/${channel.id}/test`, { method: "POST" });
      const result: TestResult = r.ok
        ? await r
            .json()
            .then((b: { ok: boolean; error: string | null }) =>
              b.ok
                ? { ok: true, text: "Test message delivered." }
                : { ok: false, text: `Test failed: ${b.error ?? "unknown error"}` },
            )
        : { ok: false, text: `Test failed: ${await readError(r, "request refused")}` };
      setTests((t) => ({ ...t, [channel.id]: result }));
      load();
    } catch {
      setTests((t) => ({
        ...t,
        [channel.id]: { ok: false, text: "Test failed: server unreachable." },
      }));
    } finally {
      setBusy(null);
    }
  }

  async function remove(url: string, done: string) {
    setBusy("delete");
    setDialogError(null);
    try {
      const r = await apiFetch(url, { method: "DELETE" });
      if (!r.ok) {
        setDialogError(await readError(r, "Could not delete."));
        return;
      }
      setDialog(null);
      setFlash(done);
      await load();
    } catch {
      setDialogError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  async function toggleRule(rule: Rule, enabled: boolean) {
    setBusy(`rule-${rule.id}`);
    try {
      const r = await apiFetch(`/notification-channels/rules/${rule.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      if (!r.ok) setError(await readError(r, "Could not update the rule."));
      await load();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(null);
    }
  }

  const saved = (message: string) => {
    setDialog(null);
    setFlash(message);
    load();
  };

  return (
    <section aria-label="Channels and rules">
      <div className={styles.toolbar}>
        <h2>Channels</h2>
        {canManage && (
          <button type="button" onClick={() => setDialog({ kind: "channel", channel: null })}>
            Add channel
          </button>
        )}
      </div>
      <div aria-live="polite">{flash && <div className={styles.notice}>{flash}</div>}</div>
      {error && (
        <div className="healer-error" role="alert">
          {error}
        </div>
      )}

      {!loaded ? (
        <p className={styles.muted}>Loading…</p>
      ) : channels.length === 0 ? (
        <p className={styles.muted}>
          No notification channels yet.
          {canManage ? " Add one to get email, Slack, Teams or webhook alerts." : ""}
        </p>
      ) : (
        <ul className={styles.cards}>
          {channels.map((c) => {
            const result = tests[c.id];
            return (
              <li key={c.id} className={styles.card}>
                <div className={styles.cardHead}>
                  <strong>{c.name}</strong>
                  <span className={styles.badge}>{channelTypeLabel(c.channel_type)}</span>
                  {!c.enabled && <span className={styles.badge}>Disabled</span>}
                </div>
                <p className={styles.meta}>
                  {c.last_sent_at ? (
                    <>
                      Last sent <LocalDateTime value={c.last_sent_at} />
                      {c.last_status ? ` (${c.last_status})` : ""}
                    </>
                  ) : (
                    "Nothing sent yet"
                  )}
                </p>
                {c.last_error && (
                  <p className={`${styles.meta} ${styles.previewError}`}>
                    Last error: {c.last_error}
                  </p>
                )}
                <div aria-live="polite">
                  {result && (
                    <p
                      className={`${styles.meta} ${result.ok ? "" : styles.previewError}`}
                      role="status"
                    >
                      {result.text}
                    </p>
                  )}
                </div>
                {canManage && (
                  <div className={styles.rowActions}>
                    <button
                      type="button"
                      className={styles.small}
                      disabled={busy === `test-${c.id}`}
                      onClick={() => test(c)}
                      aria-label={`Test ${c.name}`}
                    >
                      {busy === `test-${c.id}` ? "Testing…" : "Test"}
                    </button>
                    <button
                      type="button"
                      className={`healer-btn-secondary ${styles.small}`}
                      onClick={() => setDialog({ kind: "channel", channel: c })}
                      aria-label={`Edit ${c.name}`}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className={`healer-btn-danger ${styles.small}`}
                      onClick={() => {
                        setDialogError(null);
                        setDialog({ kind: "delete-channel", channel: c });
                      }}
                      aria-label={`Delete ${c.name}`}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <div className={styles.toolbar}>
        <h2>Rules</h2>
        {canManage && (
          <button
            type="button"
            disabled={channels.length === 0}
            onClick={() => setDialog({ kind: "rule" })}
          >
            Add rule
          </button>
        )}
      </div>
      {loaded && rules.length === 0 ? (
        <p className={styles.muted}>
          No rules yet. A rule decides which events go to which channel.
        </p>
      ) : (
        rules.length > 0 && (
          <div className={styles.tableWrap}>
            <table className="healer-table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th>Event</th>
                  <th>Minimum severity</th>
                  <th>Application</th>
                  <th>Enabled</th>
                  {canManage && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id}>
                    <td className={styles.cell}>{rule.channel_name}</td>
                    <td className={styles.cell}>
                      <span className={styles.mono}>{rule.event_pattern}</span>
                    </td>
                    <td>{rule.min_severity}</td>
                    <td className={styles.cell}>
                      {rule.application_id
                        ? (apps.find((a) => a.id === rule.application_id)?.name ??
                          "One application")
                        : "All"}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={`Enable rule ${rule.event_pattern} to ${rule.channel_name}`}
                        checked={rule.enabled}
                        disabled={!canManage || busy === `rule-${rule.id}`}
                        onChange={(e) => toggleRule(rule, e.target.checked)}
                      />
                    </td>
                    {canManage && (
                      <td>
                        <button
                          type="button"
                          className={`healer-btn-danger ${styles.small}`}
                          aria-label={`Delete rule ${rule.event_pattern} to ${rule.channel_name}`}
                          onClick={() => {
                            setDialogError(null);
                            setDialog({ kind: "delete-rule", rule });
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {dialog?.kind === "channel" && (
        <ChannelDialog channel={dialog.channel} onClose={() => setDialog(null)} onSaved={saved} />
      )}
      {dialog?.kind === "rule" && (
        <RuleDialog
          channels={channels}
          events={events}
          apps={apps}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      )}
      {(dialog?.kind === "delete-channel" || dialog?.kind === "delete-rule") && (
        <Modal
          title={dialog.kind === "delete-channel" ? "Delete this channel?" : "Delete this rule?"}
          titleId="notif-delete-title"
          onClose={() => setDialog(null)}
        >
          <p className="healer-card-description">
            {dialog.kind === "delete-channel"
              ? `"${dialog.channel.name}" and the rules that use it will be removed.`
              : `Events matching ${dialog.rule.event_pattern} will no longer go to ${dialog.rule.channel_name}.`}
          </p>
          {dialogError && (
            <div className="healer-error" role="alert">
              {dialogError}
            </div>
          )}
          <div className="healer-modal-actions">
            <button type="button" className="healer-btn-secondary" onClick={() => setDialog(null)}>
              Keep it
            </button>
            <button
              type="button"
              className="healer-btn-danger"
              disabled={busy === "delete"}
              onClick={() =>
                dialog.kind === "delete-channel"
                  ? remove(
                      `/notification-channels/${dialog.channel.id}`,
                      `Channel "${dialog.channel.name}" deleted.`,
                    )
                  : remove(`/notification-channels/rules/${dialog.rule.id}`, "Rule deleted.")
              }
            >
              Delete
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
