import { describe, expect, it } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { makeRecipe } from "../../test/recipeFixtures";
import { ApiError } from "./http";
import { fetchRecipe, fetchRecipes, formatContext, minVramGb } from "./recipes";

describe("recipes api", () => {
  it("fetches the catalog", async () => {
    const body = {
      source: { repo: "vllm-project/recipes", commit: "abc", synced_at: "2026-07-12" },
      recipes: [makeRecipe()],
    };
    const fetchMock = mockFetch([{ method: "GET", path: "/api/recipes", status: 200, body }]);
    const result = await fetchRecipes();
    expect(result.recipes[0].id).toBe("qwen/qwen3.5-4b");
    expect(fetchMock).toHaveBeenCalledWith("/api/recipes", expect.anything());
  });

  it("fetches a single recipe by slash id", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: {} },
    ]);
    await fetchRecipe("qwen/qwen3.5-4b");
    expect(fetchMock).toHaveBeenCalledWith("/api/recipes/qwen/qwen3.5-4b", expect.anything());
  });

  it("throws ApiError with backend key on 404", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/recipes/nope/x",
        status: 404,
        body: { detail: "recipes.not_found" },
      },
    ]);
    const error = await fetchRecipe("nope/x").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ key: "recipes.not_found", status: 404 });
  });

  it("computes min vram across variants", () => {
    expect(
      minVramGb([
        { name: "default", model_id: "Qwen/Qwen3.5-4B", precision: "bf16", vram_minimum_gb: 65, modelscope_id: null },
        { name: "int4", model_id: "Qwen/Qwen3.5-4B-int4", precision: "int4", vram_minimum_gb: 17, modelscope_id: null },
      ]),
    ).toBe(17);
  });

  it("formats context length", () => {
    expect(formatContext(262144)).toBe("256K");
    expect(formatContext(131072)).toBe("128K");
    expect(formatContext(512)).toBe("512");
  });
});
