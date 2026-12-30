import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useLogoutAll } from "./useLogoutAll";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useLogoutAll", () => {
  it("calls the logout-all endpoint", async () => {
    const fetchMock = mockFetch([
      { method: "POST", path: "/api/auth/logout-all", status: 200, body: { status: "ok" } },
    ]);
    const { result } = renderHook(() => useLogoutAll(), { wrapper });
    await act(() => result.current.actions.logoutAll());
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/logout-all",
      expect.objectContaining({ method: "POST" }),
    );
    expect(result.current.errorKey).toBeNull();
  });

  it("gives the error key on failure", async () => {
    mockFetch([
      { method: "POST", path: "/api/auth/logout-all", status: 401, body: { detail: "auth.unauthorized" } },
    ]);
    const { result } = renderHook(() => useLogoutAll(), { wrapper });
    await act(() => result.current.actions.logoutAll());
    expect(result.current.errorKey).toBe("auth.unauthorized");
  });
});
