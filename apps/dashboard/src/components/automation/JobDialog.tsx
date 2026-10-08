"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "@/lib/api";
import {
  COMMON_TIMEZONES,
  SCHEDULE_PRESETS,
  describeCron,
  readError,
  type AppRef,
  type CronPreview,
  type Job,
  type JobType,
  type JobTypeInfo,
} from "@/lib/automation";
import { LocalDateTime } from "@/components/LocalDateTime";
import { Modal } from "./Modal";
import styles from "../automation.module.css";

interface ParamField {
  key: string;
  label: string;
  kind: "number" | "text" | "bool";
  def: string | boolean;
  help: string;
  min?: number;
  max?: number;
  step?: number;
  required?: boolean;
  optional?: boolean;
}

const PARAM_FIELDS: Partial<Record<JobType, ParamField[]>> = {
  scale: [
    {
      key: "desired_replicas",
      label: "Desired replicas",
      kind: "number",
      def: "2",
      min: 1,
      help: "How many instances the application should run after this job.",
      required: true,
    },
  ],
  rolling_restart: [
    {
      key: "pause_seconds",
      label: "Pause between instances (seconds)",
      kind: "number",
      def: "30",
      min: 0,
      max: 3600,
      help: "Wait this long after restarting one instance before the next (0 to 3600).",
      required: true,
    },
  ],
  backup_check: [
    {
      key: "directory",
      label: "Backup directory",
      kind: "text",
      def: "",
      help: "A folder on the Control Plane host that receives your backups.",
      required: true,
    },
    {
      key: "pattern",
      label: "File pattern",
      kind: "text",
      def: "*",
      help: "Only files matching this pattern are considered, e.g. *.dump.",
      required: true,
    },
    {
      key: "max_age_hours",
      label: "Newest backup must be younger than (hours)",
      kind: "number",
      def: "26",
      min: 1,
      help: "The check fails if the most recent matching file is older.",
      required: true,
    },
    {
      key: "min_size_mb",
      label: "Minimum size (MB)",
      kind: "number",
      def: "0.01",
      min: 0,
      step: 0.01,
      help: "Catches empty or truncated backups.",
      required: true,
    },
    {
      key: "verify_contents",
      label: "Verify the backup contents",
      kind: "bool",
      def: true,
      help: "Opens the file to make sure it can be read, not just that it exists.",
    },
    {
      key: "pg_restore_path",
      label: "pg_restore path (optional)",
      kind: "text",
      def: "",
      help: "Only needed when pg_restore is not on the host's PATH.",
      optional: true,
    },
  ],
  digest: [
    {
      key: "days",
      label: "Days to summarise",
      kind: "number",
      def: "7",
      min: 1,
      max: 90,
      help: "How far back the digest looks (1 to 90 days).",
      required: true,
    },
  ],
};

function initialParams(type: JobType | "", existing?: Record<string, unknown>) {
  const out: Record<string, string | boolean> = {};
  for (const f of PARAM_FIELDS[type as JobType] ?? []) {
    const v = existing?.[f.key];
    out[f.key] = v === undefined || v === null ? f.def : f.kind === "bool" ? Boolean(v) : String(v);
  }
  return out;
}

