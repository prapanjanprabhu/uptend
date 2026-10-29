"use client";

import Link from "next/link";
import { DataGrid, type DataGridColumn } from "@/components/DataGrid";
import type { Application } from "@/lib/types";

const COLUMNS: DataGridColumn<Application>[] = [
  {
    key: "app",
    header: "Application",
    value: (a) => a.name,
    render: (a) => <Link href={`/applications/${a.id}`}>{a.name}</Link>,
  },
  { key: "host", header: "Hostname", value: (a) => a.config.domain?.hostname ?? "" },
  {
    key: "cert",
    header: "Certificate path",
    value: (a) => a.config.domain?.cert_path ?? "—",
    render: (a) => <code>{a.config.domain?.cert_path ?? "—"}</code>,
  },
  {
    key: "key",
    header: "Key path",
    value: (a) => a.config.domain?.key_path ?? "—",
    render: (a) => <code>{a.config.domain?.key_path ?? "—"}</code>,
  },
];

export function CertificatesDataTable({ applications }: { applications: Application[] }) {
  return (
    <DataGrid
      rows={applications}
      columns={COLUMNS}
      rowKey={(a) => a.id}
      label="Certificates"
      searchPlaceholder="Search certificates…"
      exportName="certificates"
      emptyText="No certificates match your search"
    />
  );
}
