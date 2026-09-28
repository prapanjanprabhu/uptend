/** The six semantic health states from the design spec: Healthy, Degraded,
 * Healing (auto-remediation in progress), Failed, Paused, Unknown. Violet
 * "healing" is deliberately outside the red/amber/green traffic-light set,
 * and only it animates — everything else stays static so real change is
 * noticeable. Color is never the only signal: every state also carries an
 * icon glyph and a label.
 */
export type HealthState = "healthy" | "degraded" | "healing" | "failed" | "paused" | "unknown";

const STATE_META: Record<HealthState, { label: string; icon: string; className: string }> = {
  healthy: { label: "Healthy", icon: "✓", className: "healer-badge-healthy" },
  degraded: { label: "Degraded", icon: "▲", className: "healer-badge-degraded" },
  healing: { label: "Healing", icon: "⟳", className: "healer-badge-healing" },
  failed: { label: "Failed", icon: "✕", className: "healer-badge-failed" },
  paused: { label: "Paused", icon: "⏸", className: "healer-badge-paused" },
  unknown: { label: "Unknown", icon: "●", className: "healer-badge-unknown" },
};

export function StatusBadge({ state, label }: { state: HealthState; label?: string }) {
  const meta = STATE_META[state];
  return (
    <span
      className={`healer-badge healer-status-badge ${meta.className}`}
      style={{ marginBottom: 0 }}
    >
      <span className="healer-status-icon" aria-hidden="true">
        {meta.icon}
      </span>
      {label ?? meta.label}
    </span>
  );
}