export function JobDialog({
  job,
  types,
  apps,
  onClose,
  onSaved,
}: {
  job: Job | null;
  types: JobTypeInfo[];
  apps: AppRef[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const editing = job !== null;
  const [name, setName] = useState(job?.name ?? "");
  const [type, setType] = useState<JobType | "">(job?.job_type ?? "");
  const [appId, setAppId] = useState(job?.application_id ?? "");
  const [params, setParams] = useState<Record<string, string | boolean>>(
    initialParams(job?.job_type ?? "", job?.params),
  );
  const [cron, setCron] = useState(job?.cron ?? "0 2 * * *");
  const [timezone, setTimezone] = useState(job?.timezone ?? "UTC");
  const [enabled, setEnabled] = useState(job?.enabled ?? true);
  const [preview, setPreview] = useState<CronPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const info = types.find((t) => t.job_type === type);
  const fields = PARAM_FIELDS[type as JobType] ?? [];

  // Live preview of the schedule, debounced so typing does not spam the API.
  useEffect(() => {
    if (!cron.trim()) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setPreviewBusy(true);
    const timer = setTimeout(async () => {
      try {
        const r = await apiFetch(
          `/automation/cron-preview?expression=${encodeURIComponent(cron.trim())}&timezone=${encodeURIComponent(timezone.trim() || "UTC")}`,
        );
        if (cancelled) return;
        if (r.ok) setPreview(await r.json());
        else
          setPreview({
            valid: false,
            error: await readError(r, "Could not preview."),
            next_runs: [],
          });
      } catch {
        if (!cancelled)
          setPreview({ valid: false, error: "Could not reach the server.", next_runs: [] });
      } finally {
        if (!cancelled) setPreviewBusy(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [cron, timezone]);

  function changeType(next: JobType | "") {
    setType(next);
    setParams(initialParams(next));
    if (!types.find((t) => t.job_type === next)?.needs_application) setAppId("");
  }

  function buildParams(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const f of fields) {
      const v = params[f.key];
      if (f.kind === "bool") out[f.key] = Boolean(v);
      else if (f.kind === "number") out[f.key] = Number(v);
      else if (String(v).trim() !== "" || !f.optional) out[f.key] = String(v).trim();
    }
    return out;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!type) {
      setError("Choose what this job does.");
      return;
    }
    if (info?.needs_application && !appId) {
      setError("Choose the application this job acts on.");
      return;
    }
    setBusy(true);
    try {
      const body = editing
        ? {
            name: name.trim(),
            params: buildParams(),
            cron: cron.trim(),
            timezone: timezone.trim() || "UTC",
            enabled,
          }
        : {
            name: name.trim(),
            job_type: type,
            ...(info?.needs_application ? { application_id: appId } : {}),
            params: buildParams(),
            cron: cron.trim(),
            timezone: timezone.trim() || "UTC",
            enabled,
          };
      const r = await apiFetch(editing ? `/automation/jobs/${job.id}` : "/automation/jobs", {
        method: editing ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        setError(await readError(r, "Could not save the job."));
        return;
      }
      onSaved(editing ? `Job "${name.trim()}" updated.` : `Job "${name.trim()}" created.`);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={editing ? "Edit scheduled job" : "New scheduled job"}
      titleId="job-dialog-title"
      onClose={onClose}
      wide
    >
      <form className={styles.form} onSubmit={submit}>
        <label className="healer-field">
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>

        {editing ? (
          <p className={styles.muted}>
            {info?.label ?? job.job_type}
            {job.application_name ? ` on ${job.application_name}` : ""} (the type and application
            cannot be changed; create a new job instead).
          </p>
        ) : (
          <>
            <label className="healer-field">
              Job type
              <select
                value={type}
                onChange={(e) => changeType(e.target.value as JobType | "")}
                required
              >
                <option value="">Choose…</option>
                {types.map((t) => (
                  <option key={t.job_type} value={t.job_type}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            {info && <p className={styles.muted}>{info.description}</p>}
            {info?.needs_application && (
              <label className="healer-field">
                Application
                <select value={appId} onChange={(e) => setAppId(e.target.value)} required>
                  <option value="">Choose…</option>
                  {apps.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {fields.map((f) =>
          f.kind === "bool" ? (
            <label key={f.key} className={styles.check}>
              <input
                type="checkbox"
                checked={Boolean(params[f.key])}
                onChange={(e) => setParams({ ...params, [f.key]: e.target.checked })}
              />
              <span>
                {f.label}
                <span className={styles.hint}>{f.help}</span>
              </span>
            </label>
          ) : (
            <label key={f.key} className="healer-field">
              {f.label}
              <input
                type={f.kind === "number" ? "number" : "text"}
                value={String(params[f.key] ?? "")}
                min={f.min}
                max={f.max}
                step={f.step}
                required={f.required}
                onChange={(e) => setParams({ ...params, [f.key]: e.target.value })}
              />
              <span className={styles.hint}>{f.help}</span>
            </label>
          ),
        )}

        <fieldset className={styles.form} style={{ border: 0, padding: 0, margin: 0 }}>
          <legend className="healer-field-title">Schedule</legend>
          <div className={styles.presets}>
            {SCHEDULE_PRESETS.map((p) => (
              <button
                key={p.cron}
                type="button"
                className={`healer-btn-secondary ${styles.small}`}
                onClick={() => setCron(p.cron)}
                aria-pressed={cron.trim() === p.cron}
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className={styles.twoCol}>
            <label className="healer-field">
              Cron expression
              <input
                value={cron}
                onChange={(e) => setCron(e.target.value)}
                required
                spellCheck={false}
                autoComplete="off"
                aria-describedby="job-cron-preview"
              />
              <span className={styles.hint}>
                Five fields: minute hour day-of-month month day-of-week.
              </span>
            </label>
            <label className="healer-field">
              Timezone
              <input
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                list="job-timezones"
                autoComplete="off"
              />
              <datalist id="job-timezones">
                {COMMON_TIMEZONES.map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </label>
          </div>
          <div id="job-cron-preview" className={styles.preview} aria-live="polite">
            {previewBusy && !preview ? (
              "Checking schedule…"
            ) : preview && !preview.valid ? (
              <span className={styles.previewError}>{preview.error ?? "Invalid schedule."}</span>
            ) : preview ? (
              <>
                <strong>{describeCron(cron)}.</strong> Next runs:
                <ul>
                  {preview.next_runs.slice(0, 3).map((t) => (
                    <li key={t}>
                      <LocalDateTime value={t} />
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              "Enter a schedule to preview it."
            )}
          </div>
        </fieldset>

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
            {busy ? "Saving…" : editing ? "Save changes" : "Create job"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
