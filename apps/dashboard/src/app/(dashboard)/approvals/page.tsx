import { ApprovalsView } from "@/components/ApprovalsView";

export default function ApprovalsPage() {
  return (
    <div className="healer-wide-page">
      <h1 className="healer-page-title">Approvals</h1>
      <p className="healer-page-description">
        Deploys, releases, rollbacks, scaling and instance restarts or stops can be held until
        someone approves them. Requests proposed by automatic recovery or the AI assistant also
        appear here.
      </p>
      <ApprovalsView />
    </div>
  );
}
