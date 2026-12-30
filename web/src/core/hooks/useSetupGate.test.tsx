import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useSetupGate } from "./useSetupGate";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const status = (over: Partial<{ initialized: boolean; authenticated: boolean }> = {}) => ({
  initialized: false,
  authenticated: false,
  username: null,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useSetupGate", () => {
  it("redirects to the home page when logged in", async () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status({ authenticated: true }) },
    ]);
    const { result } = renderHook(() => useSetupGate(), { wrapper });

    await waitFor(() => expect(result.current.redirectTo).toBe("/"));
  });

  it("redirects to the login page when initialized but not logged in", async () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status({ initialized: true }) },
    ]);
    const { result } = renderHook(() => useSetupGate(), { wrapper });

    await waitFor(() => expect(result.current.redirectTo).toBe("/login"));
  });

  it("does not redirect when not initialized, and can advance from welcome to create", async () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 200, body: status() }]);
    const { result } = renderHook(() => useSetupGate(), { wrapper });

    await waitFor(() => expect(result.current.step).toBe("welcome"));
    expect(result.current.redirectTo).toBeNull();

    act(() => {
      result.current.actions.continueToCreate();
    });
    expect(result.current.step).toBe("create");
  });

  it("isPending is true and nothing redirects until the query returns", () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 200, body: status() }]);
    const { result } = renderHook(() => useSetupGate(), { wrapper });

    expect(result.current.isPending).toBe(true);
    expect(result.current.hasError).toBe(false);
    expect(result.current.redirectTo).toBeNull();
  });

  it("when the query fails, hasError is true, nothing redirects, and isPending does not stay true", async () => {
    mockFetch([{ method: "GET", path: "/api/auth/status", status: 500, body: {} }]);
    const { result } = renderHook(() => useSetupGate(), { wrapper });

    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.isPending).toBe(false);
    expect(result.current.redirectTo).toBeNull();
  });

  it("retry runs the query again and normal checks resume on success", async () => {
    let fail = true;
    const fetchMock = vi.fn(async () =>
      fail
        ? new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } })
        : new Response(JSON.stringify(status({ authenticated: true })), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useSetupGate(), { wrapper });
    await waitFor(() => expect(result.current.hasError).toBe(true));

    fail = false;
    act(() => {
      result.current.actions.retry();
    });

    await waitFor(() => expect(result.current.redirectTo).toBe("/"));
    expect(result.current.hasError).toBe(false);
    expect(result.current.isPending).toBe(false);
  });
});
