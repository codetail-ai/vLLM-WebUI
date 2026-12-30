import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { useRegisterCustomModel } from "./useRegisterCustomModel";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function bodyOf(fetchMock: ReturnType<typeof mockFetch>, path: string) {
  const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith(path));
  return JSON.parse(String(call?.[1]?.body));
}

describe("useRegisterCustomModel", () => {
  it("a remote source needs a repo id in owner/name form before it can be submitted", () => {
    mockFetch([]);
    const { result } = renderHook(() => useRegisterCustomModel(vi.fn()), { wrapper });
    expect(result.current.canSubmit).toBe(false);
    act(() => result.current.actions.setField("repoId", "no-slash"));
    expect(result.current.canSubmit).toBe(false);
    act(() => result.current.actions.setField("repoId", "acme/Tiny-1B"));
    expect(result.current.canSubmit).toBe(true);
  });

  it("sends only the filled fields and calls onRegistered with the new id on success", async () => {
    const onRegistered = vi.fn();
    const fetchMock = mockFetch([
      { method: "POST", path: "/api/recipes/custom", status: 201,
        body: { id: "custom/abc", duplicate: false } },
    ]);
    const { result } = renderHook(() => useRegisterCustomModel(onRegistered), { wrapper });
    act(() => {
      result.current.actions.setField("source", "modelscope");
      result.current.actions.setField("repoId", " acme/Tiny-1B ");
      result.current.actions.setField("contextLength", "8192");
      result.current.actions.setField("localPath", "/ignored/for/remote");
    });
    await act(() => result.current.actions.submit());

    expect(onRegistered).toHaveBeenCalledWith("custom/abc");
    expect(bodyOf(fetchMock, "/api/recipes/custom")).toEqual({
      source: "modelscope", repo_id: "acme/Tiny-1B", context_length: 8192,
    });
  });

  it("does not navigate on a duplicate registration and reports the existing id", async () => {
    const onRegistered = vi.fn();
    mockFetch([
      { method: "POST", path: "/api/recipes/custom", status: 200,
        body: { id: "qwen/qwen3.5-4b", duplicate: true } },
    ]);
    const { result } = renderHook(() => useRegisterCustomModel(onRegistered), { wrapper });
    act(() => result.current.actions.setField("repoId", "Qwen/Qwen3.5-4B"));
    await act(() => result.current.actions.submit());

    expect(onRegistered).not.toHaveBeenCalled();
    expect(result.current.duplicateId).toBe("qwen/qwen3.5-4b");
  });

  it("checks local weights and returns the result, and clears the old result when the path changes", async () => {
    mockFetch([
      { method: "POST", path: "/api/recipes/custom/check-weights", status: 200,
        body: { state: "incomplete", missing: ["model-00002.safetensors"] } },
    ]);
    const { result } = renderHook(() => useRegisterCustomModel(vi.fn()), { wrapper });
    act(() => {
      result.current.actions.setField("source", "local");
      result.current.actions.setField("localPath", "/models/mine");
    });
    expect(result.current.canSubmit).toBe(true);
    await act(() => result.current.actions.checkWeights());
    await waitFor(() => expect(result.current.weightCheck?.state).toBe("incomplete"));

    act(() => result.current.actions.setField("localPath", "/models/other"));
    expect(result.current.weightCheck).toBeNull();
  });

  it("gives the error key when registration fails", async () => {
    mockFetch([
      { method: "POST", path: "/api/recipes/custom", status: 400,
        body: { detail: "models.local.missing_files" } },
    ]);
    const { result } = renderHook(() => useRegisterCustomModel(vi.fn()), { wrapper });
    act(() => {
      result.current.actions.setField("source", "local");
      result.current.actions.setField("localPath", "/models/mine");
    });
    await act(() => result.current.actions.submit());
    await waitFor(() => expect(result.current.errorKey).toBe("models.local.missing_files"));
  });
});
