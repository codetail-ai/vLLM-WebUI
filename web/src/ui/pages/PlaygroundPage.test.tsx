import { act, fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeploymentOut } from "../../core/api/deployments";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import PlaygroundPage from "./PlaygroundPage";

const hardwareBody = { status: "ok", gpus: [], total_vram_gb: 0, driver_version: "" };

function deployment(overrides: Partial<DeploymentOut> = {}): DeploymentOut {
  return {
    id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
    served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
    image_tag: "vllm/vllm-openai:v0.25.0", status: "running",
    error_key: null, error_params: null, started_at: null,
    ...overrides,
  };
}

function recipesBody(tasks: string[] = ["text"]) {
  return {
    source: { repo: "vllm-project/recipes", commit: "abc", synced_at: "2026-11-01T00:00:00Z" },
    recipes: [{ id: "qwen/qwen3.5-4b", title: "Qwen3.5 4B", tasks }],
  };
}

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

function mockPage(deployments: DeploymentOut[], tasks?: string[]) {
  return mockFetch([
    { method: "GET", path: "/api/deployments", status: 200, body: deployments },
    { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    { method: "GET", path: "/api/recipes", status: 200, body: recipesBody(tasks) },
  ]);
}

describe("PlaygroundPage", () => {
  it("shows the empty state when no deployment is running", async () => {
    mockPage([deployment({ status: "stopped" })]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    expect(await screen.findByText("No running deployments")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to Deployments" })).toBeInTheDocument();
  });

  it("preselects the deployment named by the ?deployment= query param", async () => {
    mockPage([
      deployment({ id: "d1", served_model_name: "model-a" }),
      deployment({ id: "d2", served_model_name: "model-b" }),
    ]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground?deployment=d2" });
    expect(await screen.findByRole("combobox")).toHaveValue("d2");
  });

  it("lists only running deployments and auto-selects the first", async () => {
    mockPage([
      deployment({ id: "d1", served_model_name: "model-a" }),
      deployment({ id: "d2", served_model_name: "model-b" }),
      deployment({ id: "d3", served_model_name: "model-c", status: "stopped" }),
    ]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const picker = await screen.findByRole("combobox");
    expect(picker).toHaveValue("d1");
    expect(screen.getByRole("option", { name: "model-a" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "model-b" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "model-c" })).not.toBeInTheDocument();
  });
});

function sseResponse(events: string[]): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) controller.enqueue(enc.encode(e));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

function openSseResponse(): { response: Response; controller: ReadableStreamDefaultController<Uint8Array> } {
  const enc = new TextEncoder();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
      controller.enqueue(enc.encode(sseDelta("partial")));
    },
  });
  return {
    response: new Response(stream, {
      status: 200,
      headers: { "Content-Type": "text/event-stream" },
    }),
    controller: ctrl,
  };
}

function abortableSseResponse(init?: RequestInit): Response {
  const enc = new TextEncoder();
  let ctrl!: ReadableStreamDefaultController<Uint8Array>;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      ctrl = controller;
      controller.enqueue(enc.encode(sseDelta("partial")));
    },
  });
  init?.signal?.addEventListener("abort", () => {
    ctrl.error(new DOMException("The user aborted a request.", "AbortError"));
  });
  return new Response(stream, {
    status: 200,
    headers: { "Content-Type": "text/event-stream" },
  });
}

const sseDelta = (text: string) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
const sseUsage = `data: ${JSON.stringify({
  choices: [],
  usage: { prompt_tokens: 8, completion_tokens: 5, total_tokens: 13 },
})}\n\n`;

