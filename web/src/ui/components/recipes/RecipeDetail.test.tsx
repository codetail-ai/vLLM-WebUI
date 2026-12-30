import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../../test/mockFetch";
import { makeCompatibility } from "../../../test/recipeFixtures";
import { renderWithProviders } from "../../../test/render";
import { RecipeDetail } from "./RecipeDetail";

const navigateMock = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => navigateMock };
});

const DETAIL = {
  id: "qwen/qwen3.5-27b",
  title: "Qwen3.5-27B",
  provider: "Qwen",
  description: "Qwen3.5 dense multimodal model",
  source_url: "https://recipes.vllm.ai/Qwen/Qwen3.5-27B",
  hf_id: "Qwen/Qwen3.5-27B",
  architecture: "dense",
  parameter_count: "27B",
  active_parameters: "27B",
  context_length: 262144,
  min_vllm_version: "0.17.0",
  tasks: ["multimodal", "text"],
  difficulty: "beginner",
  base_args: ["--trust-remote-code"],
  base_env: {},
  features: {
    reasoning: { description: "Reasoning parser", args: ["--reasoning-parser", "qwen3"] },
  },
  variants: [
    {
      name: "gptq_int4",
      model_id: "Qwen/Qwen3.5-27B-GPTQ-Int4",
      precision: "int4",
      vram_minimum_gb: 17,
      description: "GPTQ Int4 checkpoint",
      extra_args: [],
      min_vllm_version: null,
      extra_env: {},
      modelscope_id: "Qwen/Qwen3.5-27B-GPTQ-Int4",
    },
  ],
  compatibility: makeCompatibility({
    best_variant: "gptq_int4",
    variants: [{ name: "gptq_int4", fits: true }],
  }),
};

function mockDetail() {
  return mockFetch([
    { method: "GET", path: "/api/recipes/qwen/qwen3.5-27b", status: 200, body: DETAIL },
  ]);
}

describe("RecipeDetail", () => {
  it("shows args summary, feature args, variants and the official source link", async () => {
    mockDetail();
    renderWithProviders(<RecipeDetail recipeId="qwen/qwen3.5-27b" hardwareOk />);
    expect(await screen.findByText("--trust-remote-code")).toBeInTheDocument();
    expect(screen.getByText("--reasoning-parser qwen3")).toBeInTheDocument();
    expect(screen.getByText("gptq_int4")).toBeInTheDocument();
    expect(screen.getByText("int4")).toBeInTheDocument();
    expect(screen.getByText("17 GB")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /View official recipe/ });
    expect(link).toHaveAttribute("href", "https://recipes.vllm.ai/Qwen/Qwen3.5-27B");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("wraps arg strings that have no whitespace to break on", async () => {
    const specArgs = [
      "--speculative-config",
      '{"model":"nvidia/Qwen3.5-27B-Eagle3","num_speculative_tokens":7,"method":"eagle3"}',
    ];
    mockFetch([
      {
        method: "GET",
        path: "/api/recipes/qwen/qwen3.5-27b",
        status: 200,
        body: {
          ...DETAIL,
          base_args: specArgs,
          features: { spec_decoding: { description: "Speculative decoding", args: specArgs } },
        },
      },
    ]);
    renderWithProviders(<RecipeDetail recipeId="qwen/qwen3.5-27b" hardwareOk />);
    const rendered = await screen.findAllByText(specArgs.join(" "));
    expect(rendered).toHaveLength(2);
    for (const el of rendered) {
      expect(el).toHaveStyle({ overflowWrap: "anywhere" });
    }
  });

  it("hides the fits column when hardware is not ok", async () => {
    mockDetail();
    renderWithProviders(<RecipeDetail recipeId="qwen/qwen3.5-27b" hardwareOk={false} />);
    await screen.findByText("gptq_int4");
    expect(screen.queryByText("Fits")).not.toBeInTheDocument();
  });
});

describe("RecipeDetail deploy action", () => {
  it("navigates to /deploy with the recipe id and variant name when Deploy is clicked", async () => {
    mockDetail();
    renderWithProviders(<RecipeDetail recipeId="qwen/qwen3.5-27b" hardwareOk />);
    await userEvent.click(await screen.findByRole("button", { name: "Deploy" }));
    expect(navigateMock).toHaveBeenCalledWith("/deploy?recipe=qwen%2Fqwen3.5-27b&variant=gptq_int4");
  });

  it("disables the deploy button for a variant that doesn't fit", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/recipes/qwen/qwen3.5-27b",
        status: 200,
        body: {
          ...DETAIL,
          compatibility: makeCompatibility({
            status: "incompatible",
            best_variant: null,
            variants: [{ name: "gptq_int4", fits: false }],
          }),
        },
      },
    ]);
    renderWithProviders(<RecipeDetail recipeId="qwen/qwen3.5-27b" hardwareOk />);
    expect(await screen.findByRole("button", { name: "Deploy" })).toBeDisabled();
  });
});
