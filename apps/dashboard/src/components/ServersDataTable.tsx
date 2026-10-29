"use client";

import Link from "next/link";
import { DataGrid, type DataGridColumn } from "@/components/DataGrid";
import { LocalDateTime } from "@/components/LocalDateTime";
import type { Server } from "@/lib/types";

const COLUMNS: DataGridColumn<Server>[] = [
  {
    key: "name",
    header: "Name",
    value: (s) => s.name,
    render: (s) => <Link href={`/servers/${s.id}`}>{s.name}</Link>,
  },
  { key: "hostname", header: "Hostname", value: (s) => s.hostname },
  { key: "os", header: "OS", value: (s) => s.os },
  {
    key: "connection",
    header: "Connection",
    value: (s) => (s.online ? "Online" : "Offline"),
    render: (s) => (
      <span className={`healer-badge ${s.online ? "healer-badge-ok" : "healer-badge-off"}`}>
        {s.online ? "Online" : "Offline"}
      </span>
    ),
  },
  { key: "agent", header: "Agent version", value: (s) => s.agent_version ?? "—" },
  {
    key: "seen",
    header: "Last seen",
    value: (s) => s.last_seen_at ?? "",
    render: (s) => <LocalDateTime value={s.last_seen_at} fallback="never" />,
  },
];

export function ServersDataTable({ servers }: { servers: Server[] }) {
  return (
    <DataGrid
      rows={servers}
      columns={COLUMNS}
      rowKey={(s) => s.id}
      label="Servers"
      searchPlaceholder="Search servers…"
      exportName="servers"
      emptyText="No servers match your search"
    />
  );
}
