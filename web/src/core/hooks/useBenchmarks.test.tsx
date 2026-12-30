import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BenchmarkCell, BenchmarkRunDetail } from "../api/benchmarks";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { useBenchmarks } from "./useBenchmarks";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const deployment = (id: string, status: string) => ({
  id, recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: `model-${id}`, engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.25.0", status, error_key: null, error_params: null,
  started_at: null, failure_log: null, failed_at: null, smoke_result: null,
});

const cell = (concurrency: number): BenchmarkCell => ({
  concurrency, prompt_tokens: 512, output_tokens: 256, completed: 10, errored: 0,
  error_rate: 0, ttft_p50_ms: 20, ttft_p95_ms: 30, ttft_p99_ms: 40, itl_p50_ms: 5,
  itl_p95_ms: 6, itl_p99_ms: 7, latency_p50_ms: 900, latency_p95_ms: 1000,
  latency_p99_ms: 1100, output_tps: 100 * concurrency, rps: concurrency,
});

const run = (id: string, over: Partial<BenchmarkRunDetail> = {}): BenchmarkRunDetail => ({
  id, deployment_id: "d1", served_model_name: "model-d1", scenario: "chat",
  prompt_tokens: 512, output_tokens: 256, concurrency_levels: [1, 2],
  seconds_per_level: 60, status: "completed", abort_reason: null, abort_detail: null,
  environment: {}, created_at: "2026-11-16T00:00:00+00:00", finished_at: null,
  cells: [cell(1), cell(2)], progress: null, ...over,
});

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const base = [
  {
    method: "GET", path: "/api/deployments", status: 200,
    body: [deployment("d0", "stopped"), deployment("d1", "running")],
  },
  { method: "GET", path: "/api/benchmarks", status: 200, body: [run("r2"), run("r1")] },
  { method: "GET", path: "/api/benchmarks/r2", status: 200, body: run("r2") },
  { method: "GET", path: "/api/benchmarks/r1", status: 200, body: run("r1") },
];

