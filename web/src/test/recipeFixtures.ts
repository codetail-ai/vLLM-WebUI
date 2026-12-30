import type { HardwareInfo } from "../core/api/hardware";
import type { Compatibility, RecipeListItem } from "../core/api/recipes";

export function makeCompatibility(overrides: Partial<Compatibility> = {}): Compatibility {
  return {
    status: "compatible",
    best_variant: "default",
    reason_key: null,
    reason_params: null,
    variants: [{ name: "default", fits: true }],
    ...overrides,
  };
}

export function makeRecipe(overrides: Partial<RecipeListItem> = {}): RecipeListItem {
  return {
    id: "qwen/qwen3.5-4b",
    title: "Qwen3.5-4B",
    hf_id: "Qwen/Qwen3.5-4B",
    provider: "Qwen",
    description: "Qwen3.5 compact dense model",
    parameter_count: "4B",
    active_parameters: "4B",
    architecture: "dense",
    context_length: 262144,
    min_vllm_version: "0.17.0",
    tasks: ["text"],
    source_url: "https://recipes.vllm.ai/Qwen/Qwen3.5-4B",
    released_at: null,
    custom: false,
    variants: [
      {
        name: "default", model_id: "Qwen/Qwen3.5-4B", precision: "bf16", vram_minimum_gb: 10,
        modelscope_id: null,
      },
    ],
    compatibility: makeCompatibility(),
    ...overrides,
  };
}

export function makeHardware(overrides: Partial<HardwareInfo> = {}): HardwareInfo {
  return {
    status: "ok",
    gpus: [
      {
        index: 0, name: "NVIDIA GeForce RTX 4090",
        vram_total_mb: 24576, vram_used_mb: 0,
        utilization_pct: 35, temperature_c: 45,
        uuid: null, power_w: null, power_limit_w: null,
      },
    ],
    total_vram_gb: 24,
    driver_version: "560.35.03",
    error_key: null,
    ...overrides,
  };
}
