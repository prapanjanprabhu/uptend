"use client";

import { LocalDateTime } from "@/components/LocalDateTime";
import { DeploymentStatusPill } from "@/components/DeploymentStatusPill";
import {
  STEP_ICON,
  formatDuration,
  kindLabel,
  stepLabel,
  stepMs,
} from "@/components/deploymentFormat";
import styles from "@/components/deployment.module.css";
import type { DeploymentDetail } from "@/lib/types";

const STEP_STATE_CLASS: Partial<Record<string, string>> = {
  failed: styles.stepFailed,
  pending: styles.stepPending,
};

/** One deployment's steps in order: a deploy, a scale, or a blue-green switch or
 * rollback. Each step shows its state, when it started, how long it took, and a
 * small bar comparing that time with the slowest step.
 *
 * With `showSummary` (the default) it also shows the status, kind and failure
 * reason, for places like the release panel that have no summary of their own.
 */
export function DeploymentTimeline({
  detail,
  showSummary = true,
  now = null,
}: {
  detail: DeploymentDetail;
  showSummary?: boolean;
  now?: number | null;
}) {
  const durations = detail.steps.map((step) => stepMs(step, now));
  const longest = Math.max(1, ...durations.map((ms) => ms ?? 0));

  return (
    <div>
      {showSummary && (
        <>
          <div className={styles.compactSummary}>
            <DeploymentStatusPill status={detail.status} small />
            <span className={styles.tag}>{kindLabel(detail.kind)}</span>
          </div>
          {detail.failure_reason && (
            <div className="uptend-error" style={{ marginBottom: 8 }}>
              {detail.failure_reason}
            </div>
          )}
        </>
      )}
      {detail.steps.length === 0 ? (
        <p className={styles.empty}>No steps have been reported yet.</p>
      ) : (
        <ol className={styles.steps}>
          {detail.steps.map((step, index) => {
            const ms = durations[index] ?? null;
            const percent = ms === null ? 0 : Math.max(2, (ms / longest) * 100);
            return (
              <li
                key={`${step.name}-${index}`}
                className={`${styles.step} ${STEP_STATE_CLASS[step.status] ?? ""}`}
              >
                <span
                  className={`${styles.stepDot} ${styles[`dot-${step.status}`] ?? ""}`}
                  aria-hidden="true"
                >
                  <span className={step.status === "running" ? styles.spin : undefined}>
                    {STEP_ICON[step.status] || index + 1}
                  </span>
                </span>
                <div className={styles.stepBody}>
                  <div className={styles.stepName}>{stepLabel(step.name)}</div>
                  <div className={styles.stepSub}>
                    <span className={styles.stepKey}>{step.name}</span>
                    <span>{step.status}</span>
                    {step.started_at && (
                      <span>
                        started <LocalDateTime value={step.started_at} mode="time" />
                      </span>
                    )}
                  </div>
                  {ms !== null && (
                    <div className={styles.stepMeter} aria-hidden="true">
                      <div
                        className={`${styles.stepMeterFill} ${styles[`fill-${step.status}`] ?? ""}`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  )}
                </div>
                <span
                  className={`${styles.stepTime} ${ms !== null && ms === longest ? styles.stepTimeStrong : ""}`}
                >
                  {ms === null ? "" : formatDuration(ms)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
