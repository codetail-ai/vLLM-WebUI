import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DownloadOut } from "./models";
import { useDownloadStream } from "./useDownloadStream";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  closed = false;
  url: string;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  close() {
    this.closed = true;
  }
}

const DOWNLOAD: DownloadOut = {
  id: "dl1",
  recipe_id: "qwen/qwen3.5-4b",
  variant_name: "default",
  source: "hf",
  repo_id: "Qwen/Qwen3.5-4B",
  status: "downloading",
  fail_reason: null,
  bytes_done: 0,
  bytes_total: 6144,
};

describe("useDownloadStream", () => {
  afterEach(() => {
    FakeEventSource.instances = [];
    vi.unstubAllGlobals();
  });

  it("returns null when there is no download", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() => useDownloadStream(null));
    expect(result.current).toBeNull();
  });

  it("opens an EventSource at the download's stream url and applies incoming events", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() => useDownloadStream(DOWNLOAD));
    expect(result.current?.status).toBe("downloading");
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe("/api/models/downloads/dl1/stream");

    act(() => {
      FakeEventSource.instances[0].onmessage?.({
        data: JSON.stringify({
          status: "completed",
          bytes_done: 6144,
          bytes_total: 6144,
          fail_reason: null,
        }),
      });
    });
    expect(result.current?.status).toBe("completed");
  });

  it("does not open a stream when the download is already completed", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    renderHook(() => useDownloadStream({ ...DOWNLOAD, status: "completed" }));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("does not open a stream when the download has failed", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    renderHook(() => useDownloadStream({ ...DOWNLOAD, status: "failed", fail_reason: "network_interrupted" }));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("does not open a stream when awaiting token", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    renderHook(() => useDownloadStream({ ...DOWNLOAD, status: "awaiting_token" }));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("does not open a stream when the download is canceled", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    renderHook(() => useDownloadStream({ ...DOWNLOAD, status: "canceled" }));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("closes the EventSource when a message reports a terminal status", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    renderHook(() => useDownloadStream(DOWNLOAD));
    const instance = FakeEventSource.instances[0];

    act(() => {
      instance.onmessage?.({
        data: JSON.stringify({
          status: "completed",
          bytes_done: 6144,
          bytes_total: 6144,
          fail_reason: null,
        }),
      });
    });

    expect(instance.closed).toBe(true);
  });
});
