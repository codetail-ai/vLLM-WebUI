import { describe, expect, it } from "vitest";
import { ApiError } from "./http";
import { mockFetch } from "../../test/mockFetch";
import { sendChat, sendChatOnce } from "./playground";

const args = {
  deployment_id: "d1",
  messages: [{ role: "user" as const, content: "hi" }],
  temperature: 0.7,
  max_tokens: 128,
  stream: true,
};

describe("sendChat", () => {
  it("throws ApiError with the backend detail key on failure", async () => {
    mockFetch([
      {
        method: "POST",
        path: "/api/playground/chat",
        status: 409,
        body: { detail: "playground.deployment_not_running" },
      },
    ]);
    const err = await sendChat(args).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ key: "playground.deployment_not_running", status: 409 });
  });

  it("returns the response body stream on success", async () => {
    mockFetch([
      { method: "POST", path: "/api/playground/chat", status: 200, body: {} },
    ]);
    const stream = await sendChat(args);
    expect(stream).toBeInstanceOf(ReadableStream);
  });
});

describe("sendChatOnce", () => {
  it("POSTs and returns the parsed JSON", async () => {
    const body = { choices: [{ message: { content: "yo" } }], usage: null };
    mockFetch([{ method: "POST", path: "/api/playground/chat", status: 200, body }]);
    expect(await sendChatOnce({ ...args, stream: false })).toEqual(body);
  });

  it("exposes upstream_message on rejection", async () => {
    mockFetch([
      {
        method: "POST",
        path: "/api/playground/chat",
        status: 400,
        body: { detail: "playground.upstream_rejected", upstream_message: "boom" },
      },
    ]);
    const err = await sendChatOnce({ ...args, stream: false }).catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ key: "playground.upstream_rejected", status: 400, upstreamMessage: "boom" });
  });
});

describe("playground fetch signal", () => {
  it("chat sets no timeout signal and only passes on the caller's AbortSignal", async () => {
    const fn = mockFetch([
      { method: "POST", path: "/api/playground/chat", status: 200, body: {} },
    ]);
    const controller = new AbortController();

    await sendChat(args, controller.signal);
    await sendChatOnce({ ...args, stream: false }, controller.signal);
    await sendChat(args);
    await sendChatOnce({ ...args, stream: false });

    const signals = fn.mock.calls.map(([, init]) => init?.signal);
    expect(signals[0]).toBe(controller.signal);
    expect(signals[1]).toBe(controller.signal);
    expect(signals[2]).toBeUndefined();
    expect(signals[3]).toBeUndefined();
  });
});
