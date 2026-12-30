import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useCreateAccount } from "./useCreateAccount";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useCreateAccount", () => {
  it("gives a validation error key and sends no request when the password and confirmation differ", () => {
    const fetchMock = mockFetch([]);
    const { result } = renderHook(() => useCreateAccount(), { wrapper });

    act(() => {
      result.current.actions.setUsername("a@b.c");
      result.current.actions.setPassword("correct-horse-8");
      result.current.actions.setConfirm("different-pass");
    });
    act(() => {
      result.current.actions.submit();
    });

    expect(result.current.errorKey).toBe("validation.password_mismatch");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("editing the password after submitting clears the mismatch message without waiting for the next submit", () => {
    mockFetch([]);
    const { result } = renderHook(() => useCreateAccount(), { wrapper });

    act(() => {
      result.current.actions.setPassword("correct-horse-8");
      result.current.actions.setConfirm("different-pass");
    });
    act(() => {
      result.current.actions.submit();
    });
    expect(result.current.errorKey).toBe("validation.password_mismatch");

    act(() => {
      result.current.actions.setConfirm("correct-horse-");
    });
    expect(result.current.errorKey).toBeNull();
  });

  it("confirmMatches is true when the confirmation equals the password and false when blank", () => {
    mockFetch([]);
    const { result } = renderHook(() => useCreateAccount(), { wrapper });

    expect(result.current.confirmMatches).toBe(false);

    act(() => {
      result.current.actions.setPassword("correct-horse-8");
      result.current.actions.setConfirm("correct-horse-8");
    });

    expect(result.current.confirmMatches).toBe(true);
  });

  it("trims whitespace around the username on submit", async () => {
    const fetchMock = mockFetch([
      { method: "POST", path: "/api/auth/setup", status: 200, body: {} },
    ]);
    const { result } = renderHook(() => useCreateAccount(), { wrapper });

    act(() => {
      result.current.actions.setUsername("  a@b.c  ");
      result.current.actions.setPassword("correct-horse-8");
      result.current.actions.setConfirm("correct-horse-8");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url) === "/api/auth/setup");
      expect(call).toBeDefined();
      expect(JSON.parse(String(call![1]?.body)).username).toBe("a@b.c");
    });
  });

  it("gives the API error key on a failed submit", async () => {
    mockFetch([
      {
        method: "POST",
        path: "/api/auth/setup",
        status: 422,
        body: { detail: "auth.username_invalid" },
      },
    ]);
    const { result } = renderHook(() => useCreateAccount(), { wrapper });

    act(() => {
      result.current.actions.setUsername("bad name");
      result.current.actions.setPassword("correct-horse-8");
      result.current.actions.setConfirm("correct-horse-8");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(result.current.errorKey).toBe("auth.username_invalid"));
  });
});
