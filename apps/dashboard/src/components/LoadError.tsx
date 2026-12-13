/** Shown when data could not be loaded, so a failed request reads as a failure
 * with a way to try again, not as an empty list or a skeleton that never ends. */
export function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="uptend-error" role="alert">
      Could not load {what}.{" "}
      <button type="button" className="uptend-btn-secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