function stubChatFetch(
  deployments: DeploymentOut[],
  chat: (init?: RequestInit) => Response | Promise<Response>,
) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input.toString();
    const method = init?.method ?? "GET";
    if (method === "POST" && url.endsWith("/api/playground/chat")) return chat(init);
    if (url.endsWith("/api/deployments")) {
      return new Response(JSON.stringify(deployments), { status: 200 });
    }
    if (url.endsWith("/api/hardware")) {
      return new Response(JSON.stringify(hardwareBody), { status: 200 });
    }
    if (url.endsWith("/api/recipes")) {
      return new Response(JSON.stringify(recipesBody()), { status: 200 });
    }
    throw new Error(`no fetch handler for ${method} ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("PlaygroundPage chat", () => {
  it("sends a message, streams the reply, and shows per-reply stats", async () => {
    const fetchMock = stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("Hello"), sseDelta(" there"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Hello there")).toBeInTheDocument();
    expect(screen.getByText("hi")).toBeInTheDocument();
    expect(await screen.findByText(/5 tokens/)).toBeInTheDocument();

    const chatCall = fetchMock.mock.calls.find(
      ([url, init]) => String(url).endsWith("/api/playground/chat") && init?.method === "POST",
    );
    const body = JSON.parse(String(chatCall?.[1]?.body));
    expect(body.deployment_id).toBe("d1");
    expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("max_tokens");
  });

  it("shows the model's reasoning in a collapsible block apart from the answer", async () => {
    const thought = `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "Let me think." } }] })}\n\n`;
    stubChatFetch([deployment()], () =>
      sseResponse([thought, sseDelta("Answer"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("Answer")).toBeInTheDocument();
    const summary = screen.getByText(/^Thought for \d+\.\ds$/);
    const block = summary.closest("details");
    expect(block).not.toBeNull();
    expect(block).toHaveTextContent("Let me think.");
    expect(block).not.toHaveAttribute("open");
  });

  it("hints about context when reasoning ended before any answer and Max tokens is not customized", async () => {
    const thought = `data: ${JSON.stringify({ choices: [{ delta: { reasoning: "Still thinking" } }] })}\n\n`;
    const finish = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "length" }] })}\n\n`;
    stubChatFetch([deployment()], () =>
      sseResponse([thought, finish, sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(
      await screen.findByText(
        "The model ran out of context while thinking and hasn't answered yet. Clear the conversation or shorten the prompt, then try again.",
      ),
    ).toBeInTheDocument();
  });

  it("sends the full history on the second turn", async () => {
    const fetchMock = stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("reply"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");

    fireEvent.change(input, { target: { value: "first" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("reply");

    fireEvent.change(input, { target: { value: "second" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findAllByText("reply");

    const calls = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith("/api/playground/chat"),
    );
    const body = JSON.parse(String(calls[1][1]?.body));
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual([
      "user", "assistant", "user",
    ]);
    expect(body.messages[1].content).toBe("reply");
    expect(body.messages[2].content).toBe("second");
  });

  it("shows an error card when the backend rejects the request", async () => {
    stubChatFetch(
      [deployment()],
      () =>
        new Response(
          JSON.stringify({ detail: "playground.deployment_not_running" }),
          { status: 409 },
        ),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(
      await screen.findByText(
        "This deployment is not running anymore. Pick a running deployment and try again.",
      ),
    ).toBeInTheDocument();
  });

  it("marks the reply interrupted when the stream breaks", async () => {
    stubChatFetch([deployment()], () =>
      sseResponse([
        sseDelta("partial"),
        'data: {"error": {"key": "playground.stream_interrupted"}}\n\n',
      ]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("partial")).toBeInTheDocument();
    expect(await screen.findByText("INTERRUPTED")).toBeInTheDocument();
  });

  it("keeps the interrupted conversation when the only deployment stops mid-stream", async () => {
    const deployments = [deployment({ served_model_name: "qwen-4b" })];
    stubChatFetch(deployments, () =>
      sseResponse([
        sseDelta("partial"),
        'data: {"error": {"key": "playground.stream_interrupted"}}\n\n',
      ]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("INTERRUPTED")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    deployments[0] = deployment({ served_model_name: "qwen-4b", status: "failed" });
    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "d1", status: "failed", error_key: null, error_params: null, log: null,
      });
    });

    expect(
      await screen.findByText("qwen-4b has stopped. Clear the conversation or pick another deployment to continue."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No running deployments")).not.toBeInTheDocument();
    expect(screen.getByText("partial")).toBeInTheDocument();
    expect(screen.getByText("INTERRUPTED")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Send a message… (Shift+Enter for newline)")).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Clear conversation" }));
    expect(await screen.findByText("No running deployments")).toBeInTheDocument();
  });

  it("shows typing dots until the first chunk arrives, then replaces them with content", async () => {
    const enc = new TextEncoder();
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        ctrl = controller;
      },
    });
    stubChatFetch(
      [deployment()],
      () => new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    fireEvent.change(await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)"), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByTestId("typing-dots")).toBeInTheDocument();

    ctrl.enqueue(enc.encode(sseDelta("Hello")));
    ctrl.enqueue(enc.encode(sseUsage));
    ctrl.enqueue(enc.encode("data: [DONE]\n\n"));
    ctrl.close();

    expect(await screen.findByText("Hello")).toBeInTheDocument();
    expect(screen.queryByTestId("typing-dots")).not.toBeInTheDocument();
  });

  it("disables the deployment picker (but not Clear) while a reply is streaming", async () => {
    const { response, controller } = openSseResponse();
    stubChatFetch([deployment(), deployment({ id: "d2", served_model_name: "model-b" })], () => response);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    fireEvent.change(await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)"), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await screen.findByText("partial");
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear conversation" })).not.toBeDisabled();

    const enc = new TextEncoder();
    controller.enqueue(enc.encode(sseUsage));
    controller.enqueue(enc.encode("data: [DONE]\n\n"));
    controller.close();

    expect(await screen.findByText(/5 tokens/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear conversation" })).not.toBeDisabled();
    expect(screen.getByRole("combobox")).not.toBeDisabled();
  });

  it("swaps the send button for a stop button while streaming, and pressing it keeps the content and marks STOPPED", async () => {
    stubChatFetch([deployment()], (init) => abortableSseResponse(init));
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const input = await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)");
    fireEvent.change(input, { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(await screen.findByText("partial")).toBeInTheDocument();
    const stopButton = await screen.findByRole("button", { name: "Stop" });

    fireEvent.click(stopButton);

    expect(await screen.findByText("STOPPED")).toBeInTheDocument();
    expect(screen.getByText("partial")).toBeInTheDocument();
    expect(screen.queryByText("INTERRUPTED")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
  });
});

describe("PlaygroundPage params panel", () => {
  it("sends the edited system prompt and slider values", async () => {
    const fetchMock = stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const promptInput = await screen.findByLabelText("System prompt");
    fireEvent.change(promptInput, { target: { value: "Be terse." } });
    fireEvent.change(screen.getByLabelText("Temperature"), { target: { value: "1.5" } });
    fireEvent.change(screen.getByLabelText("Max tokens"), { target: { value: "256" } });

    fireEvent.change(screen.getByPlaceholderText("Send a message… (Shift+Enter for newline)"), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("ok");

    const chatCall = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/api/playground/chat"),
    );
    const body = JSON.parse(String(chatCall?.[1]?.body));
    expect(body.messages[0]).toEqual({ role: "system", content: "Be terse." });
    expect(body.temperature).toBe(1.5);
    expect(body.max_tokens).toBe(256);
  });

  it("accumulates session stats in the conversation header and clears them", async () => {
    stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    fireEvent.change(await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)"), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("ok");

    expect(screen.getByText(/^last \d+\.\ds$/)).toBeInTheDocument();
    expect(screen.getByText("13 tokens")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear conversation" }));
    expect(screen.queryByText("ok")).not.toBeInTheDocument();
    expect(screen.queryByText(/^\d+ tokens$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^last /)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear conversation" })).toBeDisabled();
  });

  it("suggests clearing the session only after the system prompt changes, and the notice disappears once cleared", async () => {
    stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const hint = "System prompt changed. Earlier turns remain in context — clear the conversation for a clean run.";

    fireEvent.change(await screen.findByPlaceholderText("Send a message… (Shift+Enter for newline)"), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("ok");
    expect(screen.queryByText(hint)).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("System prompt"), {
      target: { value: "You are a pirate." },
    });
    expect(screen.getByText(hint)).toBeInTheDocument();
    expect(screen.getByLabelText("System prompt")).toHaveAttribute(
      "aria-describedby",
      "pg-system-prompt-hint",
    );

    fireEvent.click(screen.getByRole("button", { name: "Clear conversation" }));
    expect(screen.queryByText(hint)).not.toBeInTheDocument();
  });

  it("shows an error with retry, not the empty state, when the list query fails", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 500, body: {} },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    ]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });

    expect(await screen.findByText("Couldn't load deployments.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(screen.queryByText("No running deployments")).not.toBeInTheDocument();
  });
});

const PLACEHOLDER = "Send a message… (Shift+Enter for newline)";

function chatCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith("/api/playground/chat") && init?.method === "POST",
  );
}

describe("PlaygroundPage input and layout", () => {
  it("Enter sends and Shift+Enter does not", async () => {
    const fetchMock = stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const textarea = await screen.findByPlaceholderText(PLACEHOLDER);
    fireEvent.change(textarea, { target: { value: "hi" } });

    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(chatCalls(fetchMock)).toHaveLength(0);

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(await screen.findByText("ok")).toBeInTheDocument();
    expect(chatCalls(fetchMock)).toHaveLength(1);
  });

  it("Enter during IME composition does not send", async () => {
    const fetchMock = stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const textarea = await screen.findByPlaceholderText(PLACEHOLDER);
    fireEvent.change(textarea, { target: { value: "hello" } });

    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
    expect(chatCalls(fetchMock)).toHaveLength(0);
    expect(textarea).toHaveValue("hello");
  });

  it("the Enter that confirms an IME candidate in Safari (keyCode 229) does not send", async () => {
    const fetchMock = stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const textarea = await screen.findByPlaceholderText(PLACEHOLDER);
    fireEvent.change(textarea, { target: { value: "hello" } });

    fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });
    expect(chatCalls(fetchMock)).toHaveLength(0);
    expect(textarea).toHaveValue("hello");
  });

  it("does not show the no-vision notice while recipes are loading", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [deployment()] },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody(), wait: new Promise(() => {}) },
    ]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    expect(await screen.findByRole("button", { name: "Attach image" })).toBeDisabled();
    expect(screen.queryByText("This deployment doesn't accept images")).not.toBeInTheDocument();
  });

  it("switching deployments with a conversation opens a confirmation dialog first", async () => {
    stubChatFetch(
      [deployment(), deployment({ id: "d2", served_model_name: "model-b" })],
      () => sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    fireEvent.change(await screen.findByPlaceholderText(PLACEHOLDER), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("ok");

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "d2" } });
    expect(await screen.findByRole("dialog", { name: "Switch deployment?" })).toHaveTextContent(
      "Switching to model-b clears the current conversation.",
    );
    expect(screen.getByRole("combobox", { hidden: true })).toHaveValue("d1");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("d1");
    expect(screen.getByText("ok")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "d2" } });
    await screen.findByRole("dialog", { name: "Switch deployment?" });
    fireEvent.click(screen.getByRole("button", { name: "Switch and clear" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("combobox")).toHaveValue("d2");
    expect(screen.queryByText("ok")).not.toBeInTheDocument();
    expect(screen.queryByText("hi")).not.toBeInTheDocument();
  });

  it("the attach button is disabled with a hint for a deployment without vision", async () => {
    mockPage([deployment()], ["text"]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    expect(await screen.findByRole("button", { name: "Attach image" })).toBeDisabled();
    expect(screen.getByText("This deployment doesn't accept images")).toBeInTheDocument();
  });

  it("a vision deployment can attach images, shows thumbnails, and can remove them", async () => {
    mockPage([deployment()], ["text", "multimodal"]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const attach = await screen.findByRole("button", { name: "Attach image" });
    await vi.waitFor(() => expect(attach).not.toBeDisabled());
    expect(screen.queryByText("This deployment doesn't accept images")).not.toBeInTheDocument();

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).not.toBeNull();
    const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "cat.png", { type: "image/png" });
    fireEvent.change(fileInput!, { target: { files: [pngFile] } });

    expect(await screen.findByRole("img", { name: "cat.png" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove cat.png" }));
    expect(screen.queryByRole("img", { name: "cat.png" })).not.toBeInTheDocument();
  });

  it("clears the file input after images are chosen so the same file can be chosen again", async () => {
    mockPage([deployment()], ["text", "multimodal"]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const attach = await screen.findByRole("button", { name: "Attach image" });
    await vi.waitFor(() => expect(attach).not.toBeDisabled());

    const fileInput = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    const valueSetter = vi.spyOn(fileInput, "value", "set");
    try {
      const pngFile = new File([new Uint8Array([137, 80, 78, 71])], "cat.png", { type: "image/png" });
      fireEvent.change(fileInput, { target: { files: [pngFile] } });

      expect(await screen.findByRole("img", { name: "cat.png" })).toBeInTheDocument();
      expect(valueSetter).toHaveBeenCalledWith("");
    } finally {
      valueSetter.mockRestore();
    }
  });

  it("shows the reason for a rejected image", async () => {
    mockPage([deployment()], ["multimodal"]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const attach = await screen.findByRole("button", { name: "Attach image" });
    await vi.waitFor(() => expect(attach).not.toBeDisabled());

    const gif = new File(["x"], "anim.gif", { type: "image/gif" });
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [gif] } });
    expect(await screen.findByText("Only PNG, JPEG or WebP images")).toBeInTheDocument();
  });

  it("meta shows the last latency and tokens but not the message count", async () => {
    stubChatFetch([deployment()], () =>
      sseResponse([sseDelta("ok"), sseUsage, "data: [DONE]\n\n"]),
    );
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    fireEvent.change(await screen.findByPlaceholderText(PLACEHOLDER), {
      target: { value: "hi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("ok");

    expect(await screen.findByText(/^last \d+\.\ds$/)).toBeInTheDocument();
    expect(screen.getByText("13 tokens")).toBeInTheDocument();
    expect(screen.queryByText(/messages/)).not.toBeInTheDocument();
  });

  it("the clear conversation button is in the page header, and an empty conversation disables it and hides meta", async () => {
    mockPage([deployment()]);
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    const clear = await screen.findByRole("button", { name: "Clear conversation" });
    expect(clear).toBeDisabled();
    expect(clear.closest("header")).not.toBeNull();
    expect(screen.queryByText("0 tokens")).not.toBeInTheDocument();
  });

  it("clearing while generating aborts the request and empties the conversation", async () => {
    let chatInit: RequestInit | undefined;
    stubChatFetch([deployment()], (init) => {
      chatInit = init;
      return abortableSseResponse(init);
    });
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    fireEvent.change(await screen.findByPlaceholderText(PLACEHOLDER), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("partial");

    fireEvent.click(screen.getByRole("button", { name: "Clear conversation" }));
    expect(chatInit?.signal?.aborted).toBe(true);
    expect(screen.queryByText("partial")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Send" })).toBeInTheDocument();
  });

  it("shows a retry button when the last turn failed, and pressing it resends the same text", async () => {
    let calls = 0;
    stubChatFetch([deployment()], () => {
      calls += 1;
      return calls === 1
        ? new Response(JSON.stringify({ detail: "playground.upstream_unreachable" }), { status: 502 })
        : sseResponse([sseDelta("second try"), sseUsage, "data: [DONE]\n\n"]);
    });
    renderWithProviders(<PlaygroundPage />, { route: "/playground" });
    fireEvent.change(await screen.findByPlaceholderText(PLACEHOLDER), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    fireEvent.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByText("second try")).toBeInTheDocument();
    expect(screen.getAllByText("hi")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});
