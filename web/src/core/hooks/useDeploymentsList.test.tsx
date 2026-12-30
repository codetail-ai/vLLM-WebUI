import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useDeploymentsList } from "./useDeploymentsList";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const deployment = {
  id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.25.0", status: "stopped" as const,
  error_key: null, error_params: null, started_at: null,
};

const recipesBody = {
  source: { repo: "r", commit: "c", synced_at: "2026-07-12" },
  recipes: [
    {
      id: "qwen/qwen3.5-4b", title: "Qwen3.5 4B", provider: "Qwen",
      parameter_count: "4B", architecture: "dense", context_length: 32768,
      min_vllm_version: "0.23.0", tasks: ["text"], source_url: "https://x",
      variants: [
        { name: "default", model_id: "Qwen/Qwen3.5-4B", precision: "bf16", vram_minimum_gb: 10 },
      ],
      compatibility: {
        status: "compatible", best_variant: null, reason_key: null,
        reason_params: null, variants: [],
      },
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDeploymentsList", () => {
  it("returns the deployment list and clears pending after loading", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [deployment] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    ]);
    const { result } = renderHook(() => useDeploymentsList(), { wrapper });

    expect(result.current.isPending).toBe(true);
    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0].id).toBe("d1");
    expect(result.current.isError).toBe(false);
  });

  it("repoIdFor resolves model_id from the recipe variant", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [deployment] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    ]);
    const { result } = renderHook(() => useDeploymentsList(), { wrapper });

    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    await waitFor(() =>
      expect(result.current.actions.repoIdFor("qwen/qwen3.5-4b", "default")).toBe(
        "Qwen/Qwen3.5-4B",
      ),
    );
  });

  it("repoIdFor falls back to recipeId when no variant matches", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    ]);
    const { result } = renderHook(() => useDeploymentsList(), { wrapper });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.actions.repoIdFor("unknown/recipe", "default")).toBe("unknown/recipe");
  });

  it("isError is true and rows is an empty array when the list request fails", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 500, body: { detail: "boom" } },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    ]);
    const { result } = renderHook(() => useDeploymentsList(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.rows).toEqual([]);
  });
});
