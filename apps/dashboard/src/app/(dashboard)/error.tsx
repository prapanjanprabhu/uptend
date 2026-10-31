"use client";

// A page failed while rendering. Offer a retry rather than a blank screen.
export default function DashboardError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="healer-state" role="alert">
      <span className="healer-state-code">Something went wrong</span>
      <h1>This page could not load</h1>
      <p>The Control Plane may be unreachable. Check your connection and try again.</p>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </div>
  );
}
