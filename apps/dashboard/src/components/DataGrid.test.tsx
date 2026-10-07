import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DataGrid, type DataGridColumn } from "./DataGrid";

interface Row {
  name: string;
  rows: number;
}

const COLUMNS: DataGridColumn<Row>[] = [
  { key: "name", header: "Table", value: (r) => r.name },
  { key: "rows", header: "Rows", value: (r) => r.rows, align: "right" },
];

// 30 tables: t01 (1 row) ... t30 (30 rows), plus a distinctive name.
const ROWS: Row[] = Array.from({ length: 30 }, (_, i) => ({
  name: i === 6 ? "audit_logs" : `t${String(i + 1).padStart(2, "0")}`,
  rows: i + 1,
}));

function renderGrid(initialPageSize = 10) {
  return render(
    <DataGrid
      rows={ROWS}
      columns={COLUMNS}
      rowKey={(r) => r.name}
      label="Tables"
      initialPageSize={initialPageSize}
    />,
  );
}

function bodyNames(): string[] {
  const table = screen.getByRole("table", { name: "Tables" });
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0]?.textContent ?? "");
}

describe("DataGrid", () => {
  it("shows one page of entries with the info line and numbered pages", () => {
    renderGrid(10);
    expect(bodyNames()).toHaveLength(10);
    expect(screen.getByText("Showing 1 to 10 of 30 entries")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "3" })).toBeInTheDocument();
  });

  it("goes to another page and back", () => {
    renderGrid(10);
    fireEvent.click(screen.getByRole("button", { name: "Next ›" }));
    expect(screen.getByText("Showing 11 to 20 of 30 entries")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Last »" }));
    expect(screen.getByText("Showing 21 to 30 of 30 entries")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next ›" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "« First" }));
    expect(screen.getByText("Showing 1 to 10 of 30 entries")).toBeInTheDocument();
  });

  it("changes the page length, including All", () => {
    renderGrid(10);
    fireEvent.change(screen.getByLabelText("Entries per page"), { target: { value: "25" } });
    expect(bodyNames()).toHaveLength(25);
    fireEvent.change(screen.getByLabelText("Entries per page"), { target: { value: "0" } });
    expect(bodyNames()).toHaveLength(30);
    expect(screen.getByText("Showing 1 to 30 of 30 entries")).toBeInTheDocument();
  });

  it("searches across columns and reports the filtered count", () => {
    renderGrid(10);
    fireEvent.change(screen.getByLabelText("Search Tables"), { target: { value: "audit" } });
    expect(bodyNames()).toEqual(["audit_logs"]);
    expect(screen.getByText("Showing 1 to 1 of 1 entries (filtered from 30)")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search Tables"), { target: { value: "no-such" } });
    expect(screen.getByText(/No entries match/)).toBeInTheDocument();
    expect(screen.getByText("No entries")).toBeInTheDocument();
  });

  it("sorts numbers numerically and toggles direction", () => {
    renderGrid(10);
    fireEvent.click(screen.getByRole("columnheader", { name: /Rows/ }));
    expect(bodyNames()[0]).toBe("t01"); // 1 row
    fireEvent.click(screen.getByRole("columnheader", { name: /Rows/ }));
    expect(bodyNames()[0]).toBe("t30"); // 30 rows — numeric, not "9" > "30"
    expect(screen.getByRole("columnheader", { name: /Rows/ })).toHaveAttribute(
      "aria-sort",
      "descending",
    );
  });

  it("returns to page 1 when the search changes", () => {
    renderGrid(10);
    fireEvent.click(screen.getByRole("button", { name: "Last »" }));
    fireEvent.change(screen.getByLabelText("Search Tables"), { target: { value: "t" } });
    expect(screen.getByText(/Showing 1 to 10 of/)).toBeInTheDocument();
  });
});
