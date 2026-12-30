import { describe, expect, it, vi } from "vitest";
import { readChatStream } from "./openaiStream";

function streamOf(...parts: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const p of parts) controller.enqueue(enc.encode(p));
      controller.close();
    },
  });
}

const delta = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
const USAGE = `data: ${JSON.stringify({
  choices: [],
  usage: { prompt_tokens: 8, completion_tokens: 5, total_tokens: 13 },
})}\n\n`;
const FINISH = `data: ${JSON.stringify({
  choices: [{ delta: {}, finish_reason: "stop" }],
})}\n\n`;
const DONE = "data: [DONE]\n\n";

const reasoningDelta = (text: string, field = "reasoning") =>
  `data: ${JSON.stringify({ choices: [{ delta: { [field]: text } }] })}\n\n`;

describe("readChatStream", () => {
  it("accumulates reasoning deltas apart from content", async () => {
    const onProgress = vi.fn();
    const result = await readChatStream(
      streamOf(reasoningDelta("Let me"), reasoningDelta(" think"), delta("Answer"), DONE),
      onProgress,
    );
    expect(result.reasoning).toBe("Let me think");
    expect(result.content).toBe("Answer");
    expect(result.chunkCount).toBe(3);
    expect(onProgress).toHaveBeenNthCalledWith(2, "", 2, "Let me think");
    expect(onProgress).toHaveBeenNthCalledWith(3, "Answer", 3, "Let me think");
  });

  it("accepts the older reasoning_content field", async () => {
    const result = await readChatStream(
      streamOf(reasoningDelta("hmm", "reasoning_content"), delta("ok"), DONE),
      () => {},
    );
    expect(result.reasoning).toBe("hmm");
  });

  it("accumulates deltas and reports progress", async () => {
    const onProgress = vi.fn();
    const result = await readChatStream(
      streamOf(delta("Hello"), delta(" world"), FINISH, USAGE, DONE),
      onProgress,
    );
    expect(result.content).toBe("Hello world");
    expect(result.interrupted).toBe(false);
    expect(result.chunkCount).toBe(2);
    expect(onProgress).toHaveBeenNthCalledWith(1, "Hello", 1, "");
    expect(onProgress).toHaveBeenNthCalledWith(2, "Hello world", 2, "");
  });

  it("captures the usage chunk", async () => {
    const result = await readChatStream(
      streamOf(delta("Hi"), USAGE, DONE),
      () => {},
    );
    expect(result.usage).toEqual({
      prompt_tokens: 8,
      completion_tokens: 5,
      total_tokens: 13,
    });
  });

  it("handles a data line split across reads", async () => {
    const line = delta("Hello");
    const result = await readChatStream(
      streamOf(line.slice(0, 12), line.slice(12), DONE),
      () => {},
    );
    expect(result.content).toBe("Hello");
  });

  it("marks interrupted when the stream ends without [DONE]", async () => {
    const result = await readChatStream(streamOf(delta("Hi")), () => {});
    expect(result.content).toBe("Hi");
    expect(result.interrupted).toBe(true);
  });

  it("marks interrupted on a backend-injected error event", async () => {
    const errorEvent = 'data: {"error": {"key": "playground.stream_interrupted"}}\n\n';
    const result = await readChatStream(
      streamOf(delta("Hi"), errorEvent),
      () => {},
    );
    expect(result.content).toBe("Hi");
    expect(result.interrupted).toBe(true);
  });

  it("returns the last finish_reason, ignoring the usage-only chunk after it", async () => {
    const result = await readChatStream(streamOf(delta("Hi"), FINISH, USAGE, DONE), () => {});
    expect(result.finishReason).toBe("stop");
    expect(result.interrupted).toBe(false);
  });

  it("leaves finishReason null when no chunk carries one", async () => {
    const result = await readChatStream(streamOf(delta("Hi"), DONE), () => {});
    expect(result.finishReason).toBeNull();
  });

  it("treats finish_reason abort as interrupted even with [DONE]", async () => {
    const abort = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "abort" }] })}\n\n`;
    const result = await readChatStream(streamOf(delta("Hi"), abort, USAGE, DONE), () => {});
    expect(result.finishReason).toBe("abort");
    expect(result.interrupted).toBe(true);
  });

  it("keeps an upstream error message that has no backend key", async () => {
    const errorEvent = `data: ${JSON.stringify({ error: { message: "EngineCore died" } })}\n\n`;
    const result = await readChatStream(streamOf(delta("Hi"), errorEvent), () => {});
    expect(result.interrupted).toBe(true);
    expect(result.errorMessage).toBe("EngineCore died");
  });

  it("drops the message when the error carries a backend key", async () => {
    const errorEvent = 'data: {"error": {"key": "playground.stream_interrupted", "message": "x"}}\n\n';
    const result = await readChatStream(streamOf(delta("Hi"), errorEvent), () => {});
    expect(result.interrupted).toBe(true);
    expect(result.errorMessage).toBeNull();
  });

  it("records the time of the first delta", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValueOnce(100).mockReturnValueOnce(200);
    try {
      const result = await readChatStream(
        streamOf(delta("Hello"), delta(" world"), DONE),
        () => {},
      );
      expect(result.firstDeltaAt).toBe(100);
    } finally {
      now.mockRestore();
    }
  });

  it("leaves firstDeltaAt null when no delta arrives", async () => {
    const result = await readChatStream(streamOf(FINISH, DONE), () => {});
    expect(result.firstDeltaAt).toBeNull();
  });

  it("marks interrupted when reading throws after the queued chunk was read", async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(enc.encode(delta("Hi")));
        queueMicrotask(() => controller.error(new Error("network down")));
      },
    });
    const result = await readChatStream(body, () => {});
    expect(result.content).toBe("Hi");
    expect(result.interrupted).toBe(true);
  });
});
