import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { makeHardware } from "../../../test/recipeFixtures";
import { renderWithProviders } from "../../../test/render";
import { GpuChip } from "./GpuChip";

describe("GpuChip", () => {
  it("shows a detected pill with gpu count, short name and total vram", () => {
    renderWithProviders(<GpuChip info={makeHardware()} />);
    expect(screen.getByText("1× RTX 4090 · 24 GB detected")).toBeInTheDocument();
  });
});
