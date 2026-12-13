import { cookies } from "next/headers";
import { DeploymentsDataTable } from "@/components/DeploymentsDataTable";
import { EmptyState, PageHeader, StatStrip } from "@/components/PageHeader";
import { CONTROL_PLANE_INTERNAL_URL } from "@/lib/config";
import { formatPct } from "@/lib/reports";
import type { DeploymentStats, DeploymentSummary } from "@/lib/types";

async function getJson<T>(path: string): Promise<T | null> {
  const cookieHeader = cookies().toString();
  try {
    const response = await fetch(`${CONTROL_PLANE_INTERNAL_URL}${path}`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      cache: "no-store",
    });
    if (!response.ok) return null;
    return response.json();
  } catch {
    return null;
  }
}

/** Counts from the list itself: only used if the stats endpoint is unavailable. */
function statsFromList(deployments: DeploymentSummary[]): DeploymentStats {
  const by_status: Record<string, number> = {};
  for (const d of deployments) by_status[d.status] = (by_status[d.status] ?? 0) + 1;
  return { total: deployments.length, by_status };
}

const number = (n: number) => n.toLocaleString("en-US");

export default async function DeploymentsPage() {
  // The list holds only the newest deployments; the totals cover all of them.
  const [deployments, serverStats] = await Promise.all([
    getJson<DeploymentSummary[]>("/deployments"),
    getJson<DeploymentStats>("/deployments/stats"),
  ]);
  const stats = serverStats ?? (deployments ? statsFromList(deployments) : null);
  const count = (status: string) => stats?.by_status[status] ?? 0;
  const succeeded = count("succeeded");
  const failed = count("failed");
  const inProgress = count("in_progress");
  const finished = succeeded + failed + count("rolled_back");
  const total = stats?.total ?? 0;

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
              { label: "Total", value: number(total) },
              { label: "Succeeded", value: number(succeeded), tone: "success" },
              {
                label: "In progress",
                value: number(inProgress),
                tone: inProgress > 0 ? "warning" : undefined,
              },
              { label: "Failed", value: number(failed), tone: failed > 0 ? "error" : undefined },
              {
                label: "Success rate",
                value: finished ? formatPct((succeeded / finished) * 100, 0) : "—",
              },
            ]}
          />
          {total > deployments.length && (
            <p className="uptend-card-description">
              Showing the latest {number(deployments.length)} of {number(total)} deployments.
            </p>
          )}
          <DeploymentsDataTable deployments={deployments} />
        </>
      )}
    </div>
  );
}
