import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useRecipeDetail } from "./useRecipeDetail";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const variant = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  model_id: `qwen/${name}`,
  precision: "bf16",
  vram_minimum_gb: 24,
  description: "",
  extra_args: [],
  min_vllm_version: null,
  extra_env: {},
  modelscope_id: null,
  ...over,
});

const detailBody = (over: Record<string, unknown> = {}) => ({
  id: "qwen/qwen3.5-4b",
  title: "Qwen3.5 4B",
  provider: "qwen",
  description: "",
  source_url: "https://example.com/recipe",
  hf_id: "Qwen/Qwen3.5-4B",
  architecture: "qwen3",
  parameter_count: "4B",
  active_parameters: "4B",
  context_length: 32768,
  min_vllm_version: "0.25.0",
  tasks: ["chat"],
  difficulty: "easy",
  base_args: ["--max-model-len", "32768"],
  base_env: {},
  features: {},
  variants: [variant("default"), variant("fp8", { precision: "fp8", vram_minimum_gb: 12 })],
  compatibility: {
    status: "compatible",
    best_variant: "fp8",
    reason_key: null,
    reason_params: null,
    variants: [
      { name: "default", fits: false },
      { name: "fp8", fits: true },
    ],
  },
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useRecipeDetail", () => {
  it("merges fits from compatibility into the matching variant", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/recipes/qwen/qwen3.5-4b",
        status: 200,
        body: detailBody(),
      },
    ]);
    const { result } = renderHook(() => useRecipeDetail("qwen/qwen3.5-4b"), { wrapper });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.variants.map((v) => [v.name, v.fits])).toEqual([
      ["default", false],
      ["fp8", true],
    ]);
    expect(result.current.variants[1].vram_minimum_gb).toBe(12);
    expect(result.current.detail?.source_url).toBe("https://example.com/recipe");
  });

  it("fits is undefined rather than false for a variant missing from compatibility", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/recipes/qwen/qwen3.5-4b",
        status: 200,
        body: detailBody({
          compatibility: {
            status: "unknown",
            best_variant: null,
            reason_key: null,
            reason_params: null,
            variants: [],
          },
        }),
      },
    ]);
    const { result } = renderHook(() => useRecipeDetail("qwen/qwen3.5-4b"), { wrapper });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.variants.every((v) => v.fits === undefined)).toBe(true);
  });

  it("when the query fails, isError is true, detail is null, and variants is empty", async () => {
    mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 500, body: {} },
    ]);
    const { result } = renderHook(() => useRecipeDetail("qwen/qwen3.5-4b"), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isPending).toBe(false);
    expect(result.current.detail).toBeNull();
    expect(result.current.variants).toEqual([]);
  });
});
