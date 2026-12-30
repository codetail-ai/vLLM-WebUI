import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useLocalPathRegister } from "./useLocalPathRegister";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const args = (onRegistered = vi.fn()) => ({
  recipeId: "qwen/qwen3.5-4b",
  variantName: "default",
  onRegistered,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useLocalPathRegister", () => {
  it("canSubmit is false when the path is empty", () => {
    mockFetch([]);
    const { result } = renderHook(() => useLocalPathRegister(args()), { wrapper });

    expect(result.current.canSubmit).toBe(false);

    act(() => {
      result.current.actions.setPath("/models/qwen");
    });

    expect(result.current.canSubmit).toBe(true);
  });

  it("calls onRegistered with the returned download after registration succeeds", async () => {
    const onRegistered = vi.fn();
    mockFetch([
      {
        method: "POST",
        path: "/api/models/local",
        status: 200,
        body: { id: "dl1", status: "completed" },
      },
    ]);
    const { result } = renderHook(() => useLocalPathRegister(args(onRegistered)), { wrapper });

    act(() => {
      result.current.actions.setPath("/models/qwen");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() =>
      expect(onRegistered).toHaveBeenCalledWith(expect.objectContaining({ id: "dl1" })),
    );
  });

  it("gives the API error key when the integrity check fails", async () => {
    mockFetch([
      {
        method: "POST",
        path: "/api/models/local",
        status: 422,
        body: { detail: "models.local.missing_files" },
      },
    ]);
    const { result } = renderHook(() => useLocalPathRegister(args()), { wrapper });

    act(() => {
      result.current.actions.setPath("/models/broken");
    });
    act(() => {
      result.current.actions.submit();
    });

    await waitFor(() => expect(result.current.errorKey).toBe("models.local.missing_files"));
  });
});
