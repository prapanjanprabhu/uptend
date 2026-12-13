import { cookies } from "next/headers";
import { DeploymentsDataTable } from "@/components/DeploymentsDataTable";
import { EmptyState, PageHeader, StatStrip } from "@/components/PageHeader";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import { formatPct } from "@/lib/reports";
import type { DeploymentSummary } from "@/lib/types";

async function getDeployments(): Promise<DeploymentSummary[] | null> {
  const cookieHeader = cookies().toString();
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}/deployments`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      cache: "no-store",
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

export default async function DeploymentsPage() {
  const deployments = await getDeployments();
  const count = (status: string) => deployments?.filter((d) => d.status === status).length ?? 0;
  const succeeded = count("succeeded");
  const failed = count("failed");
  const inProgress = count("in_progress");
  const finished = succeeded + failed + count("rolled_back");

  return (
    <div>
      <PageHeader
        title="Deployments"
        description="Every deploy, scale, blue-green release switch, and rollback across all applications."
      />

      {deployments === null ? (
        <div className="uptend-error">
          Could not reach the Control Plane — deployment history is unavailable right now.
        </div>
      ) : deployments.length === 0 ? (
        <EmptyState
          title="No deployments yet."
          text="Deploy an application from its page to see its history here."
        />
      ) : (
        <>
          <StatStrip
            stats={[
              { label: "Total", value: deployments.length },
              { label: "Succeeded", value: succeeded, tone: "success" },
              { label: "In progress", value: inProgress, tone: inProgress > 0 ? "warning" : undefined },
              { label: "Failed", value: failed, tone: failed > 0 ? "error" : undefined },
              {
                label: "Success rate",
                value: finished ? formatPct((succeeded / finished) * 100, 0) : "—",
              },
            ]}
          />
          <DeploymentsDataTable deployments={deployments} />
        </>
      )}
    </div>
  );
}
