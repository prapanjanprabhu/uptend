import { AuditLogView } from "@/components/AuditLogView";

export default function AuditLogPage() {
  return (
    <div className="healer-wide-page">
      <h1 className="healer-page-title">Audit Log</h1>
      <p className="healer-page-description">
        Every login, deploy, scale, secret change, and administrative action — never a password,
        token, or secret value. Administrators can delete single entries, a selection, a date range,
        or everything.
      </p>
      <AuditLogView />
    </div>
  );
}
