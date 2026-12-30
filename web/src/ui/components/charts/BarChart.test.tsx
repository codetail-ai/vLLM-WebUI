import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BarChart } from "./BarChart";

const GLYPH_WIDTH = 7.3;

describe("BarChart", () => {
  it.each([
    ["500 ms", 500],
    ["10000 ms", 10000],
  ])("keeps the whole y-axis label %s inside the drawing", (label, top) => {
    render(
      <BarChart
        title="TTFT p95"
        bars={[{ label: "c=1", value: top / 2 }]}
        format={(v) => `${v} ms`}
        yMax={top}
      />,
    );
    const x = Number(screen.getByText(label).getAttribute("x"));
    expect(x - label.length * GLYPH_WIDTH).toBeGreaterThanOrEqual(0);
  });
});
