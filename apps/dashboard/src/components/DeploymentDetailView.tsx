"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { CopyButton } from "@/components/CopyButton";
import { DeploymentStatusPill } from "@/components/DeploymentStatusPill";
import { DeploymentTimeline } from "@/components/DeploymentTimeline";
import { LocalDateTime } from "@/components/LocalDateTime";
import {
  INSTANCE_TONE,
  TERMINAL_STATUSES,
  formatDuration,
  kindLabel,
  startedAt,
  stepLabel,
  stepMs,
  totalMs,
} from "@/components/deploymentFormat";
import styles from "@/components/deployment.module.css";
import type { DeploymentDetail, DeploymentLogEntry, DeploymentStep } from "@/lib/types";

type LogFilter = "all" | "problems";

function isProblem(entry: DeploymentLogEntry): boolean {
  return entry.level === "error" || entry.level === "warning";
}

function shortId(id: string): string {
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/** The Deployment page's client half: polls every 2 seconds while the deployment
 * is still running, then shows its summary, steps, instances, details and log.
 */
export function DeploymentDetailView({
  initialDetail,
  applicationName,
}: {
  initialDetail: DeploymentDetail;
  applicationName?: string | null;
}) {
  const [detail, setDetail] = useState(initialDetail);
  const [now, setNow] = useState<number | null>(null);
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const logRef = useRef<HTMLDivElement | null>(null);
  const live = !TERMINAL_STATUSES.has(detail.status);

  useEffect(() => {
    if (!live) return;
    const poll = setInterval(async () => {
      const response = await apiFetch(`/deployments/${initialDetail.id}`);
      if (!response.ok) return;
      setDetail((await response.json()) as DeploymentDetail);
    }, 2000);
    return () => clearInterval(poll);
  }, [initialDetail.id, live]);

  // A clock for the running step and the total time; it starts after the first
  // render so the server and the browser draw the same thing.
  useEffect(() => {
    setNow(Date.now());
    if (!live) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [live]);

  // While the log is still growing, keep its newest line in view.
  useEffect(() => {
    if (live && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [live, detail.logs.length]);

  const stepTimes = useMemo(
    () => detail.steps.map((step) => ({ step, ms: stepMs(step, now) })),
    [detail.steps, now],
  );
  const timed = stepTimes.filter((t): t is { step: DeploymentStep; ms: number } => t.ms !== null);
  const slowest = [...timed].sort((a, b) => b.ms - a.ms).slice(0, 3);
  const finishedSteps = detail.steps.filter(
    (s) => s.status === "succeeded" || s.status === "skipped",
  ).length;
  const numbered = detail.logs.map((entry, index) => ({ entry, line: index + 1 }));
  const problems = numbered.filter(({ entry }) => isProblem(entry));
  const shownLogs = logFilter === "problems" ? problems : numbered;
  const logText = detail.logs.map((l) => `[${l.level}] ${l.message}`).join("\n");

  return (
    <div className={styles.page} aria-live="polite">
      <section className={styles.card} aria-label="Summary">
        <div className={styles.summaryTop}>
          <DeploymentStatusPill status={detail.status} />
          <div className={styles.summaryTags}>
            <span className={styles.tag}>{kindLabel(detail.kind)}</span>
            <span className={styles.tag}>
              Release <strong>{detail.release_version}</strong>
            </span>
            {applicationName && (
              <span className={styles.tag}>
                App <strong>{applicationName}</strong>
              </span>
            )}
          </div>
          {live && (
            <span className={styles.live}>
              <span className={styles.liveDot} aria-hidden="true" /> Live, updating
            </span>
          )}
        </div>

        <div className={styles.stats}>
          <div className={styles.stat}>
            <div className={styles.statLabel}>Started</div>
            <div className={`${styles.statValue} ${styles.statValueSmall}`}>
              <LocalDateTime value={startedAt(detail)} />
            </div>
          </div>
          <div className={styles.stat}>
            <div className={styles.statLabel}>{live ? "Running for" : "Total time"}</div>
            <div className={styles.statValue}>{formatDuration(totalMs(detail, now))}</div>
          </div>
          <div className={styles.stat}>
            <div className={styles.statLabel}>Steps done</div>
            <div className={styles.statValue}>
              {finishedSteps} / {detail.steps.length}
            </div>
          </div>
          <div className={styles.stat}>
            <div className={styles.statLabel}>Instances</div>
            <div className={styles.statValue}>{detail.instances.length}</div>
          </div>
        </div>

        {detail.failure_reason && (
          <div className={styles.failure} role="alert">
            <span className={styles.failureIcon} aria-hidden="true">
              ✕
            </span>
            <div>
              <div className={styles.failureTitle}>Why it failed</div>
              <div className={styles.failureText}>{detail.failure_reason}</div>
              {detail.logs.length > 0 && (
                <a href="#deployment-log" style={{ fontSize: 13 }}>
                  See the full log
                </a>
              )}
            </div>
          </div>
        )}

        {timed.length > 0 && (
          <>
            <div className={styles.barTrack} role="img" aria-label="Time spent in each step">
              {timed.map(({ step, ms }, index) => (
                <span
                  key={`${step.name}-${index}`}
                  className={`${styles.barSegment} ${styles[`fill-${step.status}`] ?? ""}`}
                  style={{ flexGrow: Math.max(ms, 1) }}
                  title={`${stepLabel(step.name)}: ${formatDuration(ms)}`}
                />
              ))}
            </div>
            {slowest.length > 0 && (
              <div className={styles.slowest}>
                <span>Slowest steps:</span>
                {slowest.map(({ step, ms }, index) => (
                  <span key={`${step.name}-${index}`}>
                    <strong>{stepLabel(step.name)}</strong> {formatDuration(ms)}
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <div className={styles.grid}>
        <section className={styles.card} aria-labelledby="deployment-steps">
          <div className={styles.cardHead}>
            <h2 id="deployment-steps" className={styles.cardTitle}>
              Steps
            </h2>
            <span className={styles.cardMeta}>
              {detail.steps.length} step{detail.steps.length === 1 ? "" : "s"}
            </span>
          </div>
          <DeploymentTimeline detail={detail} showSummary={false} now={now} />
        </section>

        <div className={styles.aside}>
          <section className={styles.card} aria-labelledby="deployment-instances">
            <div className={styles.cardHead}>
              <h2 id="deployment-instances" className={styles.cardTitle}>
                Instances
              </h2>
              <span className={styles.cardMeta}>{detail.instances.length}</span>
            </div>
            {detail.instances.length === 0 ? (
              <p className={styles.empty}>This deployment did not start or change any instance.</p>
            ) : (
              <ul className={styles.instances}>
                {detail.instances.map((instance) => (
                  <li key={instance.id} className={styles.instance}>
                    <div className={styles.instanceMain}>
                      <div className={styles.instancePort}>Port {instance.port}</div>
                      <div className={styles.instanceService} title={instance.service_name ?? ""}>
                        {instance.service_name ?? "no service name"}
                      </div>
                      <Link
                        href={`/servers/${instance.server_id}`}
                        className={styles.cardMeta}
                        title={instance.server_id}
                      >
                        Server {shortId(instance.server_id)}
                      </Link>
                    </div>
                    <span
                      className={`${styles.pill} ${styles.pillSmall} ${
                        styles[`tone-${INSTANCE_TONE[instance.status] ?? "muted"}`]
                      }`}
                    >
                      {instance.status}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.card} aria-labelledby="deployment-details">
            <div className={styles.cardHead}>
              <h2 id="deployment-details" className={styles.cardTitle}>
                Details
              </h2>
            </div>
            <dl className={styles.facts}>
              <dt>Deployment</dt>
              <dd>
                <span className={styles.mono} title={detail.id}>
                  {shortId(detail.id)}
                </span>
                <CopyButton text={detail.id} label="Copy ID" />
              </dd>
              <dt>Application</dt>
              <dd>
                <Link href={`/applications/${detail.application_id}`}>
                  {applicationName ?? shortId(detail.application_id)}
                </Link>
              </dd>
              <dt>Release</dt>
              <dd>
                {detail.release_version}
                {detail.release_id && (
                  <span className={styles.mono} title={detail.release_id}>
                    ({shortId(detail.release_id)})
                  </span>
                )}
              </dd>
              <dt>Kind</dt>
              <dd>{kindLabel(detail.kind)}</dd>
              <dt>Created</dt>
              <dd>
                <LocalDateTime value={detail.created_at} />
              </dd>
              <dt>Last update</dt>
              <dd>
                <LocalDateTime value={detail.updated_at} />
              </dd>
            </dl>
          </section>
        </div>
      </div>

      <section id="deployment-log" className={styles.card} aria-labelledby="deployment-log-title">
        <div className={styles.cardHead}>
          <h2 id="deployment-log-title" className={styles.cardTitle}>
            Log
          </h2>
          <div className={styles.logTools}>
            <div className="uptend-segmented" role="group" aria-label="Which log lines to show">
              <button
                type="button"
                data-active={logFilter === "all" ? "" : undefined}
                aria-pressed={logFilter === "all"}
                onClick={() => setLogFilter("all")}
              >
                All ({detail.logs.length})
              </button>
              <button
                type="button"
                data-active={logFilter === "problems" ? "" : undefined}
                aria-pressed={logFilter === "problems"}
                onClick={() => setLogFilter("problems")}
              >
                Errors and warnings ({problems.length})
              </button>
            </div>
            {detail.logs.length > 0 && <CopyButton text={logText} label="Copy log" />}
          </div>
        </div>
        <div ref={logRef} className={styles.log} tabIndex={0} aria-label="Deployment log">
          {shownLogs.length === 0 ? (
            <div className={styles.logEmpty}>
              {detail.logs.length === 0
                ? live
                  ? "Waiting for the Agent's first log line…"
                  : "The Agent sent no log lines for this deployment."
                : "No errors or warnings."}
            </div>
          ) : (
            shownLogs.map(({ entry, line }) => (
              <div
                key={line}
                className={`${styles.logLine} ${
                  entry.level === "error"
                    ? styles.logError
                    : entry.level === "warning"
                      ? styles.logWarning
                      : ""
                }`}
              >
                <span className={styles.logNo}>{line}</span>
                <span className={styles.logLevel}>{entry.level}</span>
                <span className={styles.logMessage}>{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
