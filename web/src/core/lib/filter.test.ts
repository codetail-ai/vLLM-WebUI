import { describe, expect, it } from "vitest";
import { makeCompatibility, makeRecipe } from "../../test/recipeFixtures";
import {
  defaultFilters,
  familiesOf,
  filterRecipes,
  filtersFromParams,
  filtersToParams,
  hasActiveFilters,
  sortRecipes,
  taskCountsOf,
} from "./filter";

const qwen = makeRecipe();
const llama = makeRecipe({
  id: "meta-llama/llama-3.1-8b-instruct",
  title: "Llama-3.1-8B-Instruct",
  provider: "Meta",
  variants: [
    {
      name: "nvfp4",
      model_id: "nvidia/Llama-3.1-8B-Instruct-NVFP4",
      precision: "nvfp4",
      vram_minimum_gb: 5,
      modelscope_id: null,
    },
  ],
});
const big = makeRecipe({
  id: "qwen/qwen3.5-27b",
  title: "Qwen3.5-27B",
  provider: "Qwen",
  variants: [
    { name: "default", model_id: "Qwen/Qwen3.5-27B", precision: "bf16", vram_minimum_gb: 65, modelscope_id: null },
  ],
  compatibility: makeCompatibility({
    status: "incompatible",
    best_variant: null,
    reason_key: "recipes.incompatible.vram",
    reason_params: { required_gb: 65, available_gb: 24 },
    variants: [{ name: "default", fits: false }],
  }),
});
const ALL = [qwen, llama, big];

describe("filterRecipes", () => {
  it("returns everything with default filters", () => {
    expect(filterRecipes(ALL, defaultFilters)).toEqual(ALL);
  });

  it("searches title, provider and id case-insensitively", () => {
    expect(filterRecipes(ALL, { ...defaultFilters, search: "llama" })).toEqual([llama]);
    expect(filterRecipes(ALL, { ...defaultFilters, search: "QWEN" })).toEqual([qwen, big]);
    expect(filterRecipes(ALL, { ...defaultFilters, search: "meta-llama/" })).toEqual([llama]);
  });

  it("filters by family", () => {
    expect(filterRecipes(ALL, { ...defaultFilters, family: "Meta" })).toEqual([llama]);
  });

  it("filters by max vram of the cheapest variant", () => {
    expect(filterRecipes(ALL, { ...defaultFilters, maxVram: 8 })).toEqual([llama]);
    expect(filterRecipes(ALL, { ...defaultFilters, maxVram: 16 })).toEqual([qwen, llama]);
  });

  it("filters to compatible only", () => {
    expect(filterRecipes(ALL, { ...defaultFilters, onlyCompatible: true })).toEqual([qwen, llama]);
  });
});

describe("familiesOf", () => {
  it("returns unique sorted providers", () => {
    expect(familiesOf(ALL)).toEqual(["Meta", "Qwen"]);
  });
});

describe("view and task", () => {
  const custom = makeRecipe({ id: "custom/abc", title: "Mine", custom: true, tasks: [] });
  const multi = makeRecipe({ id: "x/vl", title: "VL", tasks: ["multimodal", "text"] });

  it("separates the recipe catalog from custom entries", () => {
    expect(filterRecipes([qwen, custom], defaultFilters)).toEqual([qwen]);
    expect(filterRecipes([qwen, custom], { ...defaultFilters, view: "custom" })).toEqual([custom]);
  });

  it("filters by task", () => {
    expect(filterRecipes([qwen, multi], { ...defaultFilters, task: "multimodal" })).toEqual([multi]);
  });

  it("counts tasks", () => {
    expect(taskCountsOf([qwen, multi])).toEqual({ text: 2, multimodal: 1 });
  });
});

describe("sortRecipes", () => {
  it("puts newer releases first and falls back to title for missing dates", () => {
    const a = makeRecipe({ id: "a", title: "Alpha", released_at: "2025-01-01" });
    const b = makeRecipe({ id: "b", title: "beta", released_at: null });
    const c = makeRecipe({ id: "c", title: "Gamma", released_at: "2026-03-01" });
    const d = makeRecipe({ id: "d", title: "Delta", released_at: null });
    expect(sortRecipes([a, b, c, d]).map((r) => r.id)).toEqual(["c", "a", "b", "d"]);
  });
});

describe("URL query", () => {
  it("round-trips non-default filters and omits defaults", () => {
    const filters = {
      ...defaultFilters, search: "qwen", family: "Qwen", maxVram: 24,
      onlyCompatible: true, task: "text", view: "custom" as const,
    };
    const params = filtersToParams(filters);
    expect(params.toString()).toBe("q=qwen&family=Qwen&vram=24&compatible=1&task=text&tab=custom");
    expect(filtersFromParams(params)).toEqual(filters);
    expect(filtersToParams(defaultFilters).toString()).toBe("");
    expect(filtersFromParams(new URLSearchParams("vram=abc&tab=zzz"))).toEqual(defaultFilters);
  });

  it("knows whether any filter narrows the list", () => {
    expect(hasActiveFilters(defaultFilters)).toBe(false);
    expect(hasActiveFilters({ ...defaultFilters, view: "custom" })).toBe(false);
    expect(hasActiveFilters({ ...defaultFilters, task: "text" })).toBe(true);
  });
});
