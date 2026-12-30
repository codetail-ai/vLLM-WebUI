import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { parametersQueryKey } from "../api/parameters";
import { defaultFilters } from "../lib/filter";
import { useBenchmarks } from "./useBenchmarks";
import { useDashboard } from "./useDashboard";
import { useDeploymentsList } from "./useDeploymentsList";
import { useGpuHistory } from "./useMetricsHistory";
import { useRecipeDetail } from "./useRecipeDetail";
import { useRecipesList } from "./useRecipesList";
import { useSystemParameters } from "./useSystemParameters";

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a failed background refetch", () => {
  it.each<[string, () => { isError: boolean }, unknown[], unknown]>([
    ["useDashboard", () => useDashboard(), ["deployments"], []],
    ["useDeploymentsList", () => useDeploymentsList(), ["deployments"], []],
    ["useBenchmarks", () => useBenchmarks(), ["benchmarks"], []],
    ["useRecipesList", () => useRecipesList(6, defaultFilters, () => {}), ["recipes"], { recipes: [] }],
    [
      "useRecipeDetail", () => useRecipeDetail("r"), ["recipe", "r"],
      { variants: [], compatibility: { variants: [] } },
    ],
    ["useGpuHistory", () => useGpuHistory(0), ["metrics", "gpu", 0, "15m"], {}],
    ["useSystemParameters", () => useSystemParameters(), [...parametersQueryKey], []],
  ])("%s keeps showing the data it already has", async (_name, hook, queryKey, data) => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["deployments"], []);
    queryClient.setQueryData(queryKey, data);
    mockFetch([]);
    const { result } = renderHook(hook, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(queryClient.getQueryState(queryKey)?.status).toBe("error"));
    await act(async () => {});
    expect(result.current.isError).toBe(false);
  });

  it("useRecipesList still reports success, so the catalog stays on screen", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    queryClient.setQueryData(["recipes"], { recipes: [] });
    mockFetch([]);
    const { result } = renderHook(() => useRecipesList(6, defaultFilters, () => {}), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      ),
    });
    await waitFor(() => expect(queryClient.getQueryState(["recipes"])?.status).toBe("error"));
    await act(async () => {});
    expect(result.current.isSuccess).toBe(true);
  });
});
