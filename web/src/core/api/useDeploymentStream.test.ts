import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import type { DeploymentOut } from "./deployments";
import { useDeploymentStream } from "./useDeploymentStream";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((event: { data: string }) => void) | null = null;
  closed = false;
  url: string;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  emit(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  close() {
    this.closed = true;
  }
}

const DEP: DeploymentOut = {
  id: "d1", recipe_id: "r", variant_name: "v", port: 8100,
  served_model_name: "m", engine_overrides: null, gpu_indices: [0],
  image_tag: "stub:test", status: "pending", error_key: null, error_params: null,
  started_at: null,
};

function tagged(evt: Record<string, unknown>, deploymentId = "d1") {
  return { deployment_id: deploymentId, ...evt };
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeEventSource.instances = [];
});

describe("useDeploymentStream", () => {
  it("accumulates log lines and closes the shared stream on terminal status", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() => useDeploymentStream(DEP));
    const source = FakeEventSource.instances[0];
    expect(source.url).toBe("/api/deployments/events");
    act(() => source.emit(tagged({ status: "checking_health", error_key: null,
      error_params: null, log: { ts: 1, line: "starting" } })));
    act(() => source.emit(tagged({ status: "checking_health", error_key: null,
      error_params: null, log: { ts: 2, line: "loading" } })));
    expect(result.current.logs.map((l) => l.line)).toEqual(["starting", "loading"]);
    act(() => source.emit(tagged({ status: "failed", error_key: "x", error_params: null,
      log: null })));
    expect(result.current.event?.status).toBe("failed");
    expect(source.closed).toBe(true);
  });

  it("shares one connection across deployments and dispatches by deployment_id", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result: first } = renderHook(() => useDeploymentStream(DEP));
    const { result: second } = renderHook(() =>
      useDeploymentStream({ ...DEP, id: "d2", status: "running" }),
    );
    expect(FakeEventSource.instances).toHaveLength(1);
    const source = FakeEventSource.instances[0];
    act(() => source.emit(tagged({ status: "failed", error_key: "x", error_params: null,
      log: null }, "d2")));
    expect(second.current.event?.status).toBe("failed");
    expect(first.current.event?.status).toBe("pending");
    expect(source.closed).toBe(false);
    act(() => source.emit(tagged({ status: "stopped", error_key: null, error_params: null,
      log: null })));
    expect(source.closed).toBe(true);
  });

  it("clears logs and resubscribes when resetKey changes on redeploy", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result, rerender } = renderHook(
      ({ key }: { key: number }) => useDeploymentStream(DEP, key),
      { initialProps: { key: 0 } },
    );
    const first = FakeEventSource.instances[0];
    act(() => first.emit(tagged({ status: "checking_health", error_key: null,
      error_params: null, log: { ts: 1, line: "old-boom" } })));
    act(() => first.emit(tagged({ status: "failed", error_key: "x", error_params: null,
      log: null })));
    expect(result.current.logs.map((l) => l.line)).toEqual(["old-boom"]);
    expect(first.closed).toBe(true);

    rerender({ key: 1 });
    expect(result.current.logs).toEqual([]);
    expect(FakeEventSource.instances).toHaveLength(2);
    act(() => FakeEventSource.instances[1].emit(tagged({ status: "checking_health",
      error_key: null, error_params: null, log: { ts: 2, line: "new-ok" } })));
    expect(result.current.logs.map((l) => l.line)).toEqual(["new-ok"]);
  });

  it("does not open a stream for terminal deployments", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    renderHook(() => useDeploymentStream({ ...DEP, status: "failed" }));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("closes the stream on a deleted terminal event", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() => useDeploymentStream(DEP));
    const source = FakeEventSource.instances[0];
    act(() =>
      source.emit(tagged({ status: "deleted", error_key: null, error_params: null, log: null })),
    );
    expect(result.current.event?.status).toBe("deleted");
    expect(source.closed).toBe(true);
  });

  it("keeps the stream open on running and closes on a later terminal status", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() =>
      useDeploymentStream({ ...DEP, status: "checking_health" }),
    );
    const source = FakeEventSource.instances[0];
    act(() => source.emit(tagged({ status: "running", error_key: null, error_params: null,
      log: null })));
    expect(source.closed).toBe(false);
    act(() =>
      source.emit(tagged({
        status: "failed",
        error_key: "deployments.error.runtime_exit",
        error_params: { exit_code: 137 },
        log: null,
      })),
    );
    expect(source.closed).toBe(true);
    expect(result.current.event?.status).toBe("failed");
  });

  it("opens a stream for a card that mounts already running", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    renderHook(() => useDeploymentStream({ ...DEP, status: "running" }));
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it("keeps accumulated logs after unsubscribing on a terminal state and clears them only on resubscribe", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result, rerender } = renderHook(
      ({ dep, key }: { dep: DeploymentOut; key: number }) => useDeploymentStream(dep, key),
      { initialProps: { dep: { ...DEP, status: "checking_health" } as DeploymentOut, key: 0 } },
    );
    act(() => FakeEventSource.instances[0].emit(tagged({ status: "checking_health",
      error_key: null, error_params: null, log: { ts: 1, line: "boot-log" } })));
    expect(result.current.logs.map((l) => l.line)).toEqual(["boot-log"]);

    rerender({ dep: { ...DEP, status: "stopped" }, key: 0 });
    expect(result.current.logs.map((l) => l.line)).toEqual(["boot-log"]);

    rerender({ dep: { ...DEP, status: "pending" }, key: 1 });
    expect(result.current.logs).toEqual([]);
  });

  describe("subscribing after the shared stream already delivered its snapshot", () => {
    const LATE: DeploymentOut = { ...DEP, id: "d2", status: "checking_health" };
    const FAILED = { ...LATE, status: "failed", error_key: "x", error_params: null };

    function openSharedStream() {
      vi.stubGlobal("EventSource", FakeEventSource);
      renderHook(() => useDeploymentStream({ ...DEP, status: "running" }));
      const source = FakeEventSource.instances[0];
      act(() => source.emit(tagged({ status: "running", error_key: null, error_params: null,
        log: null })));
      return source;
    }

    it("catches up on a final status sent before it subscribed", async () => {
      const source = openSharedStream();
      mockFetch([{ method: "GET", path: "/api/deployments/d2", status: 200, body: FAILED }]);
      const { result } = renderHook(() => useDeploymentStream(LATE));
      await waitFor(() => expect(result.current.event?.status).toBe("failed"));
      expect(result.current.event?.error_key).toBe("x");
      expect(FakeEventSource.instances).toEqual([source]);
    });

    it("prefers a live event over an older catch-up response", async () => {
      const source = openSharedStream();
      let release = () => {};
      const wait = new Promise<void>((resolve) => { release = resolve; });
      mockFetch([{ method: "GET", path: "/api/deployments/d2", status: 200, body: FAILED, wait }]);
      const { result } = renderHook(() => useDeploymentStream(LATE));
      act(() => source.emit(tagged({ status: "running", error_key: null, error_params: null,
        log: null }, "d2")));
      await act(async () => {
        release();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(result.current.event?.status).toBe("running");
    });

    it("keeps the known status when the catch-up request fails", async () => {
      openSharedStream();
      const fetchMock = mockFetch([]);
      const { result } = renderHook(() => useDeploymentStream(LATE));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      expect(result.current.event?.status).toBe("checking_health");
    });
  });

  it("does not request a catch-up when it opens the stream itself", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const fetchMock = mockFetch([]);
    renderHook(() => useDeploymentStream(DEP));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
