import { describe, expect, it } from "vitest";
import { visiblePages } from "./Pagination";

describe("visiblePages", () => {
  it("lists every page when there are few", () => {
    expect(visiblePages(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("collapses the middle into gaps for many pages (real-device check: 49 pages overflowed)", () => {
    expect(visiblePages(1, 49)).toEqual([1, 2, "gap", 49]);
    expect(visiblePages(20, 49)).toEqual([1, "gap", 19, 20, 21, "gap", 49]);
    expect(visiblePages(49, 49)).toEqual([1, "gap", 48, 49]);
  });

  it("shows the lone page instead of a gap that hides only one page", () => {
    expect(visiblePages(4, 10)).toEqual([1, 2, 3, 4, 5, "gap", 10]);
  });
});
