import { describe, expect, it } from "vitest";
import { formatUptime } from "./formatUptime";

const at = (iso: string) => Date.parse(iso);

describe("formatUptime", () => {
  it("the table uses the two largest non-zero units", () => {
    expect(formatUptime("2026-07-10T00:00:00Z", at("2026-07-13T06:42:30Z"), 2)).toBe("3d 6h");
    expect(formatUptime("2026-07-12T16:00:00Z", at("2026-07-13T06:12:00Z"), 2)).toBe("14h 12m");
    expect(formatUptime("2026-07-13T06:00:00Z", at("2026-07-13T06:05:00Z"), 2)).toBe("5m");
  });

  it("skips middle units that are zero", () => {
    expect(formatUptime("2026-07-10T00:00:00Z", at("2026-07-13T00:42:00Z"), 2)).toBe("3d 42m");
  });

  it("the dialog uses three units", () => {
    expect(formatUptime("2026-07-10T00:00:00Z", at("2026-07-13T06:42:30Z"), 3)).toBe("3d 6h 42m");
  });

  it("clamps to 0m for less than a minute or when the clock goes backwards", () => {
    expect(formatUptime("2026-07-13T06:00:00Z", at("2026-07-13T06:00:30Z"), 2)).toBe("0m");
    expect(formatUptime("2026-07-13T07:00:00Z", at("2026-07-13T06:00:00Z"), 2)).toBe("0m");
  });
});
