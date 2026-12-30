import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { niceMax, segments } from "../../lib/chartGeometry";
import { LineChart } from "./LineChart";

describe("segments", () => {
  it("null breaks the line and an isolated point becomes a dot", () => {
    const { paths, dots } = segments([[0, 0], [1, 1], null, [2, 2], null, [3, 3], [4, 4]]);
    expect(paths).toEqual(["M0,0L1,1", "M3,3L4,4"]);
    expect(dots).toEqual([[2, 2]]);
  });

  it("draws no segments when everything is null", () => {
    expect(segments([null, null])).toEqual({ paths: [], dots: [] });
  });
});

describe("niceMax", () => {
  it.each([
    [0, 1], [0.3, 0.5], [7, 10], [12, 20], [180, 200], [450, 500],
  ])("%s → %s", (max, expected) => {
    expect(niceMax(max)).toBeCloseTo(expected);
  });
});

describe("LineChart", () => {
  const format = (v: number) => v.toFixed(0);

  it("the legend shows the latest non-null value of each line", () => {
    render(
      <LineChart
        title="Throughput" timestamps={[0, 15, 30]} format={format} emptyText="No data"
        lines={[
          { label: "out", color: "#000", values: [1, 5, null] },
          { label: "in", color: "#111", values: [null, null, null] },
        ]}
      />,
    );
    expect(screen.getByRole("img", { name: "Throughput" })).toBeInTheDocument();
    expect(screen.getByText("out 5")).toBeInTheDocument();
    expect(screen.getByText("in —")).toBeInTheDocument();
    expect(screen.queryByText("No data")).not.toBeInTheDocument();
  });

  it("shows the empty state text when there are no values", () => {
    render(
      <LineChart
        title="T" timestamps={[]} format={format} emptyText="No data"
        lines={[{ label: "a", color: "#000", values: [] }]}
      />,
    );
    expect(screen.getByText("No data")).toBeInTheDocument();
  });

  it("omits the middle tick when it formats the same as the top or bottom tick (integer metrics with a max of 1)", () => {
    const { container } = render(
      <LineChart
        title="Requests" timestamps={[0, 15]} format={format} emptyText="No data"
        lines={[{ label: "running", color: "#000", values: [0, 1] }]}
      />,
    );
    const ticks = [...container.querySelectorAll("text")].map((t) => t.textContent);
    expect(ticks.filter((t) => t === "1")).toHaveLength(1);
    expect(container.querySelectorAll("line")).toHaveLength(3);
  });

  it("widens the left margin to fit the longest tick so long ticks are not cut off", () => {
    const { container } = render(
      <LineChart
        title="VRAM" timestamps={[0, 15]} format={(v) => `${v.toFixed(1)} GB`} yMax={95.6}
        emptyText="No data" lines={[{ label: "used", color: "#000", values: [40, 48] }]}
      />,
    );
    const grid = container.querySelector("line")!;
    expect(Number(grid.getAttribute("x1"))).toBeGreaterThanOrEqual(7 * 7.2 + 6);
  });

  it("the SVG height is fixed and text does not scale with the container width", () => {
    const { container } = render(
      <LineChart
        title="T" timestamps={[0, 15]} format={format} emptyText="No data"
        lines={[{ label: "a", color: "#000", values: [1, 2] }]}
      />,
    );
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("height")).toBe("140");
    const [, , w, h] = svg.getAttribute("viewBox")!.split(" ").map(Number);
    expect(h).toBe(140);
    expect(w).toBeGreaterThan(0);
  });
});
