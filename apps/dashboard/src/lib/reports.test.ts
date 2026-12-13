import { describe, expect, it } from "vitest";
import { formatPct } from "./reports";

describe("formatPct", () => {
  it("formats ordinary values with the requested digits", () => {
    expect(formatPct(97.456)).toBe("97.46%");
    expect(formatPct(12.34, 1)).toBe("12.3%");
    expect(formatPct(50, 0)).toBe("50%");
  });

  it("shows 100% and 0% only for exact values", () => {
    expect(formatPct(100)).toBe("100.00%");
    expect(formatPct(0, 1)).toBe("0.0%");
  });

  it("never rounds a near-perfect value up to 100%", () => {
    expect(formatPct(99.996)).toBe("99.99%");
    expect(formatPct(99.5, 0)).toBe("99%");
  });

  it("never rounds a small non-zero value down to 0%", () => {
    expect(formatPct(0.004)).toBe("<0.01%");
    expect(formatPct(0.04, 1)).toBe("<0.1%");
    expect(formatPct(0.3, 0)).toBe("<1%");
  });

  it("shows a dash when there is no value", () => {
    expect(formatPct(null)).toBe("—");
    expect(formatPct(undefined)).toBe("—");
    expect(formatPct(Number.NaN)).toBe("—");
  });
});
