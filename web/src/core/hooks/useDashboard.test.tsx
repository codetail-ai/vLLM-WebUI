import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { useDashboard } from "./useDashboard";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const deployment = {
  id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.25.0", status: "running" as const,
  error_key: null, error_params: null, started_at: "2026-07-20T00:00:00Z",
};

const hardwareBody = {
  status: "ok",
  gpus: [{ index: 0, name: "NVIDIA RTX 4090", vram_total_gb: 24 }],
  error_key: null,
};

const recipesBody = {
  source: { repo: "r", commit: "c", synced_at: "2026-07-12" },
  recipes: [],
};

function mockAll(deploymentsStatus = 200, deploymentsBody: unknown = [deployment]) {
  return mockFetch([
    { method: "GET", path: "/api/deployments", status: deploymentsStatus, body: deploymentsBody },
    { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    { method: "GET", path: "/api/metrics/services", status: 200, body: metricsBody },
  ]);
}

const metricsBody = {
  services: [{
    deployment_id: "d1", output_tps: 42, input_tps: 10, rps: 1, ttft_p95_ms: 120,
    waiting: 0, running: 1, kv_cache_pct: 30, sampled_at: 1, vram_used_gb: null, vram_allocated_gb: null,
  }],
  summary: { output_tps: 42, ttft_avg_ms: 80 },
};

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDashboard", () => {
  it("returns the deployment list and hardware info after loading", async () => {
    mockAll();
    const { result } = renderHook(() => useDashboard(), { wrapper });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0].id).toBe("d1");
    expect(result.current.hardware?.status).toBe("ok");
    expect(result.current.isError).toBe(false);
  });

  it("stream values override the initial GET values once SSE has data", async () => {
    mockAll();
    const { result } = renderHook(() => useDashboard(), { wrapper });
    await waitFor(() => expect(result.current.hardware?.status).toBe("ok"));

    FakeEventSource.instances[0].emit({
      status: "ok",
      gpus: [{ index: 0, name: "NVIDIA RTX 4090", vram_total_gb: 24, utilization_pct: 77 }],
      error_key: null,
    });

    await waitFor(() =>
      expect(result.current.hardware?.gpus[0].utilization_pct).toBe(77),
    );
  });

  it("isError is true and rows is an empty array when the deployment list request fails", async () => {
    mockAll(500, { detail: "boom" });
    const { result } = renderHook(() => useDashboard(), { wrapper });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.rows).toEqual([]);
  });

  it("returns metrics for each deployment and a summary, indexed by id", async () => {
    mockAll();
    const { result } = renderHook(() => useDashboard(), { wrapper });
    await waitFor(() => expect(result.current.metricsSummary).not.toBeNull());
    expect(result.current.serviceMetrics.d1.output_tps).toBe(42);
    expect(result.current.metricsSummary).toEqual({ output_tps: 42, ttft_avg_ms: 80 });
  });

  it("failed deployments appear in the attention list", async () => {
    mockAll(200, [{ ...deployment, status: "failed", error_key: "deployments.error.runtime_oom" }]);
    const { result } = renderHook(() => useDashboard(), { wrapper });
    await waitFor(() => expect(result.current.attention).toHaveLength(1));
    expect(result.current.attention[0].kind).toBe("deploymentFailed");
  });

  it("retryLoad refetches the deployment list", async () => {
    const fetchMock = mockAll();
    const { result } = renderHook(() => useDashboard(), { wrapper });
    await waitFor(() => expect(result.current.isPending).toBe(false));
    const before = fetchMock.mock.calls.filter(([u]) =>
      String(u).endsWith("/api/deployments"),
    ).length;

    result.current.actions.retryLoad();

    await waitFor(() => {
      const after = fetchMock.mock.calls.filter(([u]) =>
        String(u).endsWith("/api/deployments"),
      ).length;
      expect(after).toBeGreaterThan(before);
    });
  });
});
