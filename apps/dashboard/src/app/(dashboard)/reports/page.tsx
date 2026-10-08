import { ReportsView } from "@/components/ReportsView";

export default function ReportsPage() {
  return (
    <div className="healer-wide-page">
      <h1 className="healer-page-title">Reports</h1>
      <p className="healer-page-description">Uptime, incidents, deployments, capacity and cost.</p>
      <ReportsView />
    </div>
  );
}
