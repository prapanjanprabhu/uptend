"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useCurrentUser, useHasPermission } from "@/components/CurrentUserProvider";
import { LocalDateTime } from "@/components/LocalDateTime";
import {
  APPROVAL_ACTIONS,
  actionLabel,
  errorText,
  expiresIn,
  originLabel,
  statusLabel,
  type Approval,
  type ApprovalAction,
  type ApprovalList,
  type ApprovalPolicy,
} from "@/lib/approvals";
import styles from "./approvals.module.css";

const POLL_MS = 10000;
type Tab = "pending" | "history" | "policies";
const TABS: { id: Tab; label: string }[] = [
  { id: "pending", label: "Pending" },
  { id: "history", label: "History" },
  { id: "policies", label: "Policies" },
];

type Dialog =
  | { kind: "approve" | "reject"; approval: Approval }
  | { kind: "delete-policy"; policy: ApprovalPolicy }
  | null;

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function Details({ data, label }: { data: Record<string, unknown> | null; label: string }) {
  const entries = Object.entries(data ?? {});
  if (entries.length === 0) return null;
  return (
    <dl className={styles.payload} aria-label={label}>
      {entries.map(([key, value]) => (
        <div key={key} style={{ display: "contents" }}>
          <dt>{key}</dt>
          <dd>{formatValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

function OriginNote({ approval }: { approval: Approval }) {
  if (approval.origin === "user" && !approval.reason) return null;
  return (
    <div className={styles.origin}>
      {approval.origin !== "user" && <strong>{originLabel(approval.origin)}.</strong>}
      {approval.reason && <> {approval.reason}</>}
    </div>
  );
}

function DecisionDialog({
  dialog,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  dialog: Exclude<Dialog, null>;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  if (dialog.kind === "delete-policy") {
    const p = dialog.policy;
    return (
      <div className="healer-modal-overlay" role="presentation" onClick={onCancel}>
        <div
          className="healer-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="approval-dialog-title"
          onClick={(e) => e.stopPropagation()}
        >
          <h3 id="approval-dialog-title">Delete this policy?</h3>
          <p className="healer-card-description">
            The {actionLabel(p.action)} approval policy for{" "}
            {p.application_id ? "this application" : "all applications"} will be removed.
          </p>
          {error && (
            <div className="healer-error" role="alert">
              {error}
            </div>
          )}
          <div className="healer-modal-actions">
            <button type="button" className="healer-btn-secondary" onClick={onCancel}>
              Keep policy
            </button>
            <button
              type="button"
              className="healer-btn-danger"
              disabled={busy}
              onClick={() => onConfirm("")}
            >
              {busy ? "Deleting…" : "Delete policy"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const approve = dialog.kind === "approve";
  return (
    <div className="healer-modal-overlay" role="presentation" onClick={onCancel}>
      <form
        className="healer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="approval-dialog-title"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm(note);
        }}
      >
        <h3 id="approval-dialog-title">
          {approve ? "Approve this request?" : "Reject this request?"}
        </h3>
        <p className="healer-card-description">
          {dialog.approval.summary}
          {approve && " Approving runs it now."}
        </p>
        <label className="healer-field">
          Note (optional)
          <textarea
            ref={ref}
            rows={3}
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
        {error && (
          <div className="healer-error" role="alert">
            {error}
          </div>
        )}
        <div className="healer-modal-actions">
          <button type="button" className="healer-btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className={approve ? undefined : "healer-btn-danger"}
            disabled={busy}
          >
            {busy ? "Working…" : approve ? "Approve" : "Reject"}
          </button>
        </div>
      </form>
    </div>
  );
}

export function ApprovalsView() {
  const user = useCurrentUser();
  const canApprove = useHasPermission("approve");
  const canManage = useHasPermission("manage_approvals");

  const [tab, setTab] = useState<Tab>("pending");
  const [pending, setPending] = useState<Approval[]>([]);
  const [history, setHistory] = useState<Approval[]>([]);
  const [policies, setPolicies] = useState<ApprovalPolicy[]>([]);
  const [apps, setApps] = useState<{ id: string; name: string }[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [focused, setFocused] = useState<Approval | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogBusy, setDialogBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [rowBusy, setRowBusy] = useState<string | null>(null);

  // policy form
  const [pAction, setPAction] = useState<ApprovalAction>("deploy");
  const [pApp, setPApp] = useState("");
  const [pRequired, setPRequired] = useState(true);
  const [pSelf, setPSelf] = useState(false);
  const [pMinutes, setPMinutes] = useState(60);
  const [pError, setPError] = useState<string | null>(null);
  const [pBusy, setPBusy] = useState(false);

  const load = useCallback(async (which: Tab) => {
    try {
      if (which === "pending") {
        const r = await apiFetch("/approvals?status=pending&limit=50&offset=0");
        if (!r.ok) throw new Error(await errorText(r, "Could not load approvals."));
        const body: ApprovalList = await r.json();
        setPending(body.items ?? []);
      } else if (which === "history") {
        const r = await apiFetch("/approvals?limit=50&offset=0");
        if (!r.ok) throw new Error(await errorText(r, "Could not load approval history."));
        const body: ApprovalList = await r.json();
        setHistory((body.items ?? []).filter((a) => a.status !== "pending"));
      } else {
        const r = await apiFetch("/approvals/policies");
        if (!r.ok) throw new Error(await errorText(r, "Could not load policies."));
        setPolicies(await r.json());
      }
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load approvals.");
    } finally {
      setLoaded(true);
    }
  }, []);

  // Deep link: /approvals?id=<uuid>
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("id");
    if (!id) return;
    setFocusId(id);
    (async () => {
      try {
        const r = await apiFetch(`/approvals/${encodeURIComponent(id)}`);
        if (!r.ok) return;
        const a: Approval = await r.json();
        setFocused(a);
        setTab(a.status === "pending" ? "pending" : "history");
      } catch {
        // The list still loads; the highlight simply will not resolve.
      }
    })();
  }, []);

  useEffect(() => {
    load(tab);
    const interval = setInterval(() => load(tab), POLL_MS);
    return () => clearInterval(interval);
  }, [tab, load]);

  useEffect(() => {
    if (tab !== "policies") return;
    apiFetch("/applications")
      .then(async (r) => {
        if (r.ok) setApps(await r.json());
      })
      .catch(() => undefined);
  }, [tab]);

  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`approval-${focusId}`)?.scrollIntoView?.({ block: "center" });
  }, [focusId, focused, pending, history, tab]);

  const withFocused = (list: Approval[], wantPending: boolean) =>
    focused &&
    !list.some((a) => a.id === focused.id) &&
    (focused.status === "pending") === wantPending
      ? [focused, ...list]
      : list;

  const closeDialog = useCallback(() => {
    setDialog(null);
    setDialogError(null);
  }, []);

  async function confirmDialog(note: string) {
    if (!dialog) return;
    setDialogBusy(true);
    setDialogError(null);
    try {
      if (dialog.kind === "delete-policy") {
        const r = await apiFetch(`/approvals/policies/${dialog.policy.id}`, { method: "DELETE" });
        if (!r.ok) {
          setDialogError(await errorText(r, "Could not delete the policy."));
          return;
        }
        setFlash("Policy deleted.");
        closeDialog();
        load("policies");
        return;
      }
      const verb = dialog.kind;
      const r = await apiFetch(`/approvals/${dialog.approval.id}/${verb}`, {
        method: "POST",
        body: JSON.stringify(note.trim() ? { note: note.trim() } : {}),
      });
      if (!r.ok) {
        setDialogError(await errorText(r, `Could not ${verb} the request.`));
        return;
      }
      setFlash(verb === "approve" ? "Request approved." : "Request rejected.");
      closeDialog();
      setFocused(null);
      load("pending");
    } finally {
      setDialogBusy(false);
    }
  }

  async function cancelRequest(a: Approval) {
    setRowBusy(a.id);
    setError(null);
    try {
      const r = await apiFetch(`/approvals/${a.id}/cancel`, { method: "POST" });
      if (!r.ok) {
        setError(await errorText(r, "Could not cancel the request."));
        return;
      }
      setFlash("Request cancelled.");
      setFocused(null);
      load("pending");
    } finally {
      setRowBusy(null);
    }
  }

  async function savePolicy(e: React.FormEvent) {
    e.preventDefault();
    setPBusy(true);
    setPError(null);
    try {
      const r = await apiFetch("/approvals/policies", {
        method: "PUT",
        body: JSON.stringify({
          action: pAction,
          application_id: pApp || null,
          required: pRequired,
          allow_self_approval: pSelf,
          expires_minutes: pMinutes,
        }),
      });
      if (!r.ok) {
        setPError(await errorText(r, "Could not save the policy."));
        return;
      }
      setFlash("Policy saved.");
      load("policies");
    } finally {
      setPBusy(false);
    }
  }

  const appName = (id: string | null) =>
    id ? (apps.find((a) => a.id === id)?.name ?? id) : "All applications";

  function renderPending() {
    const list = withFocused(pending, true);
    if (list.length === 0) {
      return (
        <p className={styles.muted}>{loaded ? "Nothing is waiting for approval." : "Loading…"}</p>
      );
    }
    return (
      <ul className={styles.list}>
        {list.map((a) => {
          const own = a.requested_by_username === user.username;
          return (
            <li
              key={a.id}
              id={`approval-${a.id}`}
              className={`${styles.card} ${a.id === focusId ? styles.highlight : ""}`}
              aria-current={a.id === focusId ? "true" : undefined}
            >
              <p className={styles.summary}>{a.summary}</p>
              <p className={styles.meta}>
                <span>{actionLabel(a.action)}</span>
                <span>{a.application_name ?? "Unknown application"}</span>
                <span>
                  Asked by {a.requested_by_username ?? "the system"} at{" "}
                  <LocalDateTime value={a.requested_at} />
                </span>
                <span>Expires {expiresIn(a.expires_at)}</span>
              </p>
              <OriginNote approval={a} />
              <Details data={a.payload} label="Request details" />
              {canApprove || own ? (
                <div className={styles.actions}>
                  {own ? (
                    <button
                      type="button"
                      className="healer-btn-secondary"
                      disabled={rowBusy === a.id}
                      onClick={() => cancelRequest(a)}
                    >
                      Cancel request
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setDialog({ kind: "approve", approval: a })}
                    >
                      Approve
                    </button>
                  )}
                  {canApprove && (
                    <button
                      type="button"
                      className="healer-btn-danger"
                      onClick={() => setDialog({ kind: "reject", approval: a })}
                    >
                      Reject
                    </button>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    );
  }

  function renderHistory() {
    const list = withFocused(history, false);
    if (list.length === 0) {
      return <p className={styles.muted}>{loaded ? "No decided requests yet." : "Loading…"}</p>;
    }
    return (
      <div className={styles.tableWrap}>
        <table className="healer-table">
          <caption className="healer-visually-hidden">Decided approval requests</caption>
          <thead>
            <tr>
              <th>Request</th>
              <th>Status</th>
              <th>Decided by</th>
              <th>Note</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr
                key={a.id}
                id={`approval-${a.id}`}
                className={a.id === focusId ? styles.highlight : undefined}
              >
                <td>
                  <div>{a.summary}</div>
                  <div className={styles.meta}>
                    <span>{originLabel(a.origin)}</span>
                    <span>
                      <LocalDateTime value={a.requested_at} />
                    </span>
                  </div>
                  {a.reason && <div className={styles.meta}>{a.reason}</div>}
                </td>
                <td>{statusLabel(a.status)}</td>
                <td>
                  {a.decided_by_username ?? "—"}
                  {a.decided_at && (
                    <div className={styles.meta}>
                      <LocalDateTime value={a.decided_at} />
                    </div>
                  )}
                </td>
                <td>{a.decision_note ?? "—"}</td>
                <td>{a.result ? <Details data={a.result} label="Result" /> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function renderPolicies() {
    return (
      <>
        {policies.length === 0 ? (
          <p className={styles.muted}>
            {loaded ? "No approval policies — every action runs immediately." : "Loading…"}
          </p>
        ) : (
          <div className={styles.tableWrap}>
            <table className="healer-table">
              <caption className="healer-visually-hidden">Approval policies</caption>
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Application</th>
                  <th>Approval</th>
                  <th>Self-approval</th>
                  <th>Expires after</th>
                  {canManage && <th>Actions</th>}
                </tr>
              </thead>
              <tbody>
                {policies.map((p) => (
                  <tr key={p.id}>
                    <td>{actionLabel(p.action)}</td>
                    <td>{appName(p.application_id)}</td>
                    <td>{p.required ? "Required" : "Not required"}</td>
                    <td>{p.allow_self_approval ? "Allowed" : "Not allowed"}</td>
                    <td>{p.expires_minutes} min</td>
                    {canManage && (
                      <td>
                        <button
                          type="button"
                          className="healer-btn-danger"
                          aria-label={`Delete ${actionLabel(p.action)} policy for ${appName(p.application_id)}`}
                          onClick={() => setDialog({ kind: "delete-policy", policy: p })}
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
        )}

        {canManage ? (
          <form className={`${styles.form} healer-card`} onSubmit={savePolicy}>
            <div className="healer-card-title">Add / change policy</div>
            <p className="healer-card-description">
              Saving replaces the existing policy for the same action and application.
            </p>
            <label className="healer-field">
              Action
              <select
                value={pAction}
                onChange={(e) => setPAction(e.target.value as ApprovalAction)}
              >
                {APPROVAL_ACTIONS.map((a) => (
                  <option key={a} value={a}>
                    {actionLabel(a)}
                  </option>
                ))}
              </select>
            </label>
            <label className="healer-field">
              Application
              <select value={pApp} onChange={(e) => setPApp(e.target.value)}>
                <option value="">All applications</option>
                {apps.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={styles.check}>
              <input
                type="checkbox"
                checked={pRequired}
                onChange={(e) => setPRequired(e.target.checked)}
              />
              <span>Require approval before this action runs</span>
            </label>
            <label className={styles.check}>
              <input type="checkbox" checked={pSelf} onChange={(e) => setPSelf(e.target.checked)} />
              <span>Allow self-approval</span>
            </label>
            {pSelf && (
              <div className={styles.warning} role="note">
                Warning: the person who asks can also approve their own request, so a single user
                can bypass the second pair of eyes this policy exists for.
              </div>
            )}
            <label className="healer-field">
              Expires after (minutes, 5 to 10080)
              <input
                type="number"
                min={5}
                max={10080}
                value={pMinutes}
                onChange={(e) => setPMinutes(Number(e.target.value))}
              />
            </label>
            {pError && (
              <div className="healer-error" role="alert">
                {pError}
              </div>
            )}
            <div className={styles.actions}>
              <button type="submit" disabled={pBusy || pMinutes < 5 || pMinutes > 10080}>
                {pBusy ? "Saving…" : "Save policy"}
              </button>
            </div>
          </form>
        ) : (
          <p className={styles.muted}>
            Changing approval policies requires the Administrator role.
          </p>
        )}
      </>
    );
  }

  return (
    <div>
      <div className={styles.tabs} role="tablist" aria-label="Approvals">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`approvals-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="approvals-panel"
            className={styles.tab}
            onClick={() => {
              setTab(t.id);
              setLoaded(false);
              setFlash(null);
              setError(null);
            }}
          >
            {t.label}
            {t.id === "pending" && pending.length > 0 ? ` (${pending.length})` : ""}
          </button>
        ))}
      </div>

      <div aria-live="polite">
        {flash && (
          <div className="healer-issue healer-issue-success" style={{ marginBottom: 12 }}>
            {flash}
          </div>
        )}
      </div>
      {error && (
        <div className="healer-error" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}

      <div id="approvals-panel" role="tabpanel" aria-labelledby={`approvals-tab-${tab}`}>
        {tab === "pending" && renderPending()}
        {tab === "history" && renderHistory()}
        {tab === "policies" && renderPolicies()}
      </div>

      {dialog && (
        <DecisionDialog
          dialog={dialog}
          busy={dialogBusy}
          error={dialogError}
          onCancel={closeDialog}
          onConfirm={confirmDialog}
        />
      )}
    </div>
  );
}
