import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useDeploymentMetrics, useGpuHistory } from "./useMetricsHistory";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const series = { timestamps: [1, 2], series: { output_tps: [null, 3] } };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDeploymentMetrics", () => {
  it("defaults to 15m and refetches with the new range after switching", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/deployments/d1/metrics?range=15m", status: 200, body: series },
      { method: "GET", path: "/api/deployments/d1/metrics?range=1h", status: 200, body: series },
    ]);
    const { result } = renderHook(() => useDeploymentMetrics("d1"), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(series));
    expect(result.current.range).toBe("15m");

    act(() => result.current.actions.selectRange("1h"));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("range=1h"))).toBe(true),
    );
    expect(result.current.range).toBe("1h");
  });

  it("sends no request when id is null", () => {
    const fetchMock = mockFetch([]);
    renderHook(() => useDeploymentMetrics(null), { wrapper });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("isError is true when the request fails", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments/d1/metrics?range=15m", status: 500, body: {} },
    ]);
    const { result } = renderHook(() => useDeploymentMetrics("d1"), { wrapper });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});

describe("useGpuHistory", () => {
  it("fetches the history of the given GPU", async () => {
    mockFetch([
      { method: "GET", path: "/api/hardware/gpus/1/history?range=15m", status: 200, body: series },
    ]);
    const { result } = renderHook(() => useGpuHistory(1), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual(series));
  });
});
