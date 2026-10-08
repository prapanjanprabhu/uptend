"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { responseError } from "@/lib/incidents";
import { useHasPermission } from "@/components/CurrentUserProvider";
import { LocalDateTime } from "@/components/LocalDateTime";
import styles from "./ai.module.css";

export interface AiAnalysis {
  id: string;
  incident_id: string;
  created_at: string;
  model: string;
  provider: string;
  summary: string;
  likely_causes: { cause: string; confidence: "low" | "medium" | "high"; evidence: string }[];
  recommended_actions: {
    action: "restart" | "rollback" | "scale_up" | "investigate" | "none";
    reason: string;
  }[];
  included_logs: boolean;
  input_tokens: number | null;
  output_tokens: number | null;
}

const ACTION_LABEL: Record<AiAnalysis["recommended_actions"][number]["action"], string> = {
  restart: "Restart the failing instance",
  rollback: "Roll back to the previous release",
  scale_up: "Add one instance",
  investigate: "Investigate",
  none: "No action needed",
};

const PROPOSABLE = new Set(["restart", "rollback", "scale_up"]);
const CONFIDENCE_CLASS = { high: styles.high, medium: styles.medium, low: styles.low } as const;

type Proposal =
  | { state: "sending" }
  | { state: "sent"; approvalId: string }
  | { state: "error"; message: string };

