import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useDeploymentDetail } from "./useDeploymentDetail";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const recipesBody = {
  source: { repo: "r", commit: "c", synced_at: "2026-07-12" },
  recipes: [
    { id: "qwen/qwen3.5-4b", variants: [{ name: "default", model_id: "Qwen/Qwen3.5-4B" }] },
  ],
};

const detail = {
  id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
  image_tag: "t", status: "running", error_key: null, error_params: null, started_at: null,
  api_key: "sk", command: [], model_path: "/m",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDeploymentDetail", () => {
  it("loads the detail and resolves the repo id from the variant", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments/d1", status: 200, body: detail },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    ]);
    const { result } = renderHook(() => useDeploymentDetail("d1"), { wrapper });
    await waitFor(() => expect(result.current.deployment?.id).toBe("d1"));
    await waitFor(() => expect(result.current.repoId).toBe("Qwen/Qwen3.5-4B"));
    expect(result.current.notFound).toBe(false);
    expect(result.current.hasError).toBe(false);
  });

  it("reports 404 as notFound rather than a general load failure", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments/nope", status: 404,
        body: { detail: "deployments.not_found" } },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    ]);
    const { result } = renderHook(() => useDeploymentDetail("nope"), { wrapper });
    await waitFor(() => expect(result.current.notFound).toBe(true));
    expect(result.current.hasError).toBe(false);
    expect(result.current.deployment).toBeNull();
  });

  it("reports other failures as hasError", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments/d1", status: 500, body: { detail: "unknown" } },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    ]);
    const { result } = renderHook(() => useDeploymentDetail("d1"), { wrapper });
    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.notFound).toBe(false);
  });
});
