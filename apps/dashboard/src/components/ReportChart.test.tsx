import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ReportChart } from "./ReportChart";

const series = [
  { label: "2026-01-01", value: 99 },
  { label: "2026-01-02", value: null },
  { label: "2026-01-03", value: 97 },
  { label: "2026-01-04", value: 98 },
];

describe("ReportChart", () => {
  it("has an accessible name, summary and data table", () => {
    render(<ReportChart title="Availability for shop" series={series} unit="%" />);
    const img = screen.getByRole("img", { name: /availability for shop/i });
    expect(img).toBeInTheDocument();
    expect(img.querySelector("desc")?.textContent).toMatch(/3 of 4 days with data/);
    expect(img.querySelector("desc")?.textContent).toMatch(/1 days with no data/);
    expect(screen.getByText("no data")).toBeInTheDocument();
    expect(screen.getByText("2026-01-03")).toBeInTheDocument();
  });

  it("breaks the line at null values and marks the gap", () => {
    const { container } = render(<ReportChart title="t" series={series} />);
    expect(container.querySelectorAll("[data-gap]")).toHaveLength(1);
    // runs: [day1] alone (point only) and [day3, day4] (a polyline)
    expect(container.querySelectorAll("polyline[data-run]")).toHaveLength(1);
    expect(container.querySelectorAll("[data-point]")).toHaveLength(3);
  });

  it("draws bars only for known values", () => {
    const { container } = render(<ReportChart title="t" series={series} kind="bar" />);
    expect(container.querySelectorAll("rect[data-point]")).toHaveLength(3);
  });

  it("renders markers and handles an empty series", () => {
    const { container, rerender } = render(
      <ReportChart title="cpu" series={series} markers={series} markersLabel="max" />,
    );
    expect(container.querySelectorAll("[data-marker]")).toHaveLength(3);
    expect(screen.getByText(/faint dashes/i)).toBeInTheDocument();
    rerender(<ReportChart title="cpu" series={[]} />);
    expect(screen.getByRole("img").querySelector("desc")?.textContent).toMatch(/no data/);
  });
});
