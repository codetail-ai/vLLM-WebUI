import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeploymentStatus } from "./deployments";
import { useContainerLogStream } from "./useContainerLogStream";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  url: string;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

describe("useContainerLogStream", () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  it("opens the container-logs stream and accumulates lines", () => {
    const { result } = renderHook(() => useContainerLogStream("d1"));
    const source = FakeEventSource.instances[0];
    expect(source.url).toBe("/api/deployments/d1/container-logs");
    act(() => {
      source.onmessage?.({
        data: JSON.stringify({ ts: 1, line: "hello" }),
      } as MessageEvent);
    });
    expect(result.current).toEqual([{ ts: 1, line: "hello" }]);
  });

  it("clears logs and reconnects when the container is replaced on redeploy", () => {
    const { result, rerender } = renderHook(
      ({ status }: { status: DeploymentStatus }) => useContainerLogStream("d1", status),
      { initialProps: { status: "failed" as DeploymentStatus } },
    );
    act(() => {
      FakeEventSource.instances[0].onmessage?.({
        data: JSON.stringify({ ts: 1, line: "old-container-boom" }),
      } as MessageEvent);
    });
    expect(result.current).toEqual([{ ts: 1, line: "old-container-boom" }]);

    rerender({ status: "running" });
    expect(FakeEventSource.instances[0].closed).toBe(true);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(result.current).toEqual([]);

    act(() => {
      FakeEventSource.instances[1].onmessage?.({
        data: JSON.stringify({ ts: 2, line: "new-container-ok" }),
      } as MessageEvent);
    });
    expect(result.current).toEqual([{ ts: 2, line: "new-container-ok" }]);
  });

  it("does nothing for null id and closes on unmount", () => {
    const { unmount, rerender } = renderHook(
      ({ id }: { id: string | null }) => useContainerLogStream(id),
      { initialProps: { id: null as string | null } },
    );
    expect(FakeEventSource.instances).toHaveLength(0);
    rerender({ id: "d1" });
    expect(FakeEventSource.instances).toHaveLength(1);
    unmount();
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });

  it("closes the EventSource on error so it does not reconnect automatically", () => {
    renderHook(() => useContainerLogStream("d1"));
    const source = FakeEventSource.instances[0];
    expect(source.closed).toBe(false);
    act(() => {
      source.onerror?.();
    });
    expect(source.closed).toBe(true);
  });
});
