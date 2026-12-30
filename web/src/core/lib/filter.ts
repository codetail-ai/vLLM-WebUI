import type { RecipeListItem } from "../api/recipes";
import { minVramGb } from "../api/recipes";

export type RecipeView = "recipes" | "custom";

export interface RecipeFilters {
  search: string;
  family: string;
  maxVram: number | null;
  onlyCompatible: boolean;
  task: string;
  view: RecipeView;
}

export const defaultFilters: RecipeFilters = {
  search: "",
  family: "",
  maxVram: null,
  onlyCompatible: false,
  task: "",
  view: "recipes",
};

export const VRAM_OPTIONS = [8, 16, 24, 48, 80];

export const inView = (recipes: RecipeListItem[], view: RecipeView) =>
  recipes.filter((r) => r.custom === (view === "custom"));

export function filterRecipes(
  recipes: RecipeListItem[],
  filters: RecipeFilters,
): RecipeListItem[] {
  const query = filters.search.trim().toLowerCase();
  return inView(recipes, filters.view).filter((recipe) => {
    if (
      query &&
      ![recipe.title, recipe.provider, recipe.id].some((s) => s.toLowerCase().includes(query))
    ) {
      return false;
    }
    if (filters.family && recipe.provider !== filters.family) return false;
    if (filters.maxVram !== null && minVramGb(recipe.variants) > filters.maxVram) return false;
    if (filters.onlyCompatible && recipe.compatibility.status !== "compatible") return false;
    if (filters.task && !recipe.tasks.includes(filters.task)) return false;
    return true;
  });
}

export const familiesOf = (recipes: RecipeListItem[]) =>
  [...new Set(recipes.map((r) => r.provider))].sort();

export function taskCountsOf(recipes: RecipeListItem[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of recipes.flatMap((r) => r.tasks)) counts[task] = (counts[task] ?? 0) + 1;
  return counts;
}

export function sortRecipes(recipes: RecipeListItem[]): RecipeListItem[] {
  return [...recipes].sort((a, b) => {
    if (a.released_at !== b.released_at) {
      if (a.released_at === null) return 1;
      if (b.released_at === null) return -1;
      return b.released_at.localeCompare(a.released_at);
    }
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
  });
}

export const hasActiveFilters = (filters: RecipeFilters) =>
  JSON.stringify({ ...filters, view: defaultFilters.view }) !== JSON.stringify(defaultFilters);

export function filtersToParams(filters: RecipeFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.search) params.set("q", filters.search);
  if (filters.family) params.set("family", filters.family);
  if (filters.maxVram !== null) params.set("vram", String(filters.maxVram));
  if (filters.onlyCompatible) params.set("compatible", "1");
  if (filters.task) params.set("task", filters.task);
  if (filters.view === "custom") params.set("tab", "custom");
  return params;
}

export function filtersFromParams(params: URLSearchParams): RecipeFilters {
  const vram = Number(params.get("vram"));
  return {
    search: params.get("q") ?? "",
    family: params.get("family") ?? "",
    maxVram: params.has("vram") && Number.isFinite(vram) ? vram : null,
    onlyCompatible: params.get("compatible") === "1",
    task: params.get("task") ?? "",
    view: params.get("tab") === "custom" ? "custom" : "recipes",
  };
}
