import { ReportsView } from "@/components/ReportsView";

export default function ReportsPage() {
  return (
    <div className="uptend-wide-page">
      <h1 className="uptend-page-title">Reports</h1>
      <p className="uptend-page-description">Uptime, deployments, capacity and cost.</p>
      <ReportsView />
    </div>
  );
}
