import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useDeleteCustomModel } from "./useDeleteCustomModel";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDeleteCustomModel", () => {
  it("sends DELETE after confirmation, closes the dialog, and calls onDeleted", async () => {
    const onDeleted = vi.fn();
    const fetchMock = mockFetch([
      { method: "DELETE", path: "/api/recipes/custom/abc", status: 200, body: null },
    ]);
    const { result } = renderHook(() => useDeleteCustomModel("custom/abc", onDeleted), { wrapper });
    act(() => result.current.actions.openDelete());
    expect(result.current.isOpen).toBe(true);

    await act(() => result.current.actions.confirmDelete());

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/recipes/custom/abc", expect.objectContaining({ method: "DELETE" }),
    );
    expect(onDeleted).toHaveBeenCalledOnce();
    expect(result.current.isOpen).toBe(false);
  });

  it("keeps the dialog open with an error key while deployments still use the model, and clears it on close", async () => {
    const onDeleted = vi.fn();
    mockFetch([
      { method: "DELETE", path: "/api/recipes/custom/abc", status: 409,
        body: { detail: "recipes.custom.in_use" } },
    ]);
    const { result } = renderHook(() => useDeleteCustomModel("custom/abc", onDeleted), { wrapper });
    act(() => result.current.actions.openDelete());
    await act(() => result.current.actions.confirmDelete());

    await waitFor(() => expect(result.current.errorKey).toBe("recipes.custom.in_use"));
    expect(result.current.isOpen).toBe(true);
    expect(onDeleted).not.toHaveBeenCalled();

    act(() => result.current.actions.closeDelete());
    expect(result.current.errorKey).toBeNull();
  });
});
