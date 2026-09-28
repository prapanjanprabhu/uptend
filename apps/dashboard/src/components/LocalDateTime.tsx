"use client";

import { useEffect, useState } from "react";

function formatUtc(iso: string, mode: "datetime" | "time"): string {
  const date = new Date(iso);
  return mode === "time"
    ? `${date.toLocaleTimeString("en-US", { timeZone: "UTC" })} UTC`
    : `${date.toLocaleString("en-US", { timeZone: "UTC" })} UTC`;
}

function formatLocal(iso: string, mode: "datetime" | "time"): string {
  const date = new Date(iso);
  return mode === "time" ? date.toLocaleTimeString() : date.toLocaleString();
}

/**
 * Renders a timestamp in the viewer's own local timezone without a
 * server/client hydration mismatch. `toLocaleString()` depends on the
 * runtime's locale *and* timezone — the dashboard container (often UTC)
 * and a viewer's browser (e.g. IST) format and even shift the same instant
 * differently, so rendering it directly during SSR reliably desyncs from
 * the client's first paint. Instead: render a fixed UTC string (identical
 * on the server and the client's pre-mount render), then swap to the
 * browser's local formatting in a `useEffect` — a normal post-hydration
 * update, not a hydration diff.
 */
export function LocalDateTime({
  value,
  mode = "datetime",
  fallback = "—",
}: {
  value: string | null | undefined;
  mode?: "datetime" | "time";
  fallback?: string;
}) {
  const [display, setDisplay] = useState<string | null>(value ? formatUtc(value, mode) : null);

  useEffect(() => {
    if (value) setDisplay(formatLocal(value, mode));
  }, [value, mode]);

  if (!value) return <>{fallback}</>;
  return <>{display}</>;
}