describe("useBenchmarks", () => {
  it("defaults to the chat scenario and the first running deployment, and selects the latest history entry", async () => {
    mockFetch(base);
    const { result } = renderHook(() => useBenchmarks(), { wrapper });
    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.scenario).toBe("chat");
    expect(result.current.deployments.map((d) => d.id)).toEqual(["d1"]);
    expect(result.current.deploymentId).toBe("d1");
    await waitFor(() => expect(result.current.selectedRun?.id).toBe("r2"));
    expect(result.current.activeRun).toBeNull();
  });

  it("starts the selected scenario after confirmation and switches to the new run", async () => {
    const started = run("r3", { status: "queued", cells: [], scenario: "rag" });
    const fetchMock = mockFetch([
      ...base,
      { method: "POST", path: "/api/benchmarks", status: 201, body: started },
      { method: "GET", path: "/api/benchmarks/r3", status: 200, body: started },
    ]);
    const { result } = renderHook(() => useBenchmarks(), { wrapper });
    await waitFor(() => expect(result.current.deploymentId).toBe("d1"));
    act(() => result.current.actions.selectScenario("rag"));
    act(() => result.current.actions.openStart());
    expect(result.current.confirmingStart).toBe(true);
    await act(() => result.current.actions.submit());
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(post?.[1]?.body as string)).toEqual({ deployment_id: "d1", scenario: "rag" });
    expect(result.current.confirmingStart).toBe(false);
    expect(result.current.selectedRunId).toBe("r3");
    await waitFor(() => expect(FakeEventSource.instances.at(-1)?.url).toBe("/api/benchmarks/r3/stream"));
  });

  it("reports the error key when a run fails to start", async () => {
    mockFetch([
      ...base,
      { method: "POST", path: "/api/benchmarks", status: 409, body: { detail: "benchmarks.busy" } },
    ]);
    const { result } = renderHook(() => useBenchmarks(), { wrapper });
    await waitFor(() => expect(result.current.deploymentId).toBe("d1"));
    await act(() => result.current.actions.submit());
    expect(result.current.errorKey).toBe("benchmarks.busy");
  });

  it("SSE events update progress live and the list is refetched after a terminal state", async () => {
    const running = run("r9", {
      status: "running", cells: [],
      progress: { current_concurrency: 1, level_started_at: null, done: [] },
    });
    const fetchMock = mockFetch([
      base[0],
      { method: "GET", path: "/api/benchmarks", status: 200, body: [running] },
      { method: "GET", path: "/api/benchmarks/r9", status: 200, body: running },
    ]);
    const { result } = renderHook(() => useBenchmarks(), { wrapper });
    await waitFor(() => expect(result.current.activeRun?.id).toBe("r9"));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    act(() =>
      FakeEventSource.instances[0].emit({
        ...running, progress: { current_concurrency: 2, level_started_at: null, done: [cell(1)] },
      }),
    );
    expect(result.current.selectedRun?.progress?.current_concurrency).toBe(2);
    const listCalls = () =>
      fetchMock.mock.calls.filter(([url, init]) =>
        String(url).endsWith("/api/benchmarks") && !init?.method,
      ).length;
    const before = listCalls();
    act(() => FakeEventSource.instances[0].emit(run("r9")));
    expect(FakeEventSource.instances[0].closed).toBe(true);
    await waitFor(() => expect(listCalls()).toBeGreaterThan(before));
  });

  it("cancels a run in progress", async () => {
    const running = run("r9", { status: "running", cells: [] });
    const fetchMock = mockFetch([
      base[0],
      { method: "GET", path: "/api/benchmarks", status: 200, body: [running] },
      { method: "GET", path: "/api/benchmarks/r9", status: 200, body: running },
      {
        method: "POST", path: "/api/benchmarks/r9/cancel", status: 200,
        body: run("r9", { status: "canceled", abort_reason: "user_aborted", cells: [] }),
      },
    ]);
    const { result } = renderHook(() => useBenchmarks(), { wrapper });
    await waitFor(() => expect(result.current.activeRun?.id).toBe("r9"));
    await act(() => result.current.actions.cancel());
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/r9/cancel"))).toBe(true);
  });

  it("deletes a history entry after confirmation", async () => {
    const fetchMock = mockFetch([
      ...base,
      { method: "DELETE", path: "/api/benchmarks/r1", status: 204, body: null },
    ]);
    const { result } = renderHook(() => useBenchmarks(), { wrapper });
    await waitFor(() => expect(result.current.runs).toHaveLength(2));
    act(() => result.current.actions.openDelete("r1"));
    expect(result.current.confirmingDeleteId).toBe("r1");
    await act(() => result.current.actions.confirmDelete());
    expect(
      fetchMock.mock.calls.some(
        ([url, init]) => String(url).endsWith("/api/benchmarks/r1") && init?.method === "DELETE",
      ),
    ).toBe(true);
    expect(result.current.confirmingDeleteId).toBeNull();
  });

  it("polls the list while a run is active so it settles even when another run is selected", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const running = run("r2", { status: "running", cells: [] });
      const list = { method: "GET", path: "/api/benchmarks", status: 200, body: [running, run("r1")] };
      const fetchMock = mockFetch([
        list,
        base[0],
        { method: "GET", path: "/api/benchmarks/r2", status: 200, body: running },
        base[3],
      ]);
      const { result } = renderHook(() => useBenchmarks(), { wrapper });
      await waitFor(() => expect(result.current.activeRun?.id).toBe("r2"));
      act(() => result.current.actions.selectRun("r1"));
      list.body = [run("r2"), run("r1")];
      await act(() => vi.advanceTimersByTimeAsync(5000));
      await waitFor(() => expect(result.current.activeRun).toBeNull());

      const settled = fetchMock.mock.calls.length;
      await act(() => vi.advanceTimersByTimeAsync(20_000));
      expect(fetchMock.mock.calls).toHaveLength(settled);
    } finally {
      vi.useRealTimers();
    }
  });
});
