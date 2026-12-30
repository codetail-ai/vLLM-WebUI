import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { usePlaygroundSession } from "./usePlaygroundSession";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

function deployment(id: string, status = "running", overrides: Record<string, unknown> = {}) {
  return {
    id, recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
    served_model_name: `model-${id}`, engine_overrides: null, gpu_indices: [0],
    image_tag: "vllm/vllm-openai:v0.25.0", status,
    error_key: null, error_params: null, started_at: "2026-07-20T00:00:00Z",
    ...overrides,
  };
}

const recipesBody = {
  source: { repo: "vllm-project/recipes", commit: "abc", synced_at: "2026-07-20T00:00:00Z" },
  recipes: [
    { id: "qwen/qwen3.5-4b", tasks: ["multimodal", "text"] },
    { id: "text/only", tasks: ["text"] },
  ],
};

function sseBody(chunks: string[]): string {
  const events = chunks.map(
    (c) => `data: ${JSON.stringify({ choices: [{ delta: { content: c } }] })}\n\n`,
  );
  events.push(
    `data: ${JSON.stringify({
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { total_tokens: 12, completion_tokens: 4 },
    })}\n\n`,
  );
  events.push("data: [DONE]\n\n");
  return events.join("");
}

const sse = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const FINISH = (reason: string) => ({ choices: [{ delta: {}, finish_reason: reason }] });
const DONE = "data: [DONE]\n\n";

function statusEvent(id: string, status: string) {
  return { deployment_id: id, status, error_key: null, error_params: null, log: null };
}

function listCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith("/api/deployments") && !(init as RequestInit | undefined)?.method,
  ).length;
}

