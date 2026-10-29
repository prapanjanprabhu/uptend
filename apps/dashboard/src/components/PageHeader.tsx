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
    <header className="healer-page-header">
      <div className="healer-page-header-text">
        <div className="healer-page-header-title">
          <h1 className="healer-page-title">{title}</h1>
          {chip}
        </div>
        {description && <p className="healer-page-description">{description}</p>}
      </div>
      {actions && <div className="healer-page-header-actions">{actions}</div>}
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
    <div className="healer-stat-strip">
      {stats.map((s) => (
        <div key={s.label} className="healer-stat" data-tone={s.tone}>
          <span className="healer-stat-value">{s.value}</span>
          <span className="healer-stat-label">{s.label}</span>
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
    <div className="healer-empty-state healer-empty-rich">
      <strong>{title}</strong>
      <span>{text}</span>
      {action}
    </div>
  );
}
