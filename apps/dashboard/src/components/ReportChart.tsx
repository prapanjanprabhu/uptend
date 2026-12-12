"use client";

import { useId } from "react";

export interface ChartPoint {
  label: string;
  value: number | null;
}

export interface ReportChartProps {
  title: string;
  series: ChartPoint[];
  unit?: string;
  /** Fixed [min, max] of the value axis; defaults to the data extent. */
  domain?: [number, number];
  height?: number;
  kind?: "line" | "bar";
  /** Optional second series drawn as lighter tick markers (e.g. daily max). */
  markers?: ChartPoint[];
  markersLabel?: string;
  color?: string;
  /** Digits shown in the accessible table and axis. */
  digits?: number;
}

const WIDTH = 320;
const PAD = { top: 8, right: 8, bottom: 20, left: 38 };

function fmt(v: number, digits: number): string {
  return v.toFixed(digits);
}

export function ReportChart({
  title,
  series,
  unit = "",
  domain,
  height = 90,
  kind = "line",
  markers,
  markersLabel = "max",
  color = "var(--uptend-info)",
  digits = 1,
}: ReportChartProps) {
  const uid = useId();
  const titleId = `${uid}-t`;
  const descId = `${uid}-d`;

  const values = [...series, ...(markers ?? [])]
    .map((p) => p.value)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const known = series.filter((p) => p.value !== null);
  const gaps = series.length - known.length;

  let min = domain ? domain[0] : values.length ? Math.min(...values) : 0;
  let max = domain ? domain[1] : values.length ? Math.max(...values) : 1;
  if (!domain && kind === "bar") min = Math.min(0, min);
  if (max === min) max = min + 1;

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = height - PAD.top - PAD.bottom;
  const n = series.length;
  const slot = n > 0 ? plotW / n : plotW;
  const xAt = (i: number) => PAD.left + slot * i + slot / 2;
  const yAt = (v: number) => {
    const clamped = Math.min(max, Math.max(min, v));
    return PAD.top + plotH - ((clamped - min) / (max - min)) * plotH;
  };

  // Line: split into runs at null values so gaps stay visible.
  const runs: { x: number; y: number }[][] = [];
  if (kind === "line") {
    let current: { x: number; y: number }[] = [];
    series.forEach((p, i) => {
      if (p.value === null) {
        if (current.length) runs.push(current);
        current = [];
      } else current.push({ x: xAt(i), y: yAt(p.value) });
    });
    if (current.length) runs.push(current);
  }

  const last = known[known.length - 1];
  const summary =
    known.length === 0
      ? `${title}: no data in this period.`
      : `${title}: ${known.length} of ${n} days with data, ` +
        `latest ${fmt(last!.value as number, digits)}${unit} (${last!.label}), ` +
        `lowest ${fmt(Math.min(...known.map((p) => p.value as number)), digits)}${unit}, ` +
        `highest ${fmt(Math.max(...known.map((p) => p.value as number)), digits)}${unit}` +
        (gaps ? `, ${gaps} days with no data` : "") +
        ".";

  const barW = Math.max(1, Math.min(14, slot * 0.7));

  return (
    <figure style={{ margin: 0 }}>
      <svg
        viewBox={`0 0 ${WIDTH} ${height}`}
        role="img"
        aria-labelledby={`${titleId} ${descId}`}
        style={{ width: "100%", height: "auto", display: "block" }}
      >
        <title id={titleId}>{title}</title>
        <desc id={descId}>{summary}</desc>
        {/* axes */}
        <line
          x1={PAD.left}
          x2={WIDTH - PAD.right}
          y1={PAD.top + plotH}
          y2={PAD.top + plotH}
          stroke="var(--uptend-border)"
        />
        <line
          x1={PAD.left}
          x2={WIDTH - PAD.right}
          y1={PAD.top}
          y2={PAD.top}
          stroke="var(--uptend-border-soft)"
          strokeDasharray="2 3"
        />
        <text
          x={PAD.left - 4}
          y={PAD.top + 4}
          textAnchor="end"
          fontSize={10}
          fill="var(--uptend-text-secondary)"
        >
          {fmt(max, digits)}
          {unit}
        </text>
        <text
          x={PAD.left - 4}
          y={PAD.top + plotH}
          textAnchor="end"
          fontSize={10}
          fill="var(--uptend-text-secondary)"
        >
          {fmt(min, digits)}
          {unit}
        </text>
        {n > 0 && (
          <>
            <text
              x={PAD.left}
              y={height - 5}
              textAnchor="start"
              fontSize={10}
              fill="var(--uptend-text-secondary)"
            >
              {series[0]!.label.slice(5)}
            </text>
            {n > 1 && (
              <text
                x={WIDTH - PAD.right}
                y={height - 5}
                textAnchor="end"
                fontSize={10}
                fill="var(--uptend-text-secondary)"
              >
                {series[n - 1]!.label.slice(5)}
              </text>
            )}
          </>
        )}

        {/* gaps: a short hatch on the baseline so missing days are visible */}
        {series.map((p, i) =>
          p.value === null ? (
            <line
              key={`gap-${i}`}
              data-gap="true"
              x1={xAt(i)}
              x2={xAt(i)}
              y1={PAD.top + plotH - 3}
              y2={PAD.top + plotH}
              stroke="var(--uptend-unknown)"
              strokeWidth={1}
            />
          ) : null,
        )}

        {kind === "bar" &&
          series.map((p, i) => {
            if (p.value === null) return null;
            const y = yAt(p.value);
            const base = yAt(Math.max(min, 0));
            return (
              <rect
                key={`bar-${i}`}
                data-point="true"
                x={xAt(i) - barW / 2}
                width={barW}
                y={Math.min(y, base)}
                height={Math.max(1, Math.abs(base - y))}
                fill={color}
              />
            );
          })}

        {kind === "line" &&
          runs.map((run, i) => (
            <g key={`run-${i}`}>
              {run.length > 1 && (
                <polyline
                  data-run="true"
                  points={run.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")}
                  fill="none"
                  stroke={color}
                  strokeWidth={1.75}
                  strokeLinejoin="round"
                />
              )}
              {(run.length === 1 || n <= 31) &&
                run.map((p, j) => (
                  <circle
                    key={j}
                    data-point="true"
                    cx={p.x}
                    cy={p.y}
                    r={run.length === 1 ? 2.5 : 1.8}
                    fill={color}
                  />
                ))}
            </g>
          ))}

        {markers?.map((p, i) =>
          p.value === null ? null : (
            <line
              key={`m-${i}`}
              data-marker="true"
              x1={xAt(i) - Math.max(1.5, Math.min(5, slot / 2))}
              x2={xAt(i) + Math.max(1.5, Math.min(5, slot / 2))}
              y1={yAt(p.value)}
              y2={yAt(p.value)}
              stroke={color}
              strokeOpacity={0.45}
              strokeWidth={2}
            />
          ),
        )}
      </svg>
      {markers && (
        <figcaption style={{ fontSize: "0.75rem", color: "var(--uptend-text-secondary)" }}>
          Solid: daily average. Faint dashes: daily {markersLabel}.
        </figcaption>
      )}
      <table className="uptend-visually-hidden">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Value{unit ? ` (${unit})` : ""}</th>
            {markers && <th scope="col">{markersLabel}</th>}
          </tr>
        </thead>
        <tbody>
          {series.map((p, i) => (
            <tr key={i}>
              <th scope="row">{p.label}</th>
              <td>{p.value === null ? "no data" : fmt(p.value, digits)}</td>
              {markers && (
                <td>
                  {markers[i]?.value === null || markers[i] === undefined
                    ? "no data"
                    : fmt(markers[i]!.value as number, digits)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}
