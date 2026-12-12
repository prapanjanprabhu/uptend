"use client";

import { type ReactNode, useEffect, useMemo, useState } from "react";
import { pageWindow } from "@/lib/pagination";

export interface DataGridColumn<T> {
  key: string;
  header: string;
  /** What the cell shows. Defaults to the plain `value`. */
  render?: (row: T) => ReactNode;
  /** Plain value used for sorting, searching and CSV export. */
  value: (row: T) => string | number | boolean | null | undefined;
  /** Sortable by default; set false to turn sorting off for a column. */
  sortable?: boolean;
  align?: "left" | "right";
}

const PAGE_SIZES = [10, 25, 50, 100, 0]; // 0 = show all

function csvEscape(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Client-side data table with the DataTables feature set: page-length
 * selector, live search across every column, click-to-sort headers (numbers
 * sort numerically), numbered pagination, "Showing x to y of z" info line and
 * CSV export. Built as a React component (the jQuery plugin fights React's
 * rendering) and styled with the shared `.uptend-dt-*` classes.
 */
export function DataGrid<T>({
  rows,
  columns,
  rowKey,
  label,
  searchPlaceholder = "Search…",
  initialPageSize = 25,
  exportName = "export",
  emptyText = "No entries",
  selection,
  toolbarExtra,
}: {
  rows: T[];
  columns: DataGridColumn<T>[];
  rowKey: (row: T) => string;
  /** Accessible name of the table, also used in the search label. */
  label: string;
  searchPlaceholder?: string;
  initialPageSize?: number;
  exportName?: string;
  emptyText?: string;
  /** Adds a checkbox column; the selection survives paging, search and sorting. */
  selection?: { selected: Set<string>; onChange: (next: Set<string>) => void };
  /** Extra controls rendered next to Export CSV (e.g. bulk actions). */
  toolbarExtra?: ReactNode;
}) {
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((row) =>
      columns.some((c) =>
        String(c.value(row) ?? "")
          .toLowerCase()
          .includes(needle),
      ),
    );
  }, [rows, columns, search]);

  const sorted = useMemo(() => {
    const column = columns.find((c) => c.key === sortKey);
    if (!column) return filtered;
    const direction = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      const av = column.value(a);
      const bv = column.value(b);
      if (typeof av === "number" && typeof bv === "number") return (av - bv) * direction;
      return (
        String(av ?? "").localeCompare(String(bv ?? ""), undefined, {
          numeric: true,
          sensitivity: "base",
        }) * direction
      );
    });
  }, [filtered, columns, sortKey, sortDir]);

  const total = sorted.length;
  const effectiveSize = pageSize === 0 ? Math.max(total, 1) : pageSize;
  const totalPages = Math.max(1, Math.ceil(total / effectiveSize));
  const currentPage = Math.min(page, totalPages);

  // Back to page 1 whenever what is shown changes.
  useEffect(() => setPage(1), [search, pageSize, sortKey, sortDir, rows]);

  const start = (currentPage - 1) * effectiveSize;
  const visible = sorted.slice(start, start + effectiveSize);
  const rangeStart = total === 0 ? 0 : start + 1;
  const rangeEnd = Math.min(start + effectiveSize, total);

  const visibleKeys = visible.map(rowKey);
  const allVisibleSelected =
    selection !== undefined &&
    visibleKeys.length > 0 &&
    visibleKeys.every((key) => selection.selected.has(key));
  const someVisibleSelected =
    selection !== undefined && visibleKeys.some((key) => selection.selected.has(key));

  function toggleRow(key: string) {
    if (!selection) return;
    const next = new Set(selection.selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selection.onChange(next);
  }

  function togglePage() {
    if (!selection) return;
    const next = new Set(selection.selected);
    for (const key of visibleKeys) {
      if (allVisibleSelected) next.delete(key);
      else next.add(key);
    }
    selection.onChange(next);
  }

  function selectAllFiltered() {
    if (!selection) return;
    selection.onChange(new Set([...selection.selected, ...sorted.map(rowKey)]));
  }

  function toggleSort(key: string) {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function exportCsv() {
    const lines = [
      columns.map((c) => csvEscape(c.header)).join(","),
      ...sorted.map((row) => columns.map((c) => csvEscape(c.value(row))).join(",")),
    ];
    const blob = new Blob([lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${exportName}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="uptend-dt-toolbar">
        <label className="uptend-dt-length">
          Show
          <select
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            aria-label="Entries per page"
          >
            {PAGE_SIZES.map((n) => (
              <option key={n} value={n}>
                {n === 0 ? "All" : n}
              </option>
            ))}
          </select>
          entries
        </label>
        <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
          {toolbarExtra}
          <button type="button" className="uptend-ghost-button" onClick={exportCsv}>
            Export CSV
          </button>
          <label className="uptend-dt-search">
            Search
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={`Search ${label}`}
            />
          </label>
        </div>
      </div>

      {selection && selection.selected.size > 0 && (
        <div className="uptend-dt-selection" role="status">
          <strong>{selection.selected.size}</strong> selected
          {sorted.length > visibleKeys.length && selection.selected.size < sorted.length && (
            <button type="button" onClick={selectAllFiltered}>
              Select all {sorted.length}
              {search ? " matching" : ""}
            </button>
          )}
          <button type="button" onClick={() => selection.onChange(new Set())}>
            Clear selection
          </button>
        </div>
      )}

      <div className="uptend-dt-wrap">
        <table aria-label={label}>
          <thead>
            <tr>
              {selection && (
                <th style={{ width: 36 }}>
                  <input
                    type="checkbox"
                    aria-label="Select all rows on this page"
                    checked={allVisibleSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = !allVisibleSelected && someVisibleSelected;
                    }}
                    onChange={togglePage}
                  />
                </th>
              )}
              {columns.map((c) => {
                const sortable = c.sortable !== false;
                const active = sortKey === c.key;
                return (
                  <th
                    key={c.key}
                    className={sortable ? "uptend-dt-sortable" : undefined}
                    style={c.align === "right" ? { textAlign: "right" } : undefined}
                    onClick={sortable ? () => toggleSort(c.key) : undefined}
                    aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                  >
                    {c.header}
                    {sortable && (
                      <span className="uptend-dt-sort-arrow" data-active={active}>
                        {active ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
                      </span>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length + (selection ? 1 : 0)}
                  style={{ textAlign: "center", padding: 24 }}
                >
                  {search ? `No entries match “${search}”.` : emptyText}
                </td>
              </tr>
            ) : (
              visible.map((row) => (
                <tr
                  key={rowKey(row)}
                  data-selected={selection?.selected.has(rowKey(row)) || undefined}
                >
                  {selection && (
                    <td>
                      <input
                        type="checkbox"
                        aria-label="Select row"
                        checked={selection.selected.has(rowKey(row))}
                        onChange={() => toggleRow(rowKey(row))}
                      />
                    </td>
                  )}
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      style={c.align === "right" ? { textAlign: "right" } : undefined}
                    >
                      {c.render ? c.render(row) : String(c.value(row) ?? "")}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="uptend-dt-footer">
        <span className="uptend-dt-footer-info" aria-live="polite">
          {total === 0
            ? "No entries"
            : `Showing ${rangeStart} to ${rangeEnd} of ${total} entries${
                search && total !== rows.length ? ` (filtered from ${rows.length})` : ""
              }`}
        </span>
        <nav className="uptend-dt-pager" aria-label={`${label} pages`}>
          <button type="button" onClick={() => setPage(1)} disabled={currentPage === 1}>
            « First
          </button>
          <button
            type="button"
            onClick={() => setPage(currentPage - 1)}
            disabled={currentPage === 1}
          >
            ‹ Prev
          </button>
          {pageWindow(currentPage, totalPages).map((p, i) =>
            p === null ? (
              <button key={`gap-${i}`} type="button" disabled data-ellipsis="true">
                …
              </button>
            ) : (
              <button
                key={p}
                type="button"
                data-current={p === currentPage || undefined}
                onClick={() => setPage(p)}
              >
                {p}
              </button>
            ),
          )}
          <button
            type="button"
            onClick={() => setPage(currentPage + 1)}
            disabled={currentPage >= totalPages}
          >
            Next ›
          </button>
          <button
            type="button"
            onClick={() => setPage(totalPages)}
            disabled={currentPage >= totalPages}
          >
            Last »
          </button>
        </nav>
      </div>
    </div>
  );
}
