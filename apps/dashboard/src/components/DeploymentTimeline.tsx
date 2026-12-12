"use client";

import { LocalDateTime } from "@/components/LocalDateTime";
import type { DeploymentDetail } from "@/lib/types";

function durationLabel(started: string | null, finished: string | null): string {
  if (!started || !finished) return "";
  const ms = new Date(finished).getTime() - new Date(started).getTime();
  if (ms < 0) return "";
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

const STEP_CLASS: Record<string, string> = {
  succeeded: "uptend-issue-success",
  failed: "uptend-issue-error",
  skipped: "uptend-issue-warning",
};

/** A chronological view of one deployment's steps — used for a plain deploy,
 * a scale operation, or a blue-green release switch/rollback (Phase 11's
 * "deployment timeline"). `detail.kind` and `detail.failure_reason` (both
 * added in Phase 11) label what happened and why, if it didn't succeed.
 */
export function DeploymentTimeline({ detail }: { detail: DeploymentDetail }) {
  return (
    <div>
      <p className="uptend-card-description">
        <span className="uptend-badge">{detail.kind}</span> — status:{" "}
        <strong>{detail.status}</strong>
      </p>
      {detail.failure_reason && (
        <div className="uptend-error" style={{ marginTop: 8 }}>
          {detail.failure_reason}
        </div>
      )}
      <ol style={{ listStyle: "none", padding: 0, marginTop: 12 }}>
        {detail.steps.map((step, index) => (
          <li
            key={index}
            className={`uptend-issue ${STEP_CLASS[step.status] ?? "uptend-issue-info"}`}
            style={{ display: "flex", justifyContent: "space-between", gap: 12 }}
          >
            <span>
              <span className="uptend-issue-field">{step.name}</span>
              {step.status}
            </span>
            <span style={{ color: "var(--uptend-text-secondary)", flexShrink: 0 }}>
              <LocalDateTime value={step.started_at} mode="time" />
              {durationLabel(step.started_at, step.finished_at) &&
                ` (${durationLabel(step.started_at, step.finished_at)})`}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
