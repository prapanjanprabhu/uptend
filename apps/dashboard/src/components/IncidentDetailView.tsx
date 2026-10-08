"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import {
  approvalIdOf,
  eventLabel,
  eventMeta,
  formatDuration,
  formatRelative,
  isHumanEvent,
  resolutionLabel,
  responseError,
  type EventTone,
  type IncidentDetail,
} from "@/lib/incidents";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { IncidentStatusBadge, SeverityBadge } from "@/components/IncidentsView";
import { AiAssistantPanel } from "@/components/AiAssistantPanel";
import { LocalDateTime } from "@/components/LocalDateTime";
import styles from "./incidents.module.css";

const TONE_CLASS: Record<EventTone, string> = {
  danger: styles.toneDanger!,
  warning: styles.toneWarning!,
  success: styles.toneSuccess!,
  info: styles.toneInfo!,
  healing: styles.toneHealing!,
  neutral: styles.toneNeutral!,
};

export function IncidentDetailView({ id, pollMs = 5_000 }: { id: string; pollMs?: number }) {
  const canAct = useHasPermission("incidents");
  const [incident, setIncident] = useState<IncidentDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState("");
  const [resolveOpen, setResolveOpen] = useState(false);
  const [note, setNote] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const resolved = incident?.status === "resolved";

  const load = useCallback(async () => {
    try {
      const response = await apiFetch(`/incidents/${id}`);
      if (response.status === 404) {
        setLoadError("This incident does not exist.");
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setIncident((await response.json()) as IncidentDetail);
      setLoadError(null);
    } catch {
      setLoadError("Could not reach the Control Plane — this incident is unavailable right now.");
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (resolved) return;
    const timer = setInterval(() => {
      setNow(Date.now());
      if (typeof document === "undefined" || document.visibilityState !== "hidden") void load();
    }, pollMs);
    return () => clearInterval(timer);
  }, [load, pollMs, resolved]);

  async function act(path: string, body?: unknown): Promise<boolean> {
    setBusy(true);
    setActionError(null);
    try {
      const response = await apiFetch(`/incidents/${id}/${path}`, {
        method: "POST",
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) {
        setActionError(await responseError(response, "The action failed."));
        return false;
      }
      setIncident((await response.json()) as IncidentDetail);
      return true;
    } catch {
      setActionError("Could not reach the Control Plane.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function submitComment(e: React.FormEvent) {
    e.preventDefault();
    const text = comment.trim();
    if (!text) return;
    if (await act("comments", { text })) setComment("");
  }

  async function submitResolve() {
    const trimmed = note.trim();
    if (!trimmed) return;
    if (await act("resolve", { note: trimmed })) {
      setResolveOpen(false);
      setNote("");
    }
  }

  if (loadError && !incident) {
    return (
      <div className="healer-error" role="alert">
        {loadError}
      </div>
    );
  }
  if (!incident) {
    return (
      <p className="healer-card-description" role="status">
        Loading…
      </p>
    );
  }

  return (
    <div className={styles.detail}>
      {loadError && (
        <div className="healer-error" role="alert">
          {loadError}
        </div>
      )}

      <section className={styles.headerCard} aria-label="Incident summary">
        <h2 className={styles.headerTitle}>{incident.title}</h2>
        <div className={styles.badgeRow}>
          <SeverityBadge severity={incident.severity} />
          <IncidentStatusBadge status={incident.status} />
          {incident.auto_recovered && (
            <span className={`${styles.badge} ${styles.auto}`} style={{ marginLeft: 0 }}>
              auto-recovered
            </span>
          )}
        </div>
        <dl className={styles.facts}>
          <div>
            <dt>Application</dt>
            <dd>
              <Link href={`/applications/${incident.application_id}`} className={styles.appLink}>
                {incident.application_name ?? incident.application_id}
              </Link>
            </dd>
          </div>
          <div>
            <dt>Opened</dt>
            <dd>
              <LocalDateTime value={incident.opened_at} />
            </dd>
          </div>
          <div>
            <dt>Acknowledged</dt>
            <dd>
              <LocalDateTime value={incident.acknowledged_at} fallback="Not yet" />
            </dd>
          </div>
          <div>
            <dt>Resolved</dt>
            <dd>
              <LocalDateTime value={incident.resolved_at} fallback="Not yet" />
            </dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{formatDuration(incident.duration_seconds)}</dd>
          </div>
          {incident.resolution && (
            <div>
              <dt>Resolution</dt>
              <dd>{resolutionLabel(incident.resolution)}</dd>
            </div>
          )}
        </dl>
        {incident.summary && <p className={styles.summary}>{incident.summary}</p>}

        {canAct && !resolved && (
          <div className={styles.actions}>
            {incident.status === "open" && (
              <button type="button" disabled={busy} onClick={() => void act("acknowledge")}>
                Acknowledge
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setActionError(null);
                setResolveOpen(true);
              }}
            >
              Resolve…
            </button>
          </div>
        )}
        {actionError && !resolveOpen && (
          <div className="healer-error" role="alert" style={{ marginTop: 12 }}>
            {actionError}
          </div>
        )}
      </section>

      <AiAssistantPanel incidentId={incident.id} />

      <section className={styles.headerCard} aria-label="Timeline">
        <h3 className={styles.sectionTitle}>Timeline</h3>
        {incident.events.length === 0 ? (
          <p className="healer-card-description">No events recorded yet.</p>
        ) : (
          <ol className={styles.timeline}>
            {incident.events.map((event) => {
              const meta = eventMeta(event.event_type);
              const approvalId = approvalIdOf(event);
              return (
                <li
                  key={event.id}
                  className={`${styles.timelineItem} ${isHumanEvent(event.event_type) ? styles.human : ""}`}
                >
                  <span className={`${styles.dot} ${TONE_CLASS[meta.tone]}`} aria-hidden="true">
                    {meta.icon}
                  </span>
                  <div className={styles.eventBody}>
                    <div className={styles.eventHead}>
                      <span className={styles.eventType}>{eventLabel(event.event_type)}</span>
                      <span className={styles.eventActor}>
                        {event.actor_username ?? "Healer (automatic)"}
                      </span>
                      <time className={styles.eventTime} dateTime={event.occurred_at}>
                        {formatRelative(event.occurred_at, now)} ·{" "}
                        <LocalDateTime value={event.occurred_at} />
                      </time>
                    </div>
                    <p className={styles.eventMessage}>{event.message}</p>
                    {approvalId && (
                      <Link href={`/approvals?id=${approvalId}`} className={styles.appLink}>
                        View approval
                      </Link>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {canAct && !resolved && (
          <form className={styles.commentBox} onSubmit={submitComment}>
            <label htmlFor="incident-comment" className="healer-field-label">
              Add a comment
            </label>
            <textarea
              id="incident-comment"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="What did you find or try?"
            />
            <div>
              <button type="submit" disabled={busy || !comment.trim()}>
                Add comment
              </button>
            </div>
          </form>
        )}
      </section>

      {resolveOpen && (
        <ResolveDialog
          note={note}
          setNote={setNote}
          busy={busy}
          error={actionError}
          onCancel={() => setResolveOpen(false)}
          onSubmit={() => void submitResolve()}
        />
      )}
    </div>
  );
}

function ResolveDialog({
  note,
  setNote,
  busy,
  error,
  onCancel,
  onSubmit,
}: {
  note: string;
  setNote: (value: string) => void;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  return (
    <div className="healer-modal-overlay" role="presentation" onClick={onCancel}>
      <div
        className="healer-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="incident-resolve-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
      >
        <h3 id="incident-resolve-title">Resolve this incident?</h3>
        <label className="healer-field">
          Resolution note
          <textarea
            ref={textareaRef}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={4}
            placeholder="What fixed it?"
          />
        </label>
        {error && (
          <div className="healer-error" role="alert">
            {error}
          </div>
        )}
        <div className="healer-modal-actions">
          <button type="button" className="healer-ghost-button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" onClick={onSubmit} disabled={busy || !note.trim()}>
            {busy ? "Resolving…" : "Resolve"}
          </button>
        </div>
      </div>
    </div>
  );
}