export function AiAssistantPanel({ incidentId }: { incidentId: string }) {
  const canAnalyse = useHasPermission("incidents");
  const isAdmin = useHasPermission("manage_ai");
  const [analyses, setAnalyses] = useState<AiAnalysis[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [notConfigured, setNotConfigured] = useState(false);
  const [proposals, setProposals] = useState<Record<string, Proposal>>({});

  const load = useCallback(async () => {
    try {
      const response = await apiFetch(`/incidents/${incidentId}/ai-analyses`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data: unknown = await response.json();
      setAnalyses(Array.isArray(data) ? (data as AiAnalysis[]) : []);
      setLoadError(null);
    } catch {
      setLoadError("Could not load earlier AI analyses.");
    }
  }, [incidentId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function analyse() {
    setRunning(true);
    setRunError(null);
    setNotConfigured(false);
    try {
      const response = await apiFetch(`/incidents/${incidentId}/ai-analyses`, { method: "POST" });
      if (response.status === 409) {
        setNotConfigured(true);
        return;
      }
      if (!response.ok) {
        setRunError(
          await responseError(response, `The analysis failed (HTTP ${response.status}).`),
        );
        return;
      }
      const created = (await response.json()) as AiAnalysis;
      setAnalyses((current) => [created, ...(current ?? [])]);
    } catch {
      setRunError("Could not reach the Control Plane.");
    } finally {
      setRunning(false);
    }
  }

  async function propose(analysis: AiAnalysis, index: number) {
    const key = `${analysis.id}:${index}`;
    setProposals((p) => ({ ...p, [key]: { state: "sending" } }));
    try {
      const response = await apiFetch(
        `/incidents/${incidentId}/ai-analyses/${analysis.id}/proposals`,
        { method: "POST", body: JSON.stringify({ index }) },
      );
      if (!response.ok) {
        const message = await responseError(response, "Could not request approval.");
        setProposals((p) => ({ ...p, [key]: { state: "error", message } }));
        return;
      }
      const body = (await response.json()) as { approval_id: string };
      setProposals((p) => ({ ...p, [key]: { state: "sent", approvalId: body.approval_id } }));
    } catch {
      setProposals((p) => ({
        ...p,
        [key]: { state: "error", message: "Could not reach the Control Plane." },
      }));
    }
  }

  const latest = analyses?.[0];
  const earlier = analyses?.slice(1) ?? [];

  return (
    <section className={styles.panel} aria-label="AI assistant">
      <h3 className={styles.title}>AI assistant</h3>
      <p className={styles.note}>
        AI suggestions can be wrong. It only sees a redacted snapshot of this incident and cannot
        change anything — every action needs a person&apos;s approval.
      </p>

      {loadError && (
        <p className="healer-error" role="alert" style={{ marginTop: 12 }}>
          {loadError}
        </p>
      )}

      {analyses && analyses.length === 0 && !running && (
        <p className={styles.muted} style={{ marginTop: 12 }}>
          Ask the assistant to read this incident&apos;s timeline, health and recent logs and
          suggest likely causes and next steps.
        </p>
      )}

      {running && (
        <p role="status" className={styles.muted} style={{ marginTop: 12 }}>
          <span className={styles.spinner} aria-hidden="true" />
          Analysing… this can take up to a minute.
        </p>
      )}

      {notConfigured && (
        <p className="healer-error" role="alert" style={{ marginTop: 12 }}>
          The AI assistant is turned off or not set up yet.{" "}
          {isAdmin ? (
            <Link href="/settings/ai" className={styles.link}>
              Configure it in AI settings
            </Link>
          ) : (
            "Ask an administrator to set it up."
          )}
        </p>
      )}

      {runError && (
        <p className="healer-error" role="alert" style={{ marginTop: 12 }}>
          {runError}
        </p>
      )}

      {latest && (
        <AnalysisView
          analysis={latest}
          proposals={proposals}
          canPropose={canAnalyse}
          onPropose={(i) => void propose(latest, i)}
        />
      )}

      {canAnalyse && (
        <div className={styles.row}>
          <button type="button" onClick={() => void analyse()} disabled={running || !analyses}>
            {latest ? "Analyse again" : "Analyse with AI"}
          </button>
        </div>
      )}

      {earlier.length > 0 && (
        <details className={styles.history}>
          <summary>Earlier analyses ({earlier.length})</summary>
          {earlier.map((a) => (
            <div key={a.id} className={styles.historyItem}>
              <div className={styles.muted}>
                <LocalDateTime value={a.created_at} /> · {a.model}
              </div>
              <div>{a.summary}</div>
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function AnalysisView({
  analysis,
  proposals,
  canPropose,
  onPropose,
}: {
  analysis: AiAnalysis;
  proposals: Record<string, Proposal>;
  canPropose: boolean;
  onPropose: (index: number) => void;
}) {
  return (
    <div>
      <p className={styles.summary}>{analysis.summary}</p>

      {analysis.likely_causes.length > 0 && (
        <>
          <h4 className={styles.heading}>Likely causes</h4>
          <ul className={styles.list}>
            {analysis.likely_causes.map((c, i) => (
              <li key={i} className={styles.item}>
                <div className={styles.itemHead}>
                  <span>{c.cause}</span>
                  <span className={`${styles.badge} ${CONFIDENCE_CLASS[c.confidence] ?? ""}`}>
                    {c.confidence} confidence
                  </span>
                </div>
                {c.evidence && <p className={styles.itemText}>Evidence: {c.evidence}</p>}
              </li>
            ))}
          </ul>
        </>
      )}

      {analysis.recommended_actions.length > 0 && (
        <>
          <h4 className={styles.heading}>Recommended actions</h4>
          <ul className={styles.list}>
            {analysis.recommended_actions.map((a, i) => {
              const proposal = proposals[`${analysis.id}:${i}`];
              return (
                <li key={i} className={styles.item}>
                  <div className={styles.itemHead}>
                    <span>{ACTION_LABEL[a.action] ?? a.action}</span>
                  </div>
                  <p className={styles.itemText}>{a.reason}</p>
                  {PROPOSABLE.has(a.action) && canPropose && (
                    <div className={styles.row}>
                      {proposal?.state === "sent" ? (
                        <span className={styles.sent}>
                          Sent for approval —{" "}
                          <Link
                            href={`/approvals?id=${proposal.approvalId}`}
                            className={styles.link}
                          >
                            View request
                          </Link>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onPropose(i)}
                          disabled={proposal?.state === "sending"}
                        >
                          {proposal?.state === "sending" ? "Sending…" : "Request approval"}
                        </button>
                      )}
                    </div>
                  )}
                  {proposal?.state === "error" && (
                    <p className="healer-error" role="alert" style={{ marginTop: 8 }}>
                      {proposal.message}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className={styles.meta}>
        <span>Model: {analysis.model}</span>
        <span>{analysis.included_logs ? "Logs included" : "Logs not included"}</span>
        {analysis.input_tokens !== null && <span>{analysis.input_tokens} input tokens</span>}
        {analysis.output_tokens !== null && <span>{analysis.output_tokens} output tokens</span>}
        <span>
          <LocalDateTime value={analysis.created_at} />
        </span>
      </div>
    </div>
  );
}
