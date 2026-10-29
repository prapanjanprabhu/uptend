"use client";

import Link from "next/link";
import { EyeOpenIcon } from "@radix-ui/react-icons";
import { DataGrid, type DataGridColumn } from "@/components/DataGrid";
import { LocalDateTime } from "@/components/LocalDateTime";
import { StatusBadge, type HealthState } from "@/components/StatusBadge";
import type { DeploymentSummary } from "@/lib/types";

const STATE: Record<string, HealthState> = {
  succeeded: "healthy",
  failed: "failed",
  in_progress: "healing",
  rolled_back: "degraded",
};

const COLUMNS: DataGridColumn<DeploymentSummary>[] = [
  { key: "app", header: "Application", value: (d) => d.application_name },
  { key: "kind", header: "Kind", value: (d) => d.kind },
  { key: "release", header: "Release", value: (d) => d.release_version ?? "—" },
  {
    key: "status",
    header: "Status",
    value: (d) => d.status,
    render: (d) => <StatusBadge state={STATE[d.status] ?? "unknown"} label={d.status} />,
  },
  {
    key: "started",
    header: "Started",
    value: (d) => d.created_at,
    render: (d) => <LocalDateTime value={d.created_at} />,
  },
  {
    key: "view",
    header: "",
    sortable: false,
    value: () => "",
    render: (d) => (
      <Link href={`/deployments/${d.id}`} className="healer-btn-secondary">
        <EyeOpenIcon width={14} height={14} />
        View
      </Link>
    ),
  },
];

export function DeploymentsDataTable({ deployments }: { deployments: DeploymentSummary[] }) {
  return (
    <DataGrid
      rows={deployments}
      columns={COLUMNS}
      rowKey={(d) => d.id}
      label="Deployments"
      searchPlaceholder="Search deployments…"
      exportName="deployments"
      emptyText="No deployments match your search"
    />
  );
}
