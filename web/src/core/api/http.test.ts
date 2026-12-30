import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, getJson, postJson, request } from "./http";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("http request()", () => {
  it("every request carries an AbortSignal with a 60-second timeout", async () => {
    const fetchMock = vi.fn(
      async (_path: string, _init?: RequestInit) => new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const timeoutSpy = vi.spyOn(AbortSignal, "timeout");

    await getJson("/api/thing");

    expect(timeoutSpy).toHaveBeenCalledWith(60_000);
    expect(fetchMock.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    timeoutSpy.mockRestore();
  });

  it("a timeout abort becomes ApiError('timeout') instead of leaking a DOMException", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new DOMException("signal timed out", "TimeoutError");
      }),
    );

    await expect(request("/api/thing")).rejects.toMatchObject({ key: "timeout", status: 0 });
    await expect(request("/api/thing")).rejects.toBeInstanceOf(ApiError);
  });

  it("a non-2xx response uses the backend detail as the error key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ detail: "models.not_found" }), { status: 404 }),
      ),
    );

    await expect(postJson("/api/thing", {})).rejects.toMatchObject({
      key: "models.not_found",
      status: 404,
    });
  });

  it("a fetch failure other than a timeout is rethrown as is, not wrapped in ApiError", async () => {
    const boom = new TypeError("Failed to fetch");
    vi.stubGlobal("fetch", vi.fn(async () => { throw boom; }));

    await expect(request("/api/thing")).rejects.toBe(boom);
    await expect(request("/api/thing")).rejects.not.toBeInstanceOf(ApiError);
  });
});
