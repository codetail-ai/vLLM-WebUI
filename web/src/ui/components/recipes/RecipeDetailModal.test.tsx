import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../../test/mockFetch";
import { makeCompatibility, makeRecipe } from "../../../test/recipeFixtures";
import { renderWithProviders } from "../../../test/render";
import { RecipeDetailModal } from "./RecipeDetailModal";

function mockDetailFetch(id = "qwen/qwen3.5-4b") {
  return mockFetch([
    { method: "GET", path: `/api/recipes/${id}`, status: 500, body: { detail: "unused" } },
  ]);
}

describe("RecipeDetailModal", () => {
  it("renders nothing when recipe is null", () => {
    renderWithProviders(<RecipeDetailModal recipe={null} hardwareOk onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the model name, hf id, spec row and compatible badge in the header", () => {
    mockDetailFetch();
    renderWithProviders(
      <RecipeDetailModal recipe={makeRecipe()} hardwareOk onClose={() => {}} />,
    );
    const dialog = screen.getByRole("dialog", { name: "Qwen3.5-4B" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByText("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    expect(screen.getByText("4B", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("10 GB")).toBeInTheDocument();
    expect(screen.getByText("Compatible")).toBeInTheDocument();
  });

  it("spells out the full incompatible reason in the header", () => {
    mockDetailFetch();
    renderWithProviders(
      <RecipeDetailModal
        recipe={makeRecipe({
          compatibility: makeCompatibility({
            status: "incompatible",
            best_variant: null,
            reason_key: "recipes.incompatible.vram",
            reason_params: { required_gb: 17, available_gb: 8 },
            variants: [{ name: "default", fits: false }],
          }),
        })}
        hardwareOk
        onClose={() => {}}
      />,
    );
    expect(screen.getByText("Incompatible")).toBeInTheDocument();
    expect(screen.getByText("Weights need about 17 GB VRAM (KV cache not included), 8 GB available")).toBeInTheDocument();
  });

  it("fires onClose when the close button is clicked", async () => {
    mockDetailFetch();
    const onClose = vi.fn();
    renderWithProviders(
      <RecipeDetailModal recipe={makeRecipe()} hardwareOk onClose={onClose} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
