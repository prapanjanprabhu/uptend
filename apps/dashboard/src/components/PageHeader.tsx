import type { ReactNode } from "react";

/** Standard page heading: title, description, an optional status chip beside
 * the title, and a right-aligned action area (primary buttons). */
export function PageHeader({
  title,
  description,
  chip,
  actions,
}: {
  title: string;
  description?: ReactNode;
  chip?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="uptend-page-header">
      <div className="uptend-page-header-text">
        <div className="uptend-page-header-title">
          <h1 className="uptend-page-title">{title}</h1>
          {chip}
        </div>
        {description && <p className="uptend-page-description">{description}</p>}
      </div>
      {actions && <div className="uptend-page-header-actions">{actions}</div>}
    </header>
  );
}

/** A compact row of headline numbers shown above a list. */
export function StatStrip({
  stats,
}: {
  stats: { label: string; value: string | number; tone?: "success" | "warning" | "error" }[];
}) {
  return (
    <div className="uptend-stat-strip">
      {stats.map((s) => (
        <div key={s.label} className="uptend-stat" data-tone={s.tone}>
          <span className="uptend-stat-value">{s.value}</span>
          <span className="uptend-stat-label">{s.label}</span>
        </div>
      ))}
    </div>
  );
}

/** Friendly empty state with an optional call to action. */
export function EmptyState({
  title,
  text,
  action,
}: {
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="uptend-empty-state uptend-empty-rich">
      <strong>{title}</strong>
      <span>{text}</span>
      {action}
    </div>
  );
}