function mockChat(body: string, status = 200, deployments = [deployment("d1"), deployment("d2")]) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/deployments") && method === "GET") {
      return new Response(JSON.stringify(deployments), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.endsWith("/api/recipes") && method === "GET") {
      return new Response(JSON.stringify(recipesBody), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(body, {
      status,
      headers: { "Content-Type": status === 200 ? "text/event-stream" : "application/json" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function mockNeverStartingChat() {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/deployments") && method === "GET") {
      return new Response(JSON.stringify([deployment("d1"), deployment("d2")]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () =>
        reject(new DOMException("The user aborted a request.", "AbortError")),
      );
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function mockChatErroringAfterQueueDrained() {
  const enc = new TextEncoder();
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/deployments") && method === "GET") {
      return new Response(JSON.stringify([deployment("d1"), deployment("d2")]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`),
        );
      },
      pull(controller) {
        controller.error(new TypeError("network error"));
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function mockAbortableChat() {
  const enc = new TextEncoder();
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/deployments") && method === "GET") {
      return new Response(JSON.stringify([deployment("d1"), deployment("d2")]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        ctrl = controller;
        controller.enqueue(
          enc.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`),
        );
      },
    });
    init?.signal?.addEventListener("abort", () => {
      ctrl.error(new DOMException("The user aborted a request.", "AbortError"));
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

function chatBodies(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith("/chat"))
    .map(([, init]) => JSON.parse(String((init as RequestInit | undefined)?.body)));
}

type Session = { current: ReturnType<typeof usePlaygroundSession> };

async function sendText(result: Session, text: string) {
  act(() => {
    result.current.actions.setInput(text);
  });
  await act(async () => {
    await result.current.actions.send();
  });
}

function mockTimedChat(
  clock: { now: number },
  events: { at: number; data: string }[],
  hold?: Promise<void>,
) {
  const enc = new TextEncoder();
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/deployments") && method === "GET") {
      return new Response(JSON.stringify([deployment("d1")]), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    let i = 0;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (i >= events.length) {
          await hold;
          controller.close();
          return;
        }
        clock.now = events[i].at;
        controller.enqueue(enc.encode(events[i].data));
        i += 1;
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("usePlaygroundSession", () => {
  it("lists only running deployments and selects the first one automatically", async () => {
    mockFetch([
      {
        method: "GET", path: "/api/deployments", status: 200,
        body: [deployment("d1"), deployment("d2", "stopped")],
      },
    ]);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });

    await waitFor(() => expect(result.current.running).toHaveLength(1));
    expect(result.current.selectedId).toBe("d1");
  });

  it("the preferred deployment id takes priority over the first running one", async () => {
    mockFetch([
      {
        method: "GET", path: "/api/deployments", status: 200,
        body: [deployment("d1"), deployment("d2")],
      },
    ]);
    const { result } = renderHook(() => usePlaygroundSession("d2"), { wrapper });

    await waitFor(() => expect(result.current.selectedId).toBe("d2"));
  });

  it("accumulates conversation turns and session statistics after sending", async () => {
    mockChat(sseBody(["Hel", "lo"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });

    expect(result.current.turns).toHaveLength(2);
    expect(result.current.turns[0]).toMatchObject({ role: "user", content: "hi" });
    expect(result.current.turns[1]).toMatchObject({ role: "assistant", content: "Hello" });
    expect(result.current.turns[1].streaming).toBe(false);
    expect(result.current.session.totalTokens).toBe(12);
    expect(result.current.busy).toBe(false);
    expect(result.current.input).toBe("");
  });

  it("keeps reasoning in its own field and out of the history sent with the next turn", async () => {
    const body =
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "thinking..." } }] })}\n\n` +
      sseBody(["Answer"]);
    const fetchMock = mockChat(body);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });
    expect(result.current.turns[1]).toMatchObject({
      role: "assistant", content: "Answer", reasoning: "thinking...",
    });

    act(() => {
      result.current.actions.setInput("again");
    });
    await act(async () => {
      await result.current.actions.send();
    });
    const chatCalls = fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/chat"));
    const sent = JSON.parse(String(chatCalls[1][1]?.body));
    expect(sent.messages).toContainEqual({ role: "assistant", content: "Answer" });
    expect(JSON.stringify(sent.messages)).not.toContain("thinking...");
  });

  it("on a stream failure the last turn carries the error key rather than translated text", async () => {
    mockChat(JSON.stringify({ detail: "playground.upstream_unreachable" }), 502);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });

    expect(result.current.turns[1].errorKey).toBe("playground.upstream_unreachable");
    expect(result.current.turns[1].streaming).toBe(false);
    expect(result.current.busy).toBe(false);
  });

  it("switching deployments with an existing conversation waits for confirmation first", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");
    expect(result.current.turns).toHaveLength(2);

    act(() => {
      result.current.actions.select("d2");
    });
    expect(result.current.selectedId).toBe("d1");
    expect(result.current.pendingSwitchId).toBe("d2");
    expect(result.current.turns).toHaveLength(2);

    act(() => {
      result.current.actions.cancelSwitch();
    });
    expect(result.current.pendingSwitchId).toBeNull();
    expect(result.current.turns).toHaveLength(2);

    act(() => {
      result.current.actions.select("d2");
    });
    act(() => {
      result.current.actions.confirmSwitch();
    });
    expect(result.current.selectedId).toBe("d2");
    expect(result.current.pendingSwitchId).toBeNull();
    expect(result.current.turns).toEqual([]);
    expect(result.current.session.totalTokens).toBe(0);
  });

  it("if the pending deployment stops before confirmation, confirming does not switch and clears pending", async () => {
    const deployments = [deployment("d1"), deployment("d2")];
    mockChat(sseBody(["ok"]), 200, deployments);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");
    act(() => {
      result.current.actions.select("d2");
    });

    deployments[1] = deployment("d2", "stopped");
    act(() => {
      result.current.actions.retry();
    });
    await waitFor(() => expect(result.current.running).toHaveLength(1));
    act(() => {
      result.current.actions.confirmSwitch();
    });

    expect(result.current.selectedId).toBe("d1");
    expect(result.current.pendingSwitchId).toBeNull();
    expect(result.current.turns).toHaveLength(2);
  });

  it("selects the next deployment automatically when the selected one disappears and there is no conversation", async () => {
    const deployments = [deployment("d1"), deployment("d2")];
    mockChat(sseBody(["ok"]), 200, deployments);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    deployments[0] = deployment("d1", "stopped");
    act(() => {
      result.current.actions.retry();
    });
    await waitFor(() => expect(result.current.selectedId).toBe("d2"));
    expect(result.current.stoppedDeployment).toBeNull();
  });

  it("when the selected deployment stops mid-conversation, keeps the conversation and error detail, with no auto-select and no retry", async () => {
    const deployments = [deployment("d1"), deployment("d2")];
    mockChat(sse({ choices: [{ delta: { content: "partial" } }] }), 200, deployments);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");
    expect(result.current.turns[1].interrupted).toBe(true);

    deployments[0] = deployment("d1", "stopped");
    act(() => {
      result.current.actions.retry();
    });
    await waitFor(() => expect(result.current.stoppedDeployment?.id).toBe("d1"));
    expect(result.current.selectedId).toBe("d1");
    expect(result.current.turns).toHaveLength(2);
    expect(result.current.turns[1].interrupted).toBe(true);
    expect(result.current.canRetry).toBe(false);
  });

  it("keeps the conversation when the only deployment stops and returns to the empty state only after it is cleared", async () => {
    const deployments = [deployment("d1")];
    mockChat(sseBody(["ok"]), 200, deployments);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");

    deployments[0] = deployment("d1", "stopped");
    act(() => {
      result.current.actions.retry();
    });
    await waitFor(() => expect(result.current.running).toHaveLength(0));
    expect(result.current.stoppedDeployment?.id).toBe("d1");
    expect(result.current.turns).toHaveLength(2);

    act(() => {
      result.current.actions.clearSession();
    });
    await waitFor(() => expect(result.current.selectedId).toBeNull());
    expect(result.current.stoppedDeployment).toBeNull();
  });

  it("switching away from a stopped deployment with a conversation still waits for confirmation", async () => {
    const deployments = [deployment("d1"), deployment("d2")];
    mockChat(sseBody(["ok"]), 200, deployments);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");
    deployments[0] = deployment("d1", "stopped");
    act(() => {
      result.current.actions.retry();
    });
    await waitFor(() => expect(result.current.stoppedDeployment?.id).toBe("d1"));

    act(() => {
      result.current.actions.select("d2");
    });
    expect(result.current.pendingSwitchId).toBe("d2");
    act(() => {
      result.current.actions.confirmSwitch();
    });
    expect(result.current.selectedId).toBe("d2");
    expect(result.current.turns).toEqual([]);
    expect(result.current.stoppedDeployment).toBeNull();
  });

  it("switches immediately when there is no conversation", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.select("d2");
    });
    expect(result.current.selectedId).toBe("d2");
    expect(result.current.pendingSwitchId).toBeNull();
  });

  it("does not send blank input", async () => {
    const fetchMock = mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    const before = fetchMock.mock.calls.length;

    act(() => {
      result.current.actions.setInput("   ");
    });
    await act(async () => {
      await result.current.actions.send();
    });

    expect(fetchMock.mock.calls.length).toBe(before);
    expect(result.current.turns).toEqual([]);
  });

  it("when the user stops, keeps the generated content and marks it stopped rather than interrupted or an error", async () => {
    mockAbortableChat();
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    act(() => {
      void result.current.actions.send();
    });
    await waitFor(() => expect(result.current.turns[1]?.content).toBe("partial"));

    act(() => {
      result.current.actions.stop();
    });

    await waitFor(() => expect(result.current.busy).toBe(false));
    const turn = result.current.turns[1];
    expect(turn.content).toBe("partial");
    expect(turn.stopped).toBe(true);
    expect(turn.interrupted).toBeFalsy();
    expect(turn.errorKey).toBeUndefined();
  });

  it("still marks interrupted when the stream really breaks without the user stopping it", async () => {
    mockChat(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });

    const turn = result.current.turns[1];
    expect(turn.interrupted).toBe(true);
    expect(turn.stopped).toBeFalsy();
  });

  it("stopping before the first byte goes through send's own catch and is still marked stopped rather than an error", async () => {
    mockNeverStartingChat();
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    act(() => {
      void result.current.actions.send();
    });
    await waitFor(() => expect(result.current.busy).toBe(true));

    act(() => {
      result.current.actions.stop();
    });

    await waitFor(() => expect(result.current.busy).toBe(false));
    const turn = result.current.turns[1];
    expect(turn.stopped).toBe(true);
    expect(turn.errorKey).toBeUndefined();
    expect(turn.interrupted).toBeFalsy();
    expect(turn.stats).toBeDefined();
  });

  it("marks interrupted and keeps the content already read when the stream throws midway", async () => {
    mockChatErroringAfterQueueDrained();
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });

    const turn = result.current.turns[1];
    expect(turn.interrupted).toBe(true);
    expect(turn.stopped).toBeFalsy();
    expect(turn.content).toBe("partial");
  });

  it("stop is a no-op when no request is in progress and does not affect later sends", async () => {
    mockChat(sseBody(["hello"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.stop();
    });
    expect(result.current.busy).toBe(false);
    expect(result.current.turns).toHaveLength(0);

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });

    const turn = result.current.turns[1];
    expect(turn.stopped).toBeFalsy();
    expect(turn.content).toBe("hello");
  });

  it("a stopped turn does not count towards session statistics", async () => {
    mockAbortableChat();
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    act(() => {
      void result.current.actions.send();
    });
    await waitFor(() => expect(result.current.turns[1]?.content).toBe("partial"));

    act(() => {
      result.current.actions.stop();
    });
    await waitFor(() => expect(result.current.busy).toBe(false));

    expect(result.current.session.totalTokens).toBe(0);
    expect(result.current.session.lastSeconds).toBeNull();
  });

  it("hasError is true when the deployment list query fails, distinct from having no running deployments", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } }),
      ),
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });

    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.isPending).toBe(false);
    expect(result.current.running).toEqual([]);
  });

  it("retry runs the query again, and on success hasError turns false and deployments return", async () => {
    let fail = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        fail
          ? new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } })
          : new Response(JSON.stringify([deployment("d1")]), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }),
      ),
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.hasError).toBe(true));

    fail = false;
    act(() => {
      result.current.actions.retry();
    });

    await waitFor(() => expect(result.current.running).toHaveLength(1));
    expect(result.current.hasError).toBe(false);
  });

  it("changing the system prompt after sending sets systemPromptChanged, and clearing the session resets it", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setSystemPrompt("Be terse.");
    });
    expect(result.current.systemPromptChanged).toBe(false);

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });
    expect(result.current.systemPromptChanged).toBe(false);

    act(() => {
      result.current.actions.setSystemPrompt("You are a pirate.");
    });
    expect(result.current.systemPromptChanged).toBe(true);

    act(() => {
      result.current.actions.clearSession();
    });
    expect(result.current.systemPromptChanged).toBe(false);
  });

  it("sending again right after changing the prompt keeps the notice, because the old turns are still in context", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    await act(async () => {
      await result.current.actions.send();
    });
    act(() => {
      result.current.actions.setSystemPrompt("You are a pirate.");
      result.current.actions.setInput("again");
    });
    await act(async () => {
      await result.current.actions.send();
    });

    expect(result.current.systemPromptChanged).toBe(true);
  });
  it("sends no sampling parameters by default", async () => {
    const fetchMock = mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    await sendText(result, "hi");

    const [body] = chatBodies(fetchMock);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("top_p");
    expect(body).not.toHaveProperty("max_tokens");
    expect(body.stream).toBe(true);
  });

  it("sends the matching fields once customized and omits them again after a reset", async () => {
    const fetchMock = mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setSampling("temperature", 0.7);
      result.current.actions.setSampling("topP", 0.9);
      result.current.actions.setSampling("maxTokens", 2048);
    });
    await sendText(result, "hi");
    act(() => {
      result.current.actions.resetSampling();
    });
    await sendText(result, "again");

    const [first, second] = chatBodies(fetchMock);
    expect(first).toMatchObject({ temperature: 0.7, top_p: 0.9, max_tokens: 2048 });
    expect(second).not.toHaveProperty("temperature");
    expect(second).not.toHaveProperty("top_p");
    expect(second).not.toHaveProperty("max_tokens");
  });

  it("the system prompt is empty by default and no system message is sent", async () => {
    const fetchMock = mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    await sendText(result, "hi");

    expect(result.current.systemPrompt).toBe("");
    expect(chatBodies(fetchMock)[0].messages[0].role).toBe("user");
  });

  it("<think> in content is split into reasoning and the history carries only the answer", async () => {
    const fetchMock = mockChat(sseBody(["<think>hmm</think>Answer"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    await sendText(result, "hi");
    expect(result.current.turns[1]).toMatchObject({ reasoning: "hmm", content: "Answer" });

    await sendText(result, "again");
    const sent = chatBodies(fetchMock)[1];
    expect(sent.messages).toContainEqual({ role: "assistant", content: "Answer" });
  });

  it("reports the reasoning seconds as soon as the answer appears in the stream, without waiting for the end", async () => {
    const clock = { now: 0 };
    vi.spyOn(performance, "now").mockImplementation(() => clock.now);
    const delta = (d: object) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`;
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    mockTimedChat(
      clock,
      [
        { at: 1300, data: delta({ reasoning: "think" }) },
        { at: 2500, data: delta({ content: "Answer" }) },
      ],
      hold,
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    clock.now = 1000;
    act(() => {
      result.current.actions.setInput("hi");
    });
    act(() => {
      void result.current.actions.send();
    });
    await waitFor(() => expect(result.current.turns[1]?.content).toBe("Answer"));

    expect(result.current.turns[1].streaming).toBe(true);
    expect(result.current.turns[1].reasoningMs).toBe(1200);

    release();
    await waitFor(() => expect(result.current.busy).toBe(false));
  });

  it("ttft and reasoning seconds", async () => {
    const clock = { now: 0 };
    vi.spyOn(performance, "now").mockImplementation(() => clock.now);
    const delta = (d: object) => `data: ${JSON.stringify({ choices: [{ delta: d }] })}\n\n`;
    mockTimedChat(clock, [
      { at: 1300, data: delta({ reasoning: "think" }) },
      { at: 2500, data: delta({ content: "Answer" }) },
      { at: 3000, data: "data: [DONE]\n\n" },
    ]);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    clock.now = 1000;
    await sendText(result, "hi");

    const turn = result.current.turns[1];
    expect(turn.stats?.ttftMs).toBe(300);
    expect(turn.reasoningMs).toBe(1200);
  });

  it("with streaming off, uses sendChatOnce and reads message.reasoning", async () => {
    const fetchMock = mockChat(
      JSON.stringify({
        choices: [{ message: { content: "A", reasoning: "R" } }],
        usage: { completion_tokens: 3, total_tokens: 5, prompt_tokens: 2 },
      }),
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setStream(false);
    });
    await sendText(result, "hi");

    expect(chatBodies(fetchMock)[0].stream).toBe(false);
    const turn = result.current.turns[1];
    expect(turn).toMatchObject({ content: "A", reasoning: "R" });
    expect(turn.stats?.ttftMs).toBeNull();
    expect(turn.stats?.tokens).toBe(3);
    expect(turn.reasoningMs).toBeUndefined();
  });

  it("falls back to reasoning_content when a non-streaming response has no message.reasoning", async () => {
    mockChat(JSON.stringify({ choices: [{ message: { content: "A", reasoning_content: "RC" } }] }));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setStream(false);
    });
    await sendText(result, "hi");

    expect(result.current.turns[1]).toMatchObject({ content: "A", reasoning: "RC" });
  });

  it("stopping during a non-streaming request marks it stopped rather than an error", async () => {
    mockNeverStartingChat();
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setStream(false);
      result.current.actions.setInput("hi");
    });
    act(() => {
      void result.current.actions.send();
    });
    await waitFor(() => expect(result.current.busy).toBe(true));
    act(() => {
      result.current.actions.stop();
    });

    await waitFor(() => expect(result.current.busy).toBe(false));
    const turn = result.current.turns[1];
    expect(turn.stopped).toBe(true);
    expect(turn.errorKey).toBeUndefined();
  });

  it("keeps the original text when the upstream rejects the request", async () => {
    mockChat(
      JSON.stringify({ detail: "playground.upstream_rejected", upstream_message: "too many images" }),
      400,
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    await sendText(result, "hi");

    const turn = result.current.turns[1];
    expect(turn.errorKey).toBe("playground.upstream_rejected");
    expect(turn.errorDetail).toBe("too many images");
  });

  it("maxTokensCustom records the state at the time of sending", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    await sendText(result, "hi");
    act(() => {
      result.current.actions.setSampling("maxTokens", 1024);
    });
    await sendText(result, "again");

    expect(result.current.turns[1].maxTokensCustom).toBe(false);
    expect(result.current.turns[3].maxTokensCustom).toBe(true);
  });

  it("session.lastSeconds is the duration of the latest turn", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    expect(result.current.session.lastSeconds).toBeNull();

    await sendText(result, "hi");
    await sendText(result, "again");

    expect(result.current.session.lastSeconds).toBe(result.current.turns[3].stats?.seconds);
  });

  it("supportsVision is decided by the recipe tasks and --language-model-only", async () => {
    const cases: [Record<string, unknown>, boolean][] = [
      [{}, true],
      [{ engine_overrides: { params: {}, extra_args: ["--language-model-only"] } }, false],
      [{ recipe_id: "missing/recipe" }, false],
      [{ recipe_id: "text/only" }, false],
    ];
    for (const [overrides, expected] of cases) {
      mockChat(sseBody(["ok"]), 200, [deployment("d1", "running", overrides)]);
      const { result, unmount } = renderHook(() => usePlaygroundSession(null), { wrapper });
      await waitFor(() => expect(result.current.selectedId).toBe("d1"));
      if (expected) {
        await waitFor(() => expect(result.current.supportsVision).toBe(true));
      } else {
        await waitFor(() =>
          expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith("/api/recipes"))).toBe(true),
        );
        await act(async () => {});
        expect(result.current.supportsVision).toBe(false);
      }
      unmount();
      vi.unstubAllGlobals();
      vi.stubGlobal("EventSource", FakeEventSource);
    }
  });

  it("addImages validates and accumulates images", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.supportsVision).toBe(true));
    const png = (name: string) => new File(["x"], name, { type: "image/png" });

    await act(async () => {
      await result.current.actions.addImages([new File(["x"], "a.gif", { type: "image/gif" })]);
    });
    expect(result.current.imageError).toBe("type");
    expect(result.current.images).toHaveLength(0);

    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" });
    await act(async () => {
      await result.current.actions.addImages([big]);
    });
    expect(result.current.imageError).toBe("size");

    await act(async () => {
      await result.current.actions.addImages([png("1.png")]);
    });
    expect(result.current.imageError).toBeNull();
    expect(result.current.images).toHaveLength(1);
    expect(result.current.images[0].name).toBe("1.png");
    expect(result.current.images[0].dataUrl).toMatch(/^data:image\/png;base64,/);

    await act(async () => {
      await result.current.actions.addImages([png("2.png"), png("3.png"), png("4.png")]);
    });
    expect(result.current.imageError).toBe("count");
    expect(result.current.images).toHaveLength(3);

    act(() => {
      result.current.actions.removeImage(0);
    });
    expect(result.current.images.map((image) => image.name)).toEqual(["2.png", "3.png"]);
  });

  it("sent images go into content parts and are resent with every later turn", async () => {
    const fetchMock = mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.supportsVision).toBe(true));

    await act(async () => {
      await result.current.actions.addImages([new File(["x"], "a.png", { type: "image/png" })]);
    });
    const dataUrl = result.current.images[0].dataUrl;
    await sendText(result, "what?");

    const parts = [{ type: "text", text: "what?" }, { type: "image_url", image_url: { url: dataUrl } }];
    const first = chatBodies(fetchMock)[0].messages;
    expect(first[first.length - 1]).toEqual({ role: "user", content: parts });
    expect(result.current.images).toEqual([]);
    expect(result.current.turns[0].images).toHaveLength(1);

    await sendText(result, "more?");
    const second = chatBodies(fetchMock)[1].messages;
    expect(second[0]).toEqual({ role: "user", content: parts });
    expect(second[second.length - 1]).toEqual({ role: "user", content: "more?" });
  });

  it("switching to a deployment without vision support clears pending images", async () => {
    mockChat(sseBody(["ok"]), 200, [
      deployment("d1"),
      deployment("d2", "running", { recipe_id: "text/only" }),
    ]);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.supportsVision).toBe(true));
    await act(async () => {
      await result.current.actions.addImages([new File(["x"], "a.png", { type: "image/png" })]);
    });
    expect(result.current.images).toHaveLength(1);

    act(() => {
      result.current.actions.select("d2");
    });
    expect(result.current.selectedId).toBe("d2");
    expect(result.current.supportsVision).toBe(false);
    expect(result.current.images).toEqual([]);
    expect(result.current.imageError).toBeNull();
  });

  it("a user message rejected by the upstream (images included) is no longer resent with the history", async () => {
    mockChat(JSON.stringify({ detail: "playground.upstream_rejected" }), 400);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.supportsVision).toBe(true));
    await act(async () => {
      await result.current.actions.addImages([new File(["x"], "a.png", { type: "image/png" })]);
    });
    await sendText(result, "rejected question");
    expect(result.current.turns[1].errorKey).toBe("playground.upstream_rejected");

    const fetchMock = mockChat(sseBody(["ok"]));
    await sendText(result, "plain");

    const sent = JSON.stringify(chatBodies(fetchMock)[0].messages);
    expect(sent).not.toContain("image_url");
    expect(sent).not.toContain("rejected question");
  });

  it("removes blank lines at the start of the answer (streaming and non-streaming)", async () => {
    const body =
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "think" } }] })}\n\n` +
      sseBody(["\n\nAnswer"]);
    mockChat(body);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    await sendText(result, "hi");
    expect(result.current.turns[1].content).toBe("Answer");

    mockChat(JSON.stringify({ choices: [{ message: { content: "\n\nOnce", reasoning: "R" } }] }));
    act(() => {
      result.current.actions.setStream(false);
    });
    await sendText(result, "again");
    expect(result.current.turns[3].content).toBe("Once");
  });

  it("clears pending when the pending deployment leaves the list, and it does not reappear if the deployment returns", async () => {
    const deployments = [deployment("d1"), deployment("d2")];
    mockChat(sseBody(["ok"]), 200, deployments);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");
    act(() => {
      result.current.actions.select("d2");
    });
    expect(result.current.pendingSwitchId).toBe("d2");

    deployments[1] = deployment("d2", "stopped");
    act(() => {
      result.current.actions.retry();
    });
    await waitFor(() => expect(result.current.running).toHaveLength(1));
    expect(result.current.pendingSwitchId).toBeNull();

    deployments[1] = deployment("d2");
    act(() => {
      result.current.actions.retry();
    });
    await waitFor(() => expect(result.current.running).toHaveLength(2));
    expect(result.current.pendingSwitchId).toBeNull();
    expect(result.current.turns).toHaveLength(2);
  });

  it("visionPending is true while recipes load and false afterwards", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    expect(result.current.visionPending).toBe(true);
    await waitFor(() => expect(result.current.supportsVision).toBe(true));
    expect(result.current.visionPending).toBe(false);
  });

  it("finish_reason length is stored on the Turn and does not count as an interruption", async () => {
    mockChat(sse({ choices: [{ delta: { reasoning: "r" } }] }) + sse(FINISH("length")) + DONE);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");

    expect(result.current.turns[1]).toMatchObject({ finishReason: "length", interrupted: false });
  });

  it("finish_reason abort marks interrupted even when usage and [DONE] arrive", async () => {
    mockChat(
      sse({ choices: [{ delta: { reasoning: "r" } }] }) +
        sse(FINISH("abort")) +
        sse({ choices: [], usage: { total_tokens: 9, completion_tokens: 3 } }) +
        DONE,
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");

    expect(result.current.turns[1]).toMatchObject({ finishReason: "abort", interrupted: true });
  });

  it("non-streaming also reads finish_reason: abort marks interrupted and length is stored on the Turn", async () => {
    mockChat(JSON.stringify({ choices: [{ message: { content: "A" }, finish_reason: "abort" }] }));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    act(() => {
      result.current.actions.setStream(false);
    });
    await sendText(result, "hi");
    expect(result.current.turns[1]).toMatchObject({ finishReason: "abort", interrupted: true });

    mockChat(JSON.stringify({ choices: [{ message: { content: "B" }, finish_reason: "length" }] }));
    await sendText(result, "again");
    expect(result.current.turns[3]).toMatchObject({ finishReason: "length", interrupted: false });
  });

  it("stores the original text of a mid-stream upstream error as errorDetail", async () => {
    mockChat(
      sse({ choices: [{ delta: { content: "partial" } }] }) +
        sse({ error: { message: "EngineCore encountered an issue" } }),
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "hi");

    const turn = result.current.turns[1];
    expect(turn.interrupted).toBe(true);
    expect(turn.errorKey).toBeUndefined();
    expect(turn.errorDetail).toBe("EngineCore encountered an issue");
  });

  it("refreshes the deployment list when sending hits a deployment that is not running", async () => {
    const deployments = [deployment("d1"), deployment("d2")];
    const fetchMock = mockChat(
      JSON.stringify({ detail: "playground.deployment_not_running" }), 409, deployments,
    );
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    deployments[0] = deployment("d1", "stopped");
    await sendText(result, "hi");

    await waitFor(() => expect(result.current.stoppedDeployment?.id).toBe("d1"));
    expect(listCalls(fetchMock)).toBe(2);
  });

  it("refreshes the list when a status event shows the selected deployment leaving running", async () => {
    const deployments = [deployment("d1"), deployment("d2")];
    const fetchMock = mockChat(sseBody(["ok"]), 200, deployments);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    const source = FakeEventSource.instances[0];
    expect(source).toBeDefined();

    act(() => source.emit(statusEvent("d1", "running")));
    expect(listCalls(fetchMock)).toBe(1);

    deployments[0] = deployment("d1", "stopped");
    act(() => source.emit(statusEvent("d1", "stopping")));
    await waitFor(() => expect(result.current.selectedId).toBe("d2"));
  });

  it("retryTurn removes the last failed turn and resends the same text and images", async () => {
    mockChat(JSON.stringify({ detail: "playground.upstream_unreachable" }), 502);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.supportsVision).toBe(true));
    await act(async () => {
      await result.current.actions.addImages([new File(["x"], "a.png", { type: "image/png" })]);
    });
    await sendText(result, "question");
    expect(result.current.canRetry).toBe(true);

    const fetchMock = mockChat(sseBody(["ok"]));
    await act(async () => {
      await result.current.actions.retryTurn();
    });

    expect(result.current.turns).toHaveLength(2);
    expect(result.current.turns[0]).toMatchObject({ role: "user", content: "question" });
    expect(result.current.turns[0].images).toHaveLength(1);
    expect(result.current.turns[1]).toMatchObject({ role: "assistant", content: "ok" });
    expect(result.current.canRetry).toBe(false);
    const sent = chatBodies(fetchMock)[0].messages;
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0])).toContain("image_url");
    expect(JSON.stringify(sent[0])).toContain("question");
  });

  it("canRetry is true only when the last turn failed or was interrupted", async () => {
    mockChat(sseBody(["ok"]));
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    expect(result.current.canRetry).toBe(false);
    await sendText(result, "hi");
    expect(result.current.canRetry).toBe(false);

    mockChat(sse({ choices: [{ delta: { content: "partial" } }] }));
    await sendText(result, "again");
    expect(result.current.turns[3].interrupted).toBe(true);
    expect(result.current.canRetry).toBe(true);
  });

  it("skips a turn with an empty answer entirely, so two user messages are never sent in a row", async () => {
    mockChat(sse({ choices: [{ delta: { reasoning: "r" } }] }) + sse(FINISH("length")) + DONE);
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    await sendText(result, "first");
    expect(result.current.turns[1].content).toBe("");

    const fetchMock = mockChat(sseBody(["ok"]));
    await sendText(result, "second");
    expect(chatBodies(fetchMock)[0].messages).toEqual([{ role: "user", content: "second" }]);
  });

  it("can clear while generating: aborts the request, empties the conversation, and ignores late updates", async () => {
    const fetchMock = mockAbortableChat();
    const { result } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));

    act(() => {
      result.current.actions.setInput("hi");
    });
    act(() => {
      void result.current.actions.send();
    });
    await waitFor(() => expect(result.current.turns[1]?.content).toBe("partial"));

    act(() => {
      result.current.actions.clearSession();
    });
    expect(result.current.turns).toEqual([]);
    expect(result.current.busy).toBe(false);
    const chatInit = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/chat"))?.[1];
    expect((chatInit as RequestInit).signal?.aborted).toBe(true);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(result.current.turns).toEqual([]);
    expect(result.current.session.totalTokens).toBe(0);
  });

  it("aborts the running generation when the page is left", async () => {
    const fetchMock = mockNeverStartingChat();
    const { result, unmount } = renderHook(() => usePlaygroundSession(null), { wrapper });
    await waitFor(() => expect(result.current.selectedId).toBe("d1"));
    act(() => result.current.actions.setInput("hi"));
    act(() => void result.current.actions.send());
    const chat = await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/chat"));
      expect(call).toBeDefined();
      return call;
    });
    expect(chat?.[1]?.signal?.aborted).toBe(false);
    unmount();
    expect(chat?.[1]?.signal?.aborted).toBe(true);
  });

  describe("preferred deployment missing from the cached list", () => {
    function renderWithStaleList(chatBody = sseBody(["hi"])) {
      const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
      });
      queryClient.setQueryData(["deployments"], [deployment("d1")]);
      mockChat(chatBody);
      return renderHook(() => usePlaygroundSession("d2"), {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
        ),
      });
    }

    it("switches to the preferred deployment once the fresh list contains it", async () => {
      const { result } = renderWithStaleList();
      expect(result.current.selectedId).toBe("d1");
      await waitFor(() => expect(result.current.running).toHaveLength(2));
      expect(result.current.selectedId).toBe("d2");
    });

    it("applies the preference only once, so the user's own choice stays", async () => {
      const { result } = renderWithStaleList();
      await waitFor(() => expect(result.current.selectedId).toBe("d2"));
      act(() => result.current.actions.select("d1"));
      act(() => result.current.actions.retry());
      await act(async () => {});
      expect(result.current.selectedId).toBe("d1");
    });
  });
});
