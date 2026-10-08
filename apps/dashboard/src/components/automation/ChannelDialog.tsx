"use client";

import { useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/api";
import {
  CHANNEL_TYPES,
  channelTypeLabel,
  readError,
  type Channel,
  type ChannelType,
} from "@/lib/automation";
import { Modal } from "./Modal";
import styles from "../automation.module.css";

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : v === undefined || v === null ? fallback : String(v);
}

export function ChannelDialog({
  channel,
  onClose,
  onSaved,
}: {
  channel: Channel | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const editing = channel !== null;
  const cfg = channel?.config ?? {};
  const [name, setName] = useState(channel?.name ?? "");
  const [type, setType] = useState<ChannelType>(channel?.channel_type ?? "email");
  const [enabled, setEnabled] = useState(channel?.enabled ?? true);
  // email
  const [host, setHost] = useState(str(cfg.host));
  const [port, setPort] = useState(str(cfg.port, "587"));
  const [security, setSecurity] = useState(str(cfg.security, "starttls"));
  const [username, setUsername] = useState(str(cfg.username));
  const [password, setPassword] = useState("");
  const [fromAddr, setFromAddr] = useState(str(cfg.from_addr));
  const [toAddrs, setToAddrs] = useState(
    Array.isArray(cfg.to_addrs) ? (cfg.to_addrs as string[]).join(", ") : "",
  );
  // webhook / slack / teams (write-only)
  const [url, setUrl] = useState("");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function buildConfig(): Record<string, unknown> {
    if (type === "email") {
      const c: Record<string, unknown> = {
        host: host.trim(),
        port: Number(port),
        security,
        from_addr: fromAddr.trim(),
        to_addrs: toAddrs
          .split(/[,\n;]/)
          .map((s) => s.trim())
          .filter(Boolean),
      };
      if (username.trim() || editing) c.username = username.trim();
      if (password) c.password = password;
      return c;
    }
    const c: Record<string, unknown> = {};
    if (url.trim()) c.url = url.trim();
    if (type === "webhook" && secret) c.secret = secret;
    return c;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!editing && type !== "email" && !url.trim()) {
      setError("Enter the URL to send notifications to.");
      return;
    }
    setBusy(true);
    try {
      const config = buildConfig();
      const body = editing
        ? { name: name.trim(), config, enabled }
        : { name: name.trim(), channel_type: type, config, enabled };
      const r = await apiFetch(
        editing ? `/notification-channels/${channel.id}` : "/notification-channels",
        { method: editing ? "PATCH" : "POST", body: JSON.stringify(body) },
      );
      if (!r.ok) {
        setError(await readError(r, "Could not save the channel."));
        return;
      }
      setPassword("");
      setSecret("");
      setUrl("");
      onSaved(editing ? `Channel "${name.trim()}" updated.` : `Channel "${name.trim()}" added.`);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={editing ? "Edit channel" : "Add channel"}
      titleId="channel-dialog-title"
      onClose={onClose}
      wide
    >
      <form className={styles.form} onSubmit={submit} autoComplete="off">
        <label className="healer-field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>
        {editing ? (
          <p className={styles.muted}>Type: {channelTypeLabel(type)}</p>
        ) : (
          <label className="healer-field">
            Channel type
            <select value={type} onChange={(e) => setType(e.target.value as ChannelType)}>
              {CHANNEL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {channelTypeLabel(t)}
                </option>
              ))}
            </select>
          </label>
        )}

        {type === "email" ? (
          <>
            <div className={styles.twoCol}>
              <label className="healer-field">
                SMTP host
                <input value={host} onChange={(e) => setHost(e.target.value)} required />
              </label>
              <label className="healer-field">
                Port
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  required
                />
              </label>
            </div>
            <label className="healer-field">
              Connection security
              <select value={security} onChange={(e) => setSecurity(e.target.value)}>
                <option value="starttls">STARTTLS</option>
                <option value="ssl">SSL/TLS</option>
                <option value="none">None</option>
              </select>
            </label>
            <div className={styles.twoCol}>
              <label className="healer-field">
                Username (optional)
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <label className="healer-field">
                Password
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  placeholder={editing && cfg.has_password ? "Leave blank to keep" : ""}
                />
                {editing && cfg.has_password ? (
                  <span className={styles.hint}>A password is saved. Leave blank to keep it.</span>
                ) : null}
              </label>
            </div>
            <label className="healer-field">
              From address
              <input
                type="email"
                value={fromAddr}
                onChange={(e) => setFromAddr(e.target.value)}
                required
              />
            </label>
            <label className="healer-field">
              Send to
              <input
                value={toAddrs}
                onChange={(e) => setToAddrs(e.target.value)}
                required
                placeholder="ops@example.com, oncall@example.com"
              />
              <span className={styles.hint}>One or more addresses, separated by commas.</span>
            </label>
          </>
        ) : (
          <>
            <label className="healer-field">
              {type === "webhook"
                ? "Webhook URL"
                : `${channelTypeLabel(type)} incoming-webhook URL`}
              <input
                type="password"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                autoComplete="off"
                required={!editing}
                placeholder={editing ? "Leave blank to keep" : "https://"}
              />
              <span className={styles.hint}>
                {editing
                  ? `Current: ${str(cfg.url, "hidden")}. Leave blank to keep it.`
                  : "The URL is secret, so it is hidden after you save."}
              </span>
            </label>
            {type === "webhook" && (
              <label className="healer-field">
                Signing secret (optional)
                <input
                  type="password"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  autoComplete="new-password"
                  placeholder={editing && cfg.signed ? "Leave blank to keep" : ""}
                />
                <span className={styles.hint}>
                  When set, each request carries an HMAC signature the receiver can verify.
                  {editing && cfg.signed ? " A secret is saved; leave blank to keep it." : ""}
                </span>
              </label>
            )}
          </>
        )}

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
          <button type="submit" disabled={busy}>
            {busy ? "Saving…" : editing ? "Save changes" : "Add channel"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
