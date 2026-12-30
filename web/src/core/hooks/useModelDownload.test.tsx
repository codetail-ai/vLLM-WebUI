import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { useModelDownload } from "./useModelDownload";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const downloadRow = {
  id: "dl1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default",
  repo_id: "Qwen/Qwen3.5-4B", source: "hf", status: "downloading",
  bytes_done: 100, bytes_total: 1000, error_key: null,
};

const precheckOk = { fits: true, total_bytes: 1000, free_bytes: 100000 };

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useModelDownload", () => {
  it("download settles from undefined to null when no existing download is found", async () => {
    mockFetch([{ method: "GET", path: "variant_name=default", status: 200, body: null }]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );

    expect(result.current.download).toBeUndefined();
    await waitFor(() => expect(result.current.download).toBeNull());
    expect(result.current.canCancel).toBe(false);
  });

  it("starts the download and returns the row once the precheck passes", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: null },
      { method: "POST", path: "/api/models/precheck", status: 200, body: precheckOk },
      { method: "POST", path: "/api/models/downloads", status: 200, body: downloadRow },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download).toBeNull());

    await act(async () => {
      await result.current.actions.beginDownload("hf");
    });

    expect(result.current.download?.id).toBe("dl1");
    expect(result.current.precheckResult?.fits).toBe(true);
    expect(result.current.precheckErrorKey).toBeNull();
  });

  it("still creates the download when the precheck returns gated, leaving detection to the backend", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: null },
      {
        method: "POST", path: "/api/models/precheck", status: 403,
        body: { detail: "models.gated" },
      },
      { method: "POST", path: "/api/models/downloads", status: 200, body: downloadRow },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download).toBeNull());

    await act(async () => {
      await result.current.actions.beginDownload("hf");
    });

    expect(result.current.download?.id).toBe("dl1");
    expect(result.current.precheckErrorKey).toBeNull();
  });

  it("on other precheck errors stores the error key rather than translated text and creates no download", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: null },
      {
        method: "POST", path: "/api/models/precheck", status: 502,
        body: { detail: "models.repo_not_found" },
      },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download).toBeNull());

    await act(async () => {
      await result.current.actions.beginDownload("hf");
    });

    expect(result.current.precheckErrorKey).toBe("models.repo_not_found");
    expect(result.current.download).toBeNull();
  });

  it("closes the confirmation dialog even when re-download fails so it does not hide the error", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: downloadRow },
      {
        method: "POST", path: "/api/models/downloads/dl1/redownload", status: 502,
        body: { detail: "models.invalid_state" },
      },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));

    act(() => {
      result.current.actions.openRedownload();
    });
    expect(result.current.redownloadOpen).toBe(true);

    await act(async () => {
      await result.current.actions.redownload();
    });

    expect(result.current.redownloadOpen).toBe(false);
    expect(result.current.actionErrorKey).toBe("models.invalid_state");
  });

  it("computes speed and ETA from the byte and time differences in the stream", async () => {
    mockFetch([{ method: "GET", path: "variant_name=default", status: 200, body: downloadRow }]);
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const stream = FakeEventSource.instances[0];
    const progress = (bytes: number) => ({
      status: "downloading", bytes_done: bytes, bytes_total: 1000, fail_reason: null,
    });

    act(() => stream.emit(progress(100)));
    expect(result.current.speedBps).toBeNull();

    now.mockReturnValue(12_000);
    act(() => stream.emit(progress(500)));
    expect(result.current.speedBps).toBe(200);
    expect(result.current.etaSeconds).toBe(2.5);

    act(() => stream.emit({ ...progress(500), status: "failed" }));
    expect(result.current.speedBps).toBeNull();
    expect(result.current.etaSeconds).toBeNull();
    now.mockRestore();
  });

  it("drops old samples when the byte count goes backwards and recomputes speed and ETA", async () => {
    mockFetch([{ method: "GET", path: "variant_name=default", status: 200, body: downloadRow }]);
    const now = vi.spyOn(Date, "now").mockReturnValue(10_000);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const stream = FakeEventSource.instances[0];
    const progress = (bytes: number) => ({
      status: "downloading", bytes_done: bytes, bytes_total: 1000, fail_reason: null,
    });

    act(() => stream.emit(progress(900)));
    now.mockReturnValue(12_000);
    act(() => stream.emit(progress(100)));
    expect(result.current.speedBps).toBeNull();
    expect(result.current.etaSeconds).toBeNull();

    now.mockReturnValue(14_000);
    act(() => stream.emit(progress(500)));
    expect(result.current.speedBps).toBe(200);
    expect(result.current.etaSeconds).toBe(2.5);
    now.mockRestore();
  });

  it("returns false and stores the error key when cancelling fails, so the caller does not navigate away as if cancelled", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: downloadRow },
      {
        method: "POST", path: "/api/models/downloads/dl1/cancel", status: 502,
        body: { detail: "models.cancel_failed" },
      },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));

    let cancelled: boolean | undefined;
    await act(async () => {
      cancelled = await result.current.actions.cancelDownload();
    });

    expect(cancelled).toBe(false);
    expect(result.current.actionErrorKey).toBe("models.cancel_failed");
  });

  it("a queued row includes queuePosition", async () => {
    mockFetch([
      {
        method: "GET", path: "variant_name=default", status: 200,
        body: { ...downloadRow, status: "pending", queue_position: 2 },
      },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.queuePosition).toBe(2));
  });

  it("download returns to null after the weights are deleted and does not restart automatically", async () => {
    const fetchFn = mockFetch([
      {
        method: "GET", path: "variant_name=default", status: 200,
        body: { ...downloadRow, status: "completed" },
      },
      { method: "DELETE", path: "/api/models/downloads/dl1", status: 200, body: null },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", false),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));
    act(() => result.current.actions.openDelete());
    expect(result.current.deleteOpen).toBe(true);

    await act(async () => {
      await result.current.actions.deleteDownload();
    });

    expect(result.current.download).toBeNull();
    expect(result.current.deleteOpen).toBe(false);
    expect(fetchFn.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("lists the deployments still using the weights when deletion is refused and keeps the dialog open", async () => {
    mockFetch([
      {
        method: "GET", path: "variant_name=default", status: 200,
        body: { ...downloadRow, status: "completed" },
      },
      {
        method: "DELETE", path: "/api/models/downloads/dl1", status: 409,
        body: {
          detail: "models.in_use",
          deployments: [{ id: "dep1", served_model_name: "qwen-4b", status: "running" }],
        },
      },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));
    act(() => result.current.actions.openDelete());

    await act(async () => {
      await result.current.actions.deleteDownload();
    });

    expect(result.current.deleteErrorKey).toBe("models.in_use");
    expect(result.current.deleteUsers.map((d) => d.served_model_name)).toEqual(["qwen-4b"]);
    expect(result.current.deleteOpen).toBe(true);
    expect(result.current.download?.id).toBe("dl1");
  });

  it("reopens the stream when a resumed download comes back with the status it was loaded with", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: downloadRow },
      { method: "POST", path: "/api/models/downloads/dl1/retry", status: 200, body: downloadRow },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    act(() =>
      FakeEventSource.instances[0].emit({
        status: "failed", bytes_done: 100, bytes_total: 1000, fail_reason: "network_interrupted",
      }),
    );
    expect(result.current.status).toBe("failed");

    await act(async () => {
      await result.current.actions.resume();
    });

    expect(result.current.status).toBe("downloading");
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it("defaults to ModelScope and never auto-starts from HuggingFace when that is the only source", async () => {
    const fetchFn = mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: null },
      { method: "POST", path: "/api/models/precheck", status: 200, body: precheckOk },
      { method: "POST", path: "/api/models/downloads", status: 200, body: downloadRow },
    ]);
    const { result, rerender } = renderHook(
      ({ loaded }) => useModelDownload("custom/abc", "default", loaded, loaded),
      { wrapper, initialProps: { loaded: false } },
    );
    rerender({ loaded: true });
    await waitFor(() => expect(result.current.download).toBeNull());
    expect(result.current.source).toBe("modelscope");
    expect(fetchFn.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("reports a failed lookup of the existing download and looks it up again on retry", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 500, body: { detail: "unknown" } },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.precheckErrorKey).toBe("unknown"));
    expect(result.current.download).toBeUndefined();

    mockFetch([{ method: "GET", path: "variant_name=default", status: 200, body: downloadRow }]);
    await act(async () => {
      await result.current.actions.retryStart();
    });
    expect(result.current.precheckErrorKey).toBeNull();
    expect(result.current.download?.id).toBe("dl1");
  });

  it.each([
    ["after a passing precheck", 200, precheckOk],
    ["for a gated model", 403, { detail: "models.gated" }],
  ])("reports a download that fails to start %s and starts it on retry", async (_label, status, body) => {
    const handlers = [
      { method: "GET", path: "variant_name=default", status: 200, body: null },
      { method: "POST", path: "/api/models/precheck", status, body },
    ];
    mockFetch([
      ...handlers,
      {
        method: "POST", path: "/api/models/downloads", status: 502,
        body: { detail: "models.repo_not_found" },
      },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", false),
      { wrapper },
    );
    await waitFor(() => expect(result.current.precheckErrorKey).toBe("models.repo_not_found"));
    expect(result.current.precheckResult).toBeNull();

    mockFetch([
      ...handlers,
      { method: "POST", path: "/api/models/downloads", status: 200, body: downloadRow },
    ]);
    await act(async () => {
      await result.current.actions.retryStart();
    });
    expect(result.current.precheckErrorKey).toBeNull();
    expect(result.current.download?.id).toBe("dl1");
  });

  it("lists the deployments blocking a re-download", async () => {
    mockFetch([
      {
        method: "GET", path: "variant_name=default", status: 200,
        body: { ...downloadRow, status: "completed" },
      },
      {
        method: "POST", path: "/api/models/downloads/dl1/redownload", status: 409,
        body: {
          detail: "models.in_use",
          deployments: [{ id: "dep1", served_model_name: "qwen-4b", status: "running" }],
        },
      },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));
    await act(async () => {
      await result.current.actions.redownload();
    });
    expect(result.current.actionErrorKey).toBe("models.in_use");
    expect(result.current.actionUsers.map((d) => d.served_model_name)).toEqual(["qwen-4b"]);
  });

  it.each([
    ["completed", false],
    ["canceled", true],
  ])("when cancel loses the race to %s it refreshes the download and returns %s", async (status, expected) => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: downloadRow },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", true),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));

    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: { ...downloadRow, status } },
      {
        method: "POST", path: "/api/models/downloads/dl1/cancel", status: 409,
        body: { detail: "models.invalid_state" },
      },
    ]);
    let cancelled: boolean | undefined;
    await act(async () => {
      cancelled = await result.current.actions.cancelDownload();
    });
    expect(cancelled).toBe(expected);
    expect(result.current.status).toBe(status);
    expect(result.current.actionErrorKey).toBeNull();
  });

  it("does not auto-start while ModelScope availability is still unknown, and starts once it is known to be unavailable", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: null },
      { method: "POST", path: "/api/models/precheck", status: 200, body: precheckOk },
      { method: "POST", path: "/api/models/downloads", status: 200, body: downloadRow },
    ]);
    const { result, rerender } = renderHook(
      ({ available }: { available: boolean | undefined }) =>
        useModelDownload("qwen/qwen3.5-4b", "default", available),
      { wrapper, initialProps: { available: undefined as boolean | undefined } },
    );
    await waitFor(() => expect(result.current.download).toBeNull());
    await act(async () => {});
    expect(fetchMock).toHaveBeenCalledTimes(1);

    rerender({ available: false });
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));
  });

  it("waits for a manual start after the download is deleted, even without ModelScope", async () => {
    mockFetch([
      { method: "GET", path: "variant_name=default", status: 200, body: { ...downloadRow, status: "completed" } },
      { method: "DELETE", path: "/api/models/downloads/dl1", status: 200, body: null },
      { method: "POST", path: "/api/models/precheck", status: 200, body: precheckOk },
      { method: "POST", path: "/api/models/downloads", status: 200, body: downloadRow },
    ]);
    const { result } = renderHook(
      () => useModelDownload("qwen/qwen3.5-4b", "default", false),
      { wrapper },
    );
    await waitFor(() => expect(result.current.download?.id).toBe("dl1"));
    expect(result.current.awaitingStart).toBe(false);

    await act(async () => {
      await result.current.actions.deleteDownload();
    });
    expect(result.current.awaitingStart).toBe(true);

    await act(async () => {
      await result.current.actions.beginDownload("hf");
    });
    expect(result.current.awaitingStart).toBe(false);
  });
});
