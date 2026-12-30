import { describe, expect, it } from "vitest";
import { uptimeParts } from "./uptime";

const at = (iso: string) => Date.parse(iso);

describe("uptimeParts", () => {
  it("splits into days, hours, and minutes", () => {
    expect(uptimeParts("2026-07-10T00:00:00Z", at("2026-07-13T06:42:30Z"))).toEqual({
      days: 3,
      hours: 6,
      minutes: 42,
    });
  });

  it("returns zero for a middle part that is zero instead of omitting it", () => {
    expect(uptimeParts("2026-07-10T00:00:00Z", at("2026-07-13T00:42:00Z"))).toEqual({
      days: 3,
      hours: 0,
      minutes: 42,
    });
  });

  it("returns all zeros for less than a minute", () => {
    expect(uptimeParts("2026-07-13T06:00:00Z", at("2026-07-13T06:00:30Z"))).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
    });
  });

  it("clamps to zero instead of going negative when the clock goes backwards", () => {
    expect(uptimeParts("2026-07-13T07:00:00Z", at("2026-07-13T06:00:00Z"))).toEqual({
      days: 0,
      hours: 0,
      minutes: 0,
    });
  });
});
