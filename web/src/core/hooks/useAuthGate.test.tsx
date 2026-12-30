import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { getJson } from "../api/http";
import { useAuthGate } from "./useAuthGate";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const status = (over: Partial<{ initialized: boolean; authenticated: boolean }> = {}) => ({
  initialized: true,
  authenticated: true,
  username: "operator1",
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useAuthGate", () => {
  it("redirects to first-time setup when not initialized", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/auth/status",
        status: 200,
        body: status({ initialized: false }),
      },
    ]);
    const { result } = renderHook(() => useAuthGate(), { wrapper });

    await waitFor(() => expect(result.current.redirectTo).toBe("/setup"));
  });

  it("redirects to the login page when initialized but not logged in", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/auth/status",
        status: 200,
        body: status({ authenticated: false }),
      },
    ]);
    const { result } = renderHook(() => useAuthGate(), { wrapper });

    await waitFor(() => expect(result.current.redirectTo).toBe("/login"));
  });

  it("does not redirect when logged in", async () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 200, body: status() }]);
    const { result } = renderHook(() => useAuthGate(), { wrapper });

    await waitFor(() => expect(result.current.isPending).toBe(false));
    expect(result.current.redirectTo).toBeNull();
  });

  it("isPending is true and nothing redirects until the query returns", () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 200, body: status() }]);
    const { result } = renderHook(() => useAuthGate(), { wrapper });

    expect(result.current.isPending).toBe(true);
    expect(result.current.redirectTo).toBeNull();
  });

  it("when the query fails, hasError is true, nothing redirects, and isPending does not stay true", async () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 500, body: {} }]);
    const { result } = renderHook(() => useAuthGate(), { wrapper });

    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.isPending).toBe(false);
    expect(result.current.redirectTo).toBeNull();
  });

  it("retry runs the query again and normal checks resume on success", async () => {
    let fail = true;
    const fetchMock = vi.fn(async () =>
      fail
        ? new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify(status()), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useAuthGate(), { wrapper });
    await waitFor(() => expect(result.current.hasError).toBe(true));

    fail = false;
    act(() => {
      result.current.actions.retry();
    });

    await waitFor(() => expect(result.current.hasError).toBe(false));
    expect(result.current.isPending).toBe(false);
    expect(result.current.redirectTo).toBeNull();
  });

  it("rechecks the session and redirects to login when any request returns auth.unauthorized", async () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 200, body: status() }]);
    const { result } = renderHook(() => useAuthGate(), { wrapper });
    await waitFor(() => expect(result.current.isPending).toBe(false));

    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status({ authenticated: false }) },
      { method: "GET", path: "/api/deployments", status: 401, body: { detail: "auth.unauthorized" } },
    ]);
    await expect(getJson("/api/deployments")).rejects.toMatchObject({ status: 401 });
    await waitFor(() => expect(result.current.redirectTo).toBe("/login"));
  });

  it("does not recheck the session for a 401 with another meaning", async () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 200, body: status() }]);
    const { result } = renderHook(() => useAuthGate(), { wrapper });
    await waitFor(() => expect(result.current.isPending).toBe(false));

    const fetchMock = mockFetch([
      { method: "GET", path: "/api/gated", status: 401, body: { detail: "models.gated" } },
    ]);
    await expect(getJson("/api/gated")).rejects.toMatchObject({ status: 401 });
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
