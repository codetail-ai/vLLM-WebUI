import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultFilters, type RecipeFilters } from "../lib/filter";
import { mockFetch } from "../../test/mockFetch";
import { useRecipesList } from "./useRecipesList";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function recipe(id: string, provider: string, extra: Record<string, unknown> = {}) {
  return {
    id, title: id, hf_id: `${provider}/${id}`, provider, description: "",
    parameter_count: "4B", active_parameters: "4B", architecture: "dense", context_length: 32768,
    min_vllm_version: "0.23.0", tasks: ["text"], source_url: "https://x",
    released_at: null, custom: false, ...extra,
    variants: [
      {
        name: "default", model_id: `${provider}/${id}`, precision: "bf16", vram_minimum_gb: 10,
        modelscope_id: null,
      },
    ],
    compatibility: {
      status: "compatible", best_variant: null, reason_key: null,
      reason_params: null, variants: [],
    },
  };
}

const recipesBody = {
  source: { repo: "r", commit: "c", synced_at: "2026-07-12" },
  recipes: [
    recipe("a", "Qwen"),
    recipe("b", "Qwen", { released_at: "2026-01-01" }),
    recipe("c", "Meta", { tasks: ["multimodal", "text"] }),
    recipe("custom/x", "acme", { custom: true, tasks: [] }),
  ],
};

const hardwareBody = {
  status: "ok",
  gpus: [{ index: 0, name: "NVIDIA RTX 4090", vram_total_gb: 24 }],
  total_vram_gb: 24,
  driver_version: "550.54.14",
  error_key: null,
};

function mockAll() {
  return mockFetch([
    { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
  ]);
}

function useStatefulList(pageSize: number, initial: RecipeFilters = defaultFilters) {
  const [filters, setFilters] = useState(initial);
  return useRecipesList(pageSize, filters, setFilters);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useRecipesList", () => {
  it("returns recipes after loading, paginated by the given pageSize", async () => {
    mockAll();
    const { result } = renderHook(() => useStatefulList(2), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.visible).toHaveLength(3);
    expect(result.current.pageItems).toHaveLength(2);
    expect(result.current.pageCount).toBe(2);
    expect(result.current.rangeFrom).toBe(1);
    expect(result.current.rangeTo).toBe(2);
  });

  it("returns the items and correct range for a page after paging", async () => {
    mockAll();
    const { result } = renderHook(() => useStatefulList(2), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    act(() => {
      result.current.actions.setPage(2);
    });

    expect(result.current.page).toBe(2);
    expect(result.current.pageItems).toHaveLength(1);
    expect(result.current.rangeFrom).toBe(3);
    expect(result.current.rangeTo).toBe(3);
  });

  it("returns to the first page when a filter changes", async () => {
    mockAll();
    const { result } = renderHook(() => useStatefulList(2), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    act(() => {
      result.current.actions.setPage(2);
    });
    expect(result.current.page).toBe(2);

    act(() => {
      result.current.actions.setFilters({ ...result.current.filters, family: "Meta" });
    });

    expect(result.current.page).toBe(1);
    expect(result.current.visible).toHaveLength(1);
    expect(result.current.visible[0].id).toBe("c");
  });

  it("clamps the current page to the last page when a larger pageSize reduces the page count", async () => {
    mockAll();
    const { result, rerender } = renderHook(({ size }) => useStatefulList(size), {
      wrapper,
      initialProps: { size: 1 },
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    act(() => {
      result.current.actions.setPage(3);
    });
    expect(result.current.page).toBe(3);

    rerender({ size: 3 });

    expect(result.current.page).toBe(1);
    expect(result.current.pageItems).toHaveLength(3);
    expect(result.current.rangeFrom).toBe(1);
    expect(result.current.rangeTo).toBe(3);
  });

  it("opening and closing the detail resolves the recipe by id", async () => {
    mockAll();
    const { result } = renderHook(() => useStatefulList(10), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    act(() => {
      result.current.actions.openDetail("b");
    });
    expect(result.current.detailRecipe?.id).toBe("b");

    act(() => {
      result.current.actions.closeDetail();
    });
    expect(result.current.detailRecipe).toBeNull();
  });

  it("sorts by release date descending, and by name when there is no release date", async () => {
    mockAll();
    const { result } = renderHook(() => useStatefulList(10), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.visible.map((r) => r.id)).toEqual(["b", "a", "c"]);
  });

  it("task counts cover only the current tab, and clearing filters keeps the tab", async () => {
    mockAll();
    const { result } = renderHook(
      () => useStatefulList(10, { ...defaultFilters, task: "multimodal" }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.taskCounts).toEqual({ text: 3, multimodal: 1 });
    expect(result.current.viewTotal).toBe(3);
    expect(result.current.visible.map((r) => r.id)).toEqual(["c"]);
    expect(result.current.hasActiveFilters).toBe(true);

    act(() => {
      result.current.actions.setFilters({ ...result.current.filters, view: "custom" });
    });
    act(() => {
      result.current.actions.clearFilters();
    });
    expect(result.current.filters).toEqual({ ...defaultFilters, view: "custom" });
    expect(result.current.visible.map((r) => r.id)).toEqual(["custom/x"]);
    expect(result.current.families).toEqual(["acme"]);
  });
});
