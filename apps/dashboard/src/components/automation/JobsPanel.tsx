"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import {
  approvalIdOf,
  describeCron,
  jobStatusLabel,
  readError,
  type AppRef,
  type Job,
  type JobRun,
  type JobTypeInfo,
} from "@/lib/automation";
import { LocalDateTime } from "@/components/LocalDateTime";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { JobDialog } from "./JobDialog";
import { Modal } from "./Modal";
import styles from "../automation.module.css";

const POLL_MS = 15000;

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <span className={`${styles.badge} ${styles[status] ?? ""}`}>{label ?? status}</span>;
}

function ApprovalLink({ result }: { result: Record<string, unknown> | null }) {
  const id = approvalIdOf(result);
  if (!id) return null;
  return <a href={`/approvals?id=${encodeURIComponent(id)}`}>Open approval request</a>;
}

function RunHistory({ job, refreshKey }: { job: Job; refreshKey: number }) {
  const [runs, setRuns] = useState<JobRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await apiFetch(`/automation/jobs/${job.id}/runs?limit=30`);
        if (cancelled) return;
        if (!r.ok) setError(await readError(r, "Could not load the run history."));
        else setRuns(await r.json());
      } catch {
        if (!cancelled) setError("Could not reach the server.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [job.id, refreshKey]);

  if (error)
    return (
      <div className="healer-error" role="alert">
        {error}
      </div>
    );
  if (!runs) return <p className={styles.muted}>Loading history…</p>;
  if (runs.length === 0) return <p className={styles.muted}>This job has not run yet.</p>;
  return (
    <ul className={styles.history} aria-label={`Run history for ${job.name}`}>
      {runs.map((run) => (
        <li key={run.id}>
          <StatusBadge status={run.status} label={jobStatusLabel(run.status)} />
          <LocalDateTime value={run.started_at} />
          <span className={styles.muted}>by {run.triggered_by}</span>
          {run.message && <span className={styles.cell}>{run.message}</span>}
          <ApprovalLink result={run.result} />
        </li>
      ))}
    </ul>
  );
}

type Dialog = { kind: "edit"; job: Job | null } | { kind: "delete"; job: Job } | null;

export function JobsPanel() {
  const canManage = useHasPermission("manage_automation");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [types, setTypes] = useState<JobTypeInfo[]>([]);
  const [apps, setApps] = useState<AppRef[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ text: string; approvalId?: string | null } | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [historyFor, setHistoryFor] = useState<string | null>(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await apiFetch("/automation/jobs");
      if (!r.ok) {
        setError(await readError(r, "Could not load scheduled jobs."));
        return;
      }
      setJobs(await r.json());
      setError(null);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
    const interval = setInterval(load, POLL_MS);
    return () => clearInterval(interval);
  }, [load]);

  useEffect(() => {
    (async () => {
      try {
        const [t, a] = await Promise.all([
          apiFetch("/automation/job-types"),
          apiFetch("/applications"),
        ]);
        if (t.ok) setTypes(await t.json());
        if (a.ok) setApps(await a.json());
      } catch {
        // The dialog degrades to an empty picker; the table still works.
      }
    })();
  }, []);

  async function toggle(job: Job, enabled: boolean) {
    setBusyId(job.id);
    try {
      const r = await apiFetch(`/automation/jobs/${job.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      });
      if (!r.ok) setError(await readError(r, "Could not update the job."));
      else {
        setError(null);
        setFlash({ text: `Job "${job.name}" ${enabled ? "enabled" : "disabled"}.` });
      }
      await load();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusyId(null);
    }
  }

  async function runNow(job: Job) {
    setBusyId(job.id);
    setFlash(null);
    try {
      const r = await apiFetch(`/automation/jobs/${job.id}/run`, { method: "POST" });
      if (!r.ok) {
        setError(await readError(r, "Could not run the job."));
      } else {
        const run: JobRun = await r.json();
        setError(null);
        setFlash({
          text: `"${job.name}" ran: ${jobStatusLabel(run.status)}${run.message ? ` — ${run.message}` : ""}`,
          approvalId: approvalIdOf(run.result),
        });
        setHistoryKey((k) => k + 1);
      }
      await load();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete(job: Job) {
    setBusyId(job.id);
    setDialogError(null);
    try {
      const r = await apiFetch(`/automation/jobs/${job.id}`, { method: "DELETE" });
      if (!r.ok) {
        setDialogError(await readError(r, "Could not delete the job."));
        return;
      }
      setDialog(null);
      setFlash({ text: `Job "${job.name}" deleted.` });
      await load();
    } catch {
      setDialogError("Could not reach the server.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-label="Scheduled jobs">
      <div className={styles.toolbar}>
        <h2>Scheduled jobs</h2>
        {canManage && (
          <button type="button" onClick={() => setDialog({ kind: "edit", job: null })}>
            Add job
          </button>
        )}
      </div>

      <div aria-live="polite">
        {flash && (
          <div className={styles.notice}>
            {flash.text}{" "}
            {flash.approvalId && (
              <a href={`/approvals?id=${encodeURIComponent(flash.approvalId)}`}>
                Open approval request
              </a>
            )}
          </div>
        )}
      </div>
      {error && (
        <div className="healer-error" role="alert">
          {error}
        </div>
      )}

      {!loaded ? (
        <p className={styles.muted}>Loading…</p>
      ) : jobs.length === 0 ? (
        <p className={styles.muted}>
          No scheduled jobs yet.
          {canManage
            ? " Add one to run backup checks, digests, deploys or scaling on a schedule."
            : ""}
        </p>
      ) : (
        <div className={styles.tableWrap}>
          <table className="healer-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Application</th>
                <th>Schedule</th>
                <th>Next run</th>
                <th>Last run</th>
                <th>Enabled</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => {
                const typeLabel =
                  types.find((t) => t.job_type === job.job_type)?.label ?? job.job_type;
                return (
                  <tr key={job.id}>
                    <td className={styles.cell}>{job.name}</td>
                    <td>{typeLabel}</td>
                    <td className={styles.cell}>{job.application_name ?? "—"}</td>
                    <td className={styles.cell}>
                      {describeCron(job.cron)}
                      <div className={styles.mono}>
                        {job.cron} ({job.timezone})
                      </div>
                    </td>
                    <td>
                      {job.enabled ? (
                        <LocalDateTime value={job.next_run_at} fallback="—" />
                      ) : (
                        "Paused"
                      )}
                    </td>
                    <td className={styles.cell}>
                      {job.last_status ? (
                        <>
                          <StatusBadge
                            status={job.last_status}
                            label={jobStatusLabel(job.last_status)}
                          />{" "}
                          <LocalDateTime value={job.last_run_at} />
                          {job.last_message && (
                            <div className={styles.muted}>{job.last_message}</div>
                          )}
                        </>
                      ) : (
                        "Never run"
                      )}
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={`Enable ${job.name}`}
                        checked={job.enabled}
                        disabled={!canManage || busyId === job.id}
                        onChange={(e) => toggle(job, e.target.checked)}
                      />
                    </td>
                    <td>
                      <div className={styles.rowActions}>
                        <button
                          type="button"
                          className={`healer-btn-secondary ${styles.small}`}
                          aria-expanded={historyFor === job.id}
                          onClick={() => setHistoryFor(historyFor === job.id ? null : job.id)}
                        >
                          History
                        </button>
                        {canManage && (
                          <>
                            <button
                              type="button"
                              className={styles.small}
                              disabled={busyId === job.id}
                              onClick={() => runNow(job)}
                              aria-label={`Run ${job.name} now`}
                            >
                              Run now
                            </button>
                            <button
                              type="button"
                              className={`healer-btn-secondary ${styles.small}`}
                              onClick={() => setDialog({ kind: "edit", job })}
                              aria-label={`Edit ${job.name}`}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className={`healer-btn-danger ${styles.small}`}
                              onClick={() => {
                                setDialogError(null);
                                setDialog({ kind: "delete", job });
                              }}
                              aria-label={`Delete ${job.name}`}
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {historyFor && jobs.find((j) => j.id === historyFor) && (
        <div className={styles.card} style={{ marginTop: 16 }}>
          <div className={styles.cardHead}>
            <strong>Run history: {jobs.find((j) => j.id === historyFor)!.name}</strong>
            <button
              type="button"
              className={`healer-btn-secondary ${styles.small}`}
              onClick={() => setHistoryFor(null)}
            >
              Close history
            </button>
          </div>
          <RunHistory job={jobs.find((j) => j.id === historyFor)!} refreshKey={historyKey} />
        </div>
      )}

      {dialog?.kind === "edit" && (
        <JobDialog
          job={dialog.job}
          types={types}
          apps={apps}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            setDialog(null);
            setFlash({ text: message });
            load();
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <Modal title="Delete this job?" titleId="job-delete-title" onClose={() => setDialog(null)}>
          <p className="healer-card-description">
            &quot;{dialog.job.name}&quot; and its run history will be removed. This cannot be
            undone.
          </p>
          {dialogError && (
            <div className="healer-error" role="alert">
              {dialogError}
            </div>
          )}
          <div className="healer-modal-actions">
            <button type="button" className="healer-btn-secondary" onClick={() => setDialog(null)}>
              Keep job
            </button>
            <button
              type="button"
              className="healer-btn-danger"
              disabled={busyId === dialog.job.id}
              onClick={() => confirmDelete(dialog.job)}
            >
              Delete job
            </button>
          </div>
        </Modal>
      )}
    </section>
  );
}
