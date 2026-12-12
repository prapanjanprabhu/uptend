/** The six semantic health states from the design spec: Healthy, Degraded,
 * Healing (auto-remediation in progress), Failed, Paused, Unknown. Violet
 * "healing" is deliberately outside the red/amber/green traffic-light set,
 * and only it animates — everything else stays static so real change is
 * noticeable. Color is never the only signal: every state also carries an
 * icon glyph and a label.
 */
export type HealthState = "healthy" | "degraded" | "healing" | "failed" | "paused" | "unknown";

const STATE_META: Record<HealthState, { label: string; icon: string; className: string }> = {
  healthy: { label: "Healthy", icon: "✓", className: "uptend-badge-healthy" },
  degraded: { label: "Degraded", icon: "▲", className: "uptend-badge-degraded" },
  healing: { label: "Healing", icon: "⟳", className: "uptend-badge-healing" },
  failed: { label: "Failed", icon: "✕", className: "uptend-badge-failed" },
  paused: { label: "Paused", icon: "⏸", className: "uptend-badge-paused" },
  unknown: { label: "Unknown", icon: "●", className: "uptend-badge-unknown" },
};

export function StatusBadge({ state, label }: { state: HealthState; label?: string }) {
  const meta = STATE_META[state];
  return (
    <span
      className={`uptend-badge uptend-status-badge ${meta.className}`}
      style={{ marginBottom: 0 }}
    >
      <span className="uptend-status-icon" aria-hidden="true">
        {meta.icon}
      </span>
      {label ?? meta.label}
    </span>
  );
}
