import { getJson, postJson, request } from "./http";

export interface VariantSummary {
  name: string;
  model_id: string;
  precision: string;
  vram_minimum_gb: number;
  modelscope_id: string | null;
}

export interface VariantFit {
  name: string;
  fits: boolean;
}

export interface Compatibility {
  status: "compatible" | "incompatible" | "unknown";
  best_variant: string | null;
  reason_key: string | null;
  reason_params: Record<string, number> | null;
  variants: VariantFit[];
}

export interface RecipeListItem {
  id: string;
  title: string;
  hf_id: string;
  provider: string;
  description: string;
  parameter_count: string;
  active_parameters: string;
  architecture: string;
  context_length: number;
  min_vllm_version: string | null;
  tasks: string[];
  source_url: string;
  released_at: string | null;
  custom: boolean;
  variants: VariantSummary[];
  compatibility: Compatibility;
}

export interface SnapshotSource {
  repo: string;
  commit: string;
  synced_at: string;
}

export interface RecipeListResponse {
  source: SnapshotSource;
  recipes: RecipeListItem[];
}

export interface RecipeFeature {
  description: string;
  args: string[];
}

export interface RecipeVariant {
  name: string;
  model_id: string;
  precision: string;
  vram_minimum_gb: number;
  description: string;
  extra_args: string[];
  min_vllm_version: string | null;
  extra_env: Record<string, string>;
  modelscope_id: string | null;
  thinking_default?: boolean | null;
}

export interface RecipeDetail {
  id: string;
  title: string;
  provider: string;
  description: string;
  source_url: string;
  hf_id: string;
  architecture: string;
  parameter_count: string;
  active_parameters: string;
  context_length: number;
  min_vllm_version: string | null;
  tasks: string[];
  difficulty: string;
  base_args: string[];
  base_env: Record<string, string>;
  features: Record<string, RecipeFeature>;
  variants: RecipeVariant[];
  released_at: string | null;
  custom: boolean;
  compatibility: Compatibility;
}

export type CustomModelSource = "hf" | "modelscope" | "local";

export interface CustomModelInput {
  source: CustomModelSource;
  repo_id?: string;
  revision?: string;
  local_path?: string;
  name?: string;
  context_length?: number;
  vram_reference_gb?: number;
}

export interface CustomModelCreated {
  id: string;
  duplicate: boolean;
}

export interface WeightCheck {
  state: "ok" | "empty" | "incomplete";
  missing: string[];
}

export const fetchRecipes = () => getJson<RecipeListResponse>("/api/recipes");
export const fetchRecipe = (id: string) => getJson<RecipeDetail>(`/api/recipes/${id}`);

export const createCustomModel = (body: CustomModelInput) =>
  postJson<CustomModelCreated>("/api/recipes/custom", body);
export const checkWeights = (path: string) =>
  postJson<WeightCheck>("/api/recipes/custom/check-weights", { path });
export async function deleteCustomModel(id: string): Promise<void> {
  await request(`/api/recipes/${id}`, { method: "DELETE" });
}

export const minVramGb = (variants: VariantSummary[]) =>
  Math.min(...variants.map((v) => v.vram_minimum_gb));

export const defaultServedModelName = (modelId: string) => modelId.split("/").pop() ?? modelId;

export function formatContext(length: number): string {
  return length >= 1024 ? `${Math.round(length / 1024)}K` : String(length);
}
