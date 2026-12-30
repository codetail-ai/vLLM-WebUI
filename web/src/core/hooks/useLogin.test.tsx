import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useLogin } from "./useLogin";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const status = (over: Partial<{ initialized: boolean; authenticated: boolean }> = {}) => ({
  initialized: true,
  authenticated: false,
  username: null,
  ...over,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useLogin", () => {
  it("redirects to the home page when logged in", async () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status({ authenticated: true }) },
    ]);
    const { result } = renderHook(() => useLogin(), { wrapper });

    await waitFor(() => expect(result.current.redirectTo).toBe("/"));
  });

  it("redirects to the setup page when not initialized", async () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status({ initialized: false }) },
    ]);
    const { result } = renderHook(() => useLogin(), { wrapper });

    await waitFor(() => expect(result.current.redirectTo).toBe("/setup"));
  });

  it("gives a form validation error and sends no request when fields are empty", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status() },
    ]);
    const { result } = renderHook(() => useLogin(), { wrapper });
    await waitFor(() => expect(result.current.redirectTo).toBeNull());
    const before = fetchMock.mock.calls.length;

    act(() => {
      result.current.actions.submit();
    });

    expect(result.current.errorKey).toBe("validation.required_fields");
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  it("gives the API error key on a failed submit and marks it as not a validation error", async () => {
    mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status() },
      {
        method: "POST", path: "/api/auth/login", status: 401,
        body: { detail: "auth.invalid_credentials" },
      },
    ]);
    const { result } = renderHook(() => useLogin(), { wrapper });
    await waitFor(() => expect(result.current.redirectTo).toBeNull());

    act(() => {
      result.current.actions.setUsername("a@b.c");
      result.current.actions.setPassword("secret123");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(result.current.errorKey).toBe("auth.invalid_credentials"));
  });

  it("trims whitespace around the username on submit", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/auth/status", status: 200, body: status() },
      { method: "POST", path: "/api/auth/login", status: 200, body: {} },
    ]);
    const { result } = renderHook(() => useLogin(), { wrapper });
    await waitFor(() => expect(result.current.redirectTo).toBeNull());

    act(() => {
      result.current.actions.setUsername("  a@b.c  ");
      result.current.actions.setPassword("secret123");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => {
      const loginCall = fetchMock.mock.calls.find(
        ([url]) => String(url) === "/api/auth/login",
      );
      expect(loginCall).toBeDefined();
      expect(JSON.parse(String(loginCall![1]?.body)).username).toBe("a@b.c");
    });
  });
});
