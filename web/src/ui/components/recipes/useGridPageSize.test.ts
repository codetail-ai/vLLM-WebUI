import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  CARD_HEIGHT,
  DEFAULT_PAGE_SIZE,
  GRID_GAP,
  gridPageSize,
  MAX_PAGE_SIZE,
  useGridPageSize,
} from "./useGridPageSize";

describe("gridPageSize", () => {
  it.each([
    ["1280×720", 956, 482, 2, 1, 2],
    ["1366×768", 1042, 530, 2, 1, 2],
    ["1440×900", 1116, 662, 3, 2, 6],
    ["1440×940", 1116, 702, 3, 2, 6],
    ["1600×900", 1276, 662, 3, 2, 6],
    ["1920×1080", 1596, 842, 4, 2, 8],
  ])("%s (%s×%s px) → %s columns × %s rows", (_label, width, height, _cols, _rows, expected) => {
    expect(gridPageSize(width, height)).toBe(expected);
  });

  it("keeps 6 per page at the reference 1440×940 resolution", () => {
    expect(gridPageSize(1116, 702)).toBe(DEFAULT_PAGE_SIZE);
  });

  it("caps very large viewports at the max page size", () => {
    expect(gridPageSize(3116, 1674)).toBe(MAX_PAGE_SIZE);
  });

  it("snaps the cap down to whole rows so no page ends in a ragged row", () => {
    expect(gridPageSize(2236, 1674)).toBe(20);
  });

  it.each([
    [956, 482],
    [1116, 702],
    [1596, 842],
    [2236, 1202],
    [3116, 1202],
  ])("page size at %sx%s is a whole multiple of the column count", (width, height) => {
    const columns = Math.max(1, Math.floor((width + 16) / (360 + 16)));
    expect(gridPageSize(width, height) % columns).toBe(0);
  });

  it("never drops below a single card, even when the viewport is unusably small", () => {
    expect(gridPageSize(0, 0)).toBe(1);
    expect(gridPageSize(120, 80)).toBe(1);
    expect(gridPageSize(-50, -50)).toBe(1);
  });

  it("adds a column only once a full 360px track plus its gap fits", () => {
    const twoRows = 2 * CARD_HEIGHT + GRID_GAP;
    expect(gridPageSize(735, twoRows)).toBe(2);
    expect(gridPageSize(736, twoRows)).toBe(4);
  });

  it("adds a row only once a full nominal card plus its gap fits", () => {
    const twoRows = 2 * CARD_HEIGHT + GRID_GAP;
    expect(gridPageSize(1116, twoRows - 1)).toBe(3);
    expect(gridPageSize(1116, twoRows)).toBe(6);
  });
});

describe("useGridPageSize", () => {
  afterEach(() => {
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
  });

  function gridAt(top: number) {
    const element = document.createElement("div");
    element.getBoundingClientRect = () => ({ width: 1116, top }) as DOMRect;
    return element;
  }

  it("pageSize is unchanged when the window is already scrolled (measured in document, not viewport, coordinates)", () => {
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    const unscrolled = renderHook(() => useGridPageSize(gridAt(100))).result.current;

    Object.defineProperty(window, "scrollY", { value: 500, configurable: true });
    const scrolled = renderHook(() => useGridPageSize(gridAt(-400))).result.current;

    expect(unscrolled).not.toBe(DEFAULT_PAGE_SIZE);
    expect(scrolled).toBe(unscrolled);
  });
});
