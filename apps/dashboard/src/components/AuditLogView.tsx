"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { TrashIcon } from "@radix-ui/react-icons";
import { apiFetch } from "@/lib/api";
import type { AuditLogEntry } from "@/lib/types";
import { DataGrid, type DataGridColumn } from "@/components/DataGrid";
import { LocalDateTime } from "@/components/LocalDateTime";
import { CopyButton } from "@/components/CopyButton";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { errorDetail, shortHash, type AuditVerifyResult } from "@/lib/security";
import { SkeletonLines } from "@/components/Skeleton";

type Selection =
  | { ids: string[] }
  | { date_from?: string; date_to?: string }
  | { all: true; confirm: true };

type Dialog = { kind: "ids"; ids: string[] } | { kind: "range" } | { kind: "all" } | null;

const PRESETS: { label: string; days: number }[] = [
  { label: "Older than 7 days", days: 7 },
  { label: "Older than 30 days", days: 30 },
  { label: "Older than 90 days", days: 90 },
];

function toIso(local: string): string | undefined {
  if (!local) return undefined;
  const date = new Date(local);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

async function errorText(response: Response, fallback: string): Promise<string> {
  const body = await response.json().catch(() => ({}));
  return typeof body.detail === "string" ? body.detail : fallback;
}

export function AuditLogView() {
  // Deleting entries and verifying the shared hash chain are platform-only.
  const canManage = useHasPermission("manage_audit");
  const [entries, setEntries] = useState<AuditLogEntry[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<AuditVerifyResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

  async function verifyIntegrity() {
    setVerifying(true);
    setVerifyError(null);
    setVerifyResult(null);
    try {
      const response = await apiFetch("/audit-log/verify");
      if (response.ok) setVerifyResult(await response.json());
      else setVerifyError(await errorDetail(response, "Could not verify the audit log."));
    } catch {
      setVerifyError("Could not reach the Control Plane.");
    }
    setVerifying(false);
  }

  const load = useCallback(async () => {
    const response = await apiFetch("/audit-log?limit=500");
    if (response.status === 403) {
      setForbidden(true);
      return;
    }
    if (!response.ok) {
      setLoadError(true);
      return;
    }
    setLoadError(false);
    setEntries(await response.json());
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const columns = useMemo<DataGridColumn<AuditLogEntry>[]>(
    () => [
      {
        key: "when",
        header: "When",
        value: (e) => e.occurred_at,
        render: (e) => <LocalDateTime value={e.occurred_at} />,
      },
      { key: "actor", header: "Actor", value: (e) => e.actor_username ?? "system" },
      { key: "action", header: "Action", value: (e) => e.action },
      { key: "target", header: "Target", value: (e) => `${e.target_type}:${e.target_id}` },
      ...(canManage
        ? [
            {
              key: "delete",
              header: "",
              sortable: false,
              value: () => "",
              render: (e: AuditLogEntry) => (
                <button
                  type="button"
                  className="uptend-btn-danger uptend-icon-button"
                  aria-label={`Delete entry ${e.action}`}
                  title="Delete this entry"
                  onClick={() => setDialog({ kind: "ids", ids: [e.id] })}
                >
                  <TrashIcon />
                </button>
              ),
            },
          ]
        : []),
    ],
    [canManage],
  );

  async function afterDelete(deleted: number) {
    setDialog(null);
    setSelected(new Set());
    setNotice(`Deleted ${deleted} audit ${deleted === 1 ? "entry" : "entries"}.`);
    await load();
  }

  if (forbidden) {
    return (
      <p className="uptend-card-description" style={{ marginTop: 20 }}>
        Viewing the audit log requires the Administrator role.
      </p>
    );
  }
  if (loadError) {
    return (
      <div className="uptend-error" style={{ marginTop: 20 }}>
        Could not reach the Control Plane — the audit log is unavailable right now.
      </div>
    );
  }
  if (entries === null) {
    return <SkeletonLines />;
  }

  return (
    <div style={{ marginTop: 20 }}>
      {notice && (
        <div
          className="uptend-issue uptend-issue-success"
          role="status"
          style={{ marginBottom: 12 }}
        >
          {notice}
        </div>
      )}
      <div aria-live="polite">
        {verifyError && (
          <div className="uptend-error" style={{ marginBottom: 12 }}>
            {verifyError}
          </div>
        )}
        {verifyResult?.ok && (
          <div
            className="uptend-issue uptend-issue-success"
            style={{ marginBottom: 12, overflowWrap: "anywhere" }}
          >
            <div>
              ✓ {verifyResult.checked} {verifyResult.checked === 1 ? "entry" : "entries"} verified
              {verifyResult.head_hash && <> — head {shortHash(verifyResult.head_hash)}</>}
            </div>
            {verifyResult.head_hash && (
              <>
                <div style={{ margin: "6px 0" }}>
                  <CopyButton text={verifyResult.head_hash} label="Copy full hash" />
                </div>
                <div style={{ fontSize: 12 }}>
                  Copy this hash somewhere the database administrator cannot change, to compare
                  later.
                </div>
              </>
            )}
          </div>
        )}
        {verifyResult && !verifyResult.ok && (
          <div className="uptend-error" style={{ marginBottom: 12, overflowWrap: "anywhere" }}>
            Integrity problem after {verifyResult.checked} verified{" "}
            {verifyResult.checked === 1 ? "entry" : "entries"}
            {verifyResult.problem && (
              <>
                : entry #{verifyResult.problem.seq} (id {verifyResult.problem.id}) —{" "}
                {verifyResult.problem.reason}
              </>
            )}
          </div>
        )}
      </div>
      <DataGrid
        rows={entries}
        columns={columns}
        rowKey={(e) => e.id}
        label="Audit log"
        searchPlaceholder="Search the audit log…"
        initialPageSize={25}
        exportName="uptend-audit-log"
        emptyText="No audit entries yet."
        selection={canManage ? { selected, onChange: setSelected } : undefined}
        toolbarExtra={
          canManage ? (
            <>
              <button
                type="button"
                className="uptend-ghost-button"
                onClick={verifyIntegrity}
                disabled={verifying}
              >
                {verifying ? "Verifying…" : "Verify integrity"}
              </button>
              <button
                type="button"
                className="uptend-btn-danger"
                disabled={selected.size === 0}
                onClick={() => setDialog({ kind: "ids", ids: [...selected] })}
              >
                Delete selected{selected.size > 0 ? ` (${selected.size})` : ""}
              </button>
              <button
                type="button"
                className="uptend-ghost-button"
                onClick={() => setDialog({ kind: "range" })}
              >
                Delete by date…
              </button>
              <button
                type="button"
                className="uptend-btn-danger"
                onClick={() => setDialog({ kind: "all" })}
              >
                Delete all
              </button>
            </>
          ) : undefined
        }
      />
      <p className="uptend-card-description" style={{ marginTop: 10, fontSize: 12 }}>
        Showing the latest {entries.length} entries. Deleting is permanent, and each deletion is
        itself recorded as an <code>audit.deleted</code> entry.
      </p>

      {dialog && (
        <DeleteDialog dialog={dialog} onCancel={() => setDialog(null)} onDeleted={afterDelete} />
      )}
    </div>
  );
}

function DeleteDialog({
  dialog,
  onCancel,
  onDeleted,
}: {
  dialog: NonNullable<Dialog>;
  onCancel: () => void;
  onDeleted: (deleted: number) => void | Promise<void>;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [typed, setTyped] = useState("");
  const [count, setCount] = useState<number | null>(
    dialog.kind === "ids" ? dialog.ids.length : null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selection = useMemo<Selection | null>(() => {
    if (dialog.kind === "ids") return { ids: dialog.ids };
    if (dialog.kind === "all") return { all: true, confirm: true };
    const date_from = toIso(from);
    const date_to = toIso(to);
    return date_from || date_to ? { date_from, date_to } : null;
  }, [dialog, from, to]);

  // Ask the server how many entries this selection would remove.
  useEffect(() => {
    if (dialog.kind === "ids") return;
    if (!selection) {
      setCount(null);
      return;
    }
    let cancelled = false;
    setError(null);
    void apiFetch("/audit-log/count", { method: "POST", body: JSON.stringify(selection) }).then(
      async (response) => {
        if (cancelled) return;
        if (response.ok) setCount((await response.json()).count);
        else {
          setCount(null);
          setError(await errorText(response, "Could not count the matching entries."));
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [dialog.kind, selection]);

  function applyPreset(days: number) {
    setFrom("");
    setTo(toLocalInput(new Date(Date.now() - days * 86_400_000)));
  }

  async function submit() {
    if (!selection) return;
    setBusy(true);
    setError(null);
    const response = await apiFetch("/audit-log/delete", {
      method: "POST",
      body: JSON.stringify(selection),
    });
    setBusy(false);
    if (!response.ok) {
      setError(await errorText(response, "Could not delete the entries."));
      return;
    }
    await onDeleted((await response.json()).deleted);
  }

  const needsTyping = dialog.kind === "all";
  const canDelete =
    !busy && selection !== null && (count ?? 0) > 0 && (!needsTyping || typed === "DELETE");

  const title =
    dialog.kind === "ids"
      ? dialog.ids.length === 1
        ? "Delete this audit entry?"
        : `Delete ${dialog.ids.length} audit entries?`
      : dialog.kind === "range"
        ? "Delete audit entries by date"
        : "Delete the entire audit log?";

  return (
    <div className="uptend-modal-overlay" role="presentation" onClick={onCancel}>
      <div
        className="uptend-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="audit-delete-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="audit-delete-title">{title}</h3>

        {dialog.kind === "range" && (
          <>
            <p className="uptend-card-description">
              Pick a range (either end can be left empty), or use a shortcut.
            </p>
            <div className="uptend-modal-presets">
              {PRESETS.map((p) => (
                <button key={p.days} type="button" onClick={() => applyPreset(p.days)}>
                  {p.label}
                </button>
              ))}
            </div>
            <div className="uptend-modal-grid">
              <label className="uptend-field">
                From
                <input
                  type="datetime-local"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label className="uptend-field">
                To
                <input type="datetime-local" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </div>
          </>
        )}

        {dialog.kind === "all" && (
          <p className="uptend-card-description">
            This removes every entry in the audit log. One new entry will remain, recording who
            cleared it.
          </p>
        )}

        <p className="uptend-modal-count" aria-live="polite">
          {count === null
            ? dialog.kind === "range"
              ? "Choose at least one date to see how many entries match."
              : ""
            : `${count} ${count === 1 ? "entry" : "entries"} will be permanently deleted.`}
        </p>

        {needsTyping && (
          <label className="uptend-field">
            Type <strong>DELETE</strong> to confirm
            <input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              aria-label="Type DELETE to confirm"
            />
          </label>
        )}

        {error && <div className="uptend-error">{error}</div>}

        <div className="uptend-modal-actions">
          <button type="button" className="uptend-ghost-button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="uptend-btn-danger"
            onClick={submit}
            disabled={!canDelete}
          >
            {busy ? "Deleting…" : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}
