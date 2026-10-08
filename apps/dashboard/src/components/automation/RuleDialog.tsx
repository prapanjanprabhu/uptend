"use client";

import { useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/api";
import {
  SEVERITIES,
  readError,
  type AppRef,
  type Channel,
  type EventInfo,
  type Severity,
} from "@/lib/automation";
import { Modal } from "./Modal";
import styles from "../automation.module.css";

export function RuleDialog({
  channels,
  events,
  apps,
  onClose,
  onSaved,
}: {
  channels: Channel[];
  events: EventInfo[];
  apps: AppRef[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [channelId, setChannelId] = useState(channels[0]?.id ?? "");
  const [pattern, setPattern] = useState("*");
  const [severity, setSeverity] = useState<Severity>("info");
  const [appId, setAppId] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const r = await apiFetch("/notification-channels/rules", {
        method: "POST",
        body: JSON.stringify({
          channel_id: channelId,
          event_pattern: pattern.trim(),
          min_severity: severity,
          ...(appId ? { application_id: appId } : {}),
          enabled,
        }),
      });
      if (!r.ok) {
        setError(await readError(r, "Could not save the rule."));
        return;
      }
      onSaved("Rule added.");
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Add notification rule" titleId="rule-dialog-title" onClose={onClose} wide>
      <form className={styles.form} onSubmit={submit}>
        <label className="healer-field">
          Send to channel
          <select value={channelId} onChange={(e) => setChannelId(e.target.value)} required>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="healer-field">
          Event pattern
          <input
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            required
            spellCheck={false}
            autoComplete="off"
          />
          <span className={styles.hint}>
            Use * as a wildcard, for example incident.* or approval.requested.
          </span>
        </label>
        {events.length > 0 && (
          <div>
            <div className="healer-field-title" id="rule-quickpick">
              Quick pick
            </div>
            <div className={styles.presets} role="group" aria-labelledby="rule-quickpick">
              <button
                type="button"
                className={`healer-btn-secondary ${styles.small}`}
                onClick={() => setPattern("*")}
              >
                * (everything)
              </button>
              {events.map((ev) => (
                <button
                  key={ev.event}
                  type="button"
                  className={`healer-btn-secondary ${styles.small}`}
                  title={ev.meaning}
                  onClick={() => setPattern(ev.event)}
                >
                  {ev.event}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className={styles.twoCol}>
          <label className="healer-field">
            Minimum severity
            <select value={severity} onChange={(e) => setSeverity(e.target.value as Severity)}>
              {SEVERITIES.map((s) => (
                <option key={s} value={s}>
                  {s[0]!.toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </label>
          <label className="healer-field">
            Application (optional)
            <select value={appId} onChange={(e) => setAppId(e.target.value)}>
              <option value="">All applications</option>
              {apps.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className={styles.check}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>Enabled</span>
        </label>
        {error && (
          <div className="healer-error" role="alert">
            {error}
          </div>
        )}
        <div className="healer-modal-actions">
          <button type="button" className="healer-btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={busy || !channelId}>
            {busy ? "Saving…" : "Add rule"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
