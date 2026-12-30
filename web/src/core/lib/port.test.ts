import { describe, expect, it } from "vitest";
import { PORT_UNASSIGNED, formatPort } from "./port";

describe("formatPort", () => {
  it("prints the actual port number", () => {
    expect(formatPort(8100)).toBe("8100");
  });

  it("0 is the sentinel for unassigned and shows a dash instead of Port 0", () => {
    expect(formatPort(0)).toBe(PORT_UNASSIGNED);
  });
});
