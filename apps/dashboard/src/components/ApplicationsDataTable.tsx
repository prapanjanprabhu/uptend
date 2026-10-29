"use client";

import Link from "next/link";
import { DataGrid, type DataGridColumn } from "@/components/DataGrid";
import type { Application } from "@/lib/types";

const ports = (a: Application) =>
  a.port_range_start && a.port_range_end ? `${a.port_range_start}–${a.port_range_end}` : "—";

const COLUMNS: DataGridColumn<Application>[] = [
  {
    key: "name",
    header: "Name",
    value: (a) => a.name,
    render: (a) => <Link href={`/applications/${a.id}`}>{a.name}</Link>,
  },
  { key: "adapter", header: "Adapter", value: (a) => a.adapter_type },
  { key: "domain", header: "Domain", value: (a) => a.config.domain?.hostname ?? "—" },
  { key: "ports", header: "Ports", value: ports },
  {
    key: "replicas",
    header: "Instances",
    align: "right",
    value: (a) => a.desired_replicas,
    render: (a) => `${a.desired_replicas} (${a.min_replicas}–${a.max_replicas})`,
  },
];

export function ApplicationsDataTable({ applications }: { applications: Application[] }) {
  return (
    <DataGrid
      rows={applications}
      columns={COLUMNS}
      rowKey={(a) => a.id}
      label="Applications"
      searchPlaceholder="Search applications…"
      exportName="applications"
      emptyText="No applications match your search"
    />
  );
}
