import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { makeCompatibility, makeRecipe } from "../../../test/recipeFixtures";
import { renderWithProviders } from "../../../test/render";
import { colors } from "../../theme";
import { RecipeCard } from "./RecipeCard";
import { CARD_HEIGHT } from "./useGridPageSize";

const noop = () => {};

describe("RecipeCard", () => {
  it("renders name, provider, params, chips, min vram and context", () => {
    renderWithProviders(
      <RecipeCard
        recipe={makeRecipe({
          variants: [
            { name: "int4", model_id: "Qwen/Qwen3.5-4B-int4", precision: "int4", vram_minimum_gb: 17, modelscope_id: null },
            { name: "default", model_id: "Qwen/Qwen3.5-4B", precision: "bf16", vram_minimum_gb: 65, modelscope_id: null },
          ],
        })}
        onOpenDetail={noop}
      />,
    );
    expect(screen.getByText("Qwen3.5-4B")).toBeInTheDocument();
    expect(screen.getByText("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    expect(screen.getByText("int4")).toBeInTheDocument();
    expect(screen.getByText("bf16")).toBeInTheDocument();
    expect(screen.getByText("4B", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("17 GB")).toBeInTheDocument();
    expect(screen.getByTestId("recipe-card")).toHaveStyle({ backgroundColor: colors.card });
  });

  it("shows a compatible badge", () => {
    renderWithProviders(<RecipeCard recipe={makeRecipe()} onOpenDetail={noop} />);
    expect(screen.getByText("Compatible")).toBeInTheDocument();
  });

  it("grays out an incompatible recipe and explains why in plain words", () => {
    renderWithProviders(
      <RecipeCard
        recipe={makeRecipe({
          compatibility: makeCompatibility({
            status: "incompatible",
            best_variant: null,
            reason_key: "recipes.incompatible.vram",
            reason_params: { required_gb: 17, available_gb: 8 },
            variants: [{ name: "default", fits: false }],
          }),
        })}
        onOpenDetail={noop}
      />,
    );
    expect(screen.getByText("Incompatible")).toBeInTheDocument();
    expect(screen.getByText("Weights need about 17 GB VRAM (KV cache not included), 8 GB available")).toBeInTheDocument();
    expect(screen.getByTestId("recipe-card-body")).toHaveStyle({ opacity: "0.55" });
  });

  it("shows no badge and no graying for unknown status", () => {
    renderWithProviders(
      <RecipeCard
        recipe={makeRecipe({
          compatibility: makeCompatibility({ status: "unknown", best_variant: null, variants: [] }),
        })}
        onOpenDetail={noop}
      />,
    );
    expect(screen.queryByText("Compatible")).not.toBeInTheDocument();
    expect(screen.queryByText("Incompatible")).not.toBeInTheDocument();
    expect(screen.getByTestId("recipe-card-body")).toHaveStyle({ opacity: "1" });
  });

  it("opens the detail via the Details button", async () => {
    const onOpenDetail = vi.fn();
    renderWithProviders(<RecipeCard recipe={makeRecipe()} onOpenDetail={onOpenDetail} />);
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(onOpenDetail).toHaveBeenCalledOnce();
  });

  const variant = (name: string, precision: string) => ({
    name,
    model_id: `acme/m-${name}`,
    precision,
    vram_minimum_gb: 10,
    modelscope_id: null,
  });

  it("collapses repeated precisions into one quant chip each", () => {
    renderWithProviders(
      <RecipeCard
        recipe={makeRecipe({
          variants: ["a", "b", "c", "d"].map((n) => variant(n, "bf16")),
        })}
        onOpenDetail={noop}
      />,
    );
    expect(screen.getAllByText("bf16")).toHaveLength(1);
    expect(screen.queryByText(/^\+\d+$/)).not.toBeInTheDocument();
  });

  it("shows a +N chip when a recipe has more distinct precisions than fit", () => {
    renderWithProviders(
      <RecipeCard
        recipe={makeRecipe({
          variants: [
            variant("a", "nvfp4"),
            variant("b", "int4"),
            variant("c", "fp8"),
            variant("d", "bf16"),
          ],
        })}
        onOpenDetail={noop}
      />,
    );
    expect(screen.getByText("nvfp4")).toBeInTheDocument();
    expect(screen.getByText("int4")).toBeInTheDocument();
    expect(screen.getByText("fp8")).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.queryByText("bf16")).not.toBeInTheDocument();
  });

  it("keeps long titles and hf ids on one line, with the full value in a tooltip", () => {
    const title = "Nemotron-3-Nano-Omni-30B-A3B-Reasoning";
    const hfId = "nvidia/Nemotron-3-Nano-Omni-30B-A3B-Reasoning-BF16";
    renderWithProviders(
      <RecipeCard recipe={makeRecipe({ title, hf_id: hfId })} onOpenDetail={noop} />,
    );
    for (const [text, value] of [
      [screen.getByRole("heading", { name: title }), title],
      [screen.getByText(hfId), hfId],
    ] as const) {
      expect(text).toHaveStyle({ whiteSpace: "nowrap", textOverflow: "ellipsis" });
      expect(text).toHaveAttribute("title", value);
    }
  });

  it("shows context, task tags, MoE active params, ModelScope icon and description", () => {
    renderWithProviders(
      <RecipeCard
        recipe={makeRecipe({
          architecture: "moe",
          parameter_count: "30B",
          active_parameters: "3B",
          tasks: ["multimodal", "text"],
          description: "A sparse MoE model",
          variants: [
            {
              name: "default", model_id: "Qwen/Qwen3-30B-A3B", precision: "bf16",
              vram_minimum_gb: 60, modelscope_id: "Qwen/Qwen3-30B-A3B",
            },
          ],
        })}
        onOpenDetail={noop}
      />,
    );
    expect(screen.getByText("256K")).toBeInTheDocument();
    expect(screen.getByText("30B · 3B active")).toBeInTheDocument();
    expect(screen.getByText("Multimodal")).toBeInTheDocument();
    expect(screen.getByText("Text")).toBeInTheDocument();
    expect(screen.getByAltText("Available on ModelScope")).toBeInTheDocument();
    expect(screen.getByTestId("recipe-card-description")).toHaveTextContent("A sparse MoE model");
    expect(screen.getByTestId("recipe-card-description")).toHaveStyle({ WebkitLineClamp: "2" });
  });

  it("marks custom entries and shows — for unknown specs", () => {
    renderWithProviders(
      <RecipeCard
        recipe={makeRecipe({
          custom: true, parameter_count: "", active_parameters: "", architecture: "",
          context_length: 0, tasks: [],
          variants: [{ name: "default", model_id: "acme/x", precision: "auto", vram_minimum_gb: 0, modelscope_id: null }],
          compatibility: makeCompatibility({ status: "unknown", best_variant: null, variants: [] }),
        })}
        onOpenDetail={noop}
      />,
    );
    expect(screen.getByText("Custom")).toBeInTheDocument();
    expect(screen.getAllByText("—")).toHaveLength(3);
    expect(screen.queryByAltText("Available on ModelScope")).not.toBeInTheDocument();
  });

  it("keeps a fixed card height", () => {
    renderWithProviders(<RecipeCard recipe={makeRecipe()} onOpenDetail={noop} />);
    expect(screen.getByTestId("recipe-card")).toHaveStyle({ height: `${CARD_HEIGHT}px` });
  });
});
