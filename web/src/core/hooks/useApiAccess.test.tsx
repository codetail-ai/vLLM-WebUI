import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useApiAccess } from "./useApiAccess";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const detail = {
  id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.25.0", status: "running" as const,
  error_key: null, error_params: null, started_at: "2026-07-20T00:00:00Z",
  api_key: "sk-abc123",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useApiAccess", () => {
  it("apiKey is null until detail loads, then the key and model name are returned", async () => {
    mockFetch([{ method: "GET", path: "/api/deployments/d1", status: 200, body: detail }]);
    const { result } = renderHook(() => useApiAccess("d1", 8100, () => {}), { wrapper });

    expect(result.current.apiKey).toBeNull();
    await waitFor(() => expect(result.current.apiKey).toBe("sk-abc123"));
    expect(result.current.servedModelName).toBe("qwen3.5-4b");
  });

  it("baseUrl is derived from the host and port", async () => {
    mockFetch([{ method: "GET", path: "/api/deployments/d1", status: 200, body: detail }]);
    const { result } = renderHook(() => useApiAccess("d1", 8100, () => {}), { wrapper });

    expect(result.current.baseUrl).toBe(`http://${window.location.hostname}:8100/v1`);
  });

  it("tells the caller to refetch the list after the key is regenerated", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments/d1", status: 200, body: detail },
      { method: "POST", path: "/api/deployments/d1/regenerate-key", status: 200, body: detail },
    ]);
    const onChanged = vi.fn();
    const { result } = renderHook(() => useApiAccess("d1", 8100, onChanged), { wrapper });

    await waitFor(() => expect(result.current.apiKey).toBe("sk-abc123"));
    await act(async () => {
      await result.current.actions.regenerate();
    });

    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(result.current.errorKey).toBeNull();
  });

  it("on failure stores the error key rather than translated text and does not trigger a refetch", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments/d1", status: 200, body: detail },
      {
        method: "POST", path: "/api/deployments/d1/regenerate-key", status: 500,
        body: { detail: "deployments.regenerate_failed" },
      },
    ]);
    const onChanged = vi.fn();
    const { result } = renderHook(() => useApiAccess("d1", 8100, onChanged), { wrapper });

    await waitFor(() => expect(result.current.apiKey).toBe("sk-abc123"));
    await act(async () => {
      await result.current.actions.regenerate();
    });

    expect(result.current.errorKey).toBe("deployments.regenerate_failed");
    expect(onChanged).not.toHaveBeenCalled();
  });
});
