import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "../../test/fakeEventSource";
import { makeHardware } from "../../test/recipeFixtures";
import { useHardwareStream } from "./useHardwareStream";

afterEach(() => {
  FakeEventSource.reset();
});

describe("useHardwareStream", () => {
  it("is null before the first snapshot, then delivers snapshots", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() => useHardwareStream());
    expect(result.current).toBeNull();
    const source = FakeEventSource.instances[0];
    expect(source.url).toBe("/api/hardware/stream");
    act(() => source.emit(makeHardware()));
    expect(result.current?.status).toBe("ok");
    act(() => source.emit(makeHardware({ status: "no_gpu", gpus: [] })));
    expect(result.current?.status).toBe("no_gpu");
  });

  it("ignores unparseable frames and keeps the last snapshot", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() => useHardwareStream());
    const source = FakeEventSource.instances[0];
    act(() => source.emit(makeHardware()));
    expect(result.current?.status).toBe("ok");
    act(() => source.emitRaw("not json"));
    expect(result.current?.status).toBe("ok");
  });

  it("drops the last snapshot when the stream breaks so polled values can take over", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { result } = renderHook(() => useHardwareStream());
    const source = FakeEventSource.instances[0];
    act(() => source.emit(makeHardware()));
    act(() => source.fail());
    expect(result.current).toBeNull();
    act(() => source.emit(makeHardware()));
    expect(result.current?.status).toBe("ok");
  });

  it("closes the source on unmount", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const { unmount } = renderHook(() => useHardwareStream());
    unmount();
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });
});
