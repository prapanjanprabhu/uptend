"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import type { DBTableInfo } from "@/lib/types";
import { DataGrid, type DataGridColumn } from "@/components/DataGrid";
import { SkeletonLines } from "@/components/Skeleton";
import { LoadError } from "@/components/LoadError";

export default function DatabaseTablesPage() {
  const [tables, setTables] = useState<DBTableInfo[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  async function load() {
    setLoadFailed(false);
    try {
      const response = await apiFetch("/admin/db/tables");
      if (response.status === 403) {
        setForbidden(true);
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setTables(await response.json());
    } catch {
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const columns = useMemo<DataGridColumn<DBTableInfo>[]>(
    () => [
      {
        key: "name",
        header: "Table",
        value: (t) => t.name,
        render: (t) => <Link href={`/db/${t.name}`}>{t.name}</Link>,
      },
      {
        key: "rows",
        header: "Rows",
        value: (t) => t.row_count,
        render: (t) => t.row_count.toLocaleString("en-US"),
        align: "right",
      },
      { key: "columns", header: "Columns", value: (t) => t.columns.length, align: "right" },
      { key: "edit", header: "Edit", value: (t) => (t.editable ? "yes" : "view only") },
      { key: "delete", header: "Delete", value: (t) => (t.deletable ? "yes" : "no") },
    ],
    [],
  );

  if (forbidden) {
    return (
      <div>
        <h1 className="uptend-page-title">Database</h1>
        <p className="uptend-card-description">
          Database management requires the Administrator role.
        </p>
      </div>
    );
  }

  return (
    <div className="uptend-wide-page">
      <h1 className="uptend-page-title">Database</h1>
      <p className="uptend-page-description">
        Browse, edit and delete rows in any table, including users, deployments, secrets and the
        audit log. Primary keys are never editable, password/credential/token hashes and encrypted
        secret values are always redacted, and every edit and delete is recorded in the audit log.
      </p>

      {tables === null ? (
        loadFailed ? (
          <LoadError what="tables" onRetry={load} />
        ) : (
          <SkeletonLines />
        )
      ) : (
        <DataGrid
          rows={tables}
          columns={columns}
          rowKey={(t) => t.name}
          label="Database tables"
          searchPlaceholder="Search tables…"
          initialPageSize={25}
          exportName="uptend-database-tables"
        />
      )}
    </div>
  );
}
