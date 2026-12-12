/** Placeholder shapes shown while data loads. Decorative, so hidden from
 * assistive tech; the surrounding region announces busy state instead. */

export function Skeleton({ size }: { size?: "title" | "block" }) {
  return <span className="uptend-skeleton" data-size={size} aria-hidden="true" />;
}

/** A few lines of text-shaped skeleton. */
export function SkeletonLines({ lines = 3 }: { lines?: number }) {
  return (
    <div className="uptend-skeleton-stack" role="status" aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <span
          key={i}
          className="uptend-skeleton"
          style={{ width: i === lines - 1 ? "60%" : "100%" }}
          aria-hidden="true"
        />
      ))}
    </div>
  );
}

/** Skeleton for a whole dashboard page: header, metric tiles, one wide card. */
export function PageSkeleton() {
  return (
    <div className="uptend-skeleton-stack" role="status" aria-busy="true" aria-label="Loading page">
      <Skeleton size="title" />
      <span className="uptend-skeleton" style={{ width: "min(520px, 80%)" }} aria-hidden="true" />
      <div className="uptend-skeleton-grid" aria-hidden="true">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} size="block" />
        ))}
      </div>
      <Skeleton size="block" />
    </div>
  );
}
