import { describe, expect, it } from "vitest";
import { formatMs, formatNumber, formatPct } from "./formatMetric";

describe("formatMetric", () => {
  it("null shows a dash instead of 0", () => {
    expect(formatNumber(null)).toBe("—");
    expect(formatMs(null)).toBe("—");
    expect(formatPct(null)).toBe("—");
  });

  it("numbers: no decimals from one hundred up", () => {
    expect(formatNumber(12.345)).toBe("12.3");
    expect(formatNumber(0)).toBe("0.0");
    expect(formatNumber(1234.5)).toBe("1235");
  });

  it("milliseconds: switches to seconds from one second up", () => {
    expect(formatMs(120.4)).toBe("120 ms");
    expect(formatMs(1250)).toBe("1.25 s");
  });

  it("percentages are rounded to integers", () => {
    expect(formatPct(42.6)).toBe("43%");
  });
});
