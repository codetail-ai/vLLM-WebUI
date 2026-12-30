import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { useDeployLifecycle } from "./useDeployLifecycle";

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

const recipeDetail = {
  id: "qwen/qwen3.5-4b", title: "Qwen3.5 4B", provider: "Qwen",
  hf_id: "Qwen/Qwen3.5-4B",
  context_length: 32768, base_args: ["--max-model-len", "8192"], features: [],
  variants: [
    {
      name: "default", model_id: "Qwen/Qwen3.5-4B", precision: "bf16",
      vram_minimum_gb: 10, extra_args: [], min_vllm_version: null, extra_env: {},
      modelscope_id: "Qwen/Qwen3.5-4B",
    },
    {
      name: "fp8", model_id: "Qwen/Qwen3.5-4B-FP8", precision: "fp8",
      vram_minimum_gb: 6, extra_args: [], min_vllm_version: null, extra_env: {},
      modelscope_id: "Qwen/Qwen3.5-4B-FP8",
    },
    {
      name: "nomap", model_id: "Qwen/Qwen3.5-4B-X", precision: "fp8",
      vram_minimum_gb: 6, extra_args: [], min_vllm_version: null, extra_env: {},
      modelscope_id: null,
    },
  ],
};

const checkOk = { ok: true, port: 8100, image_tag: "vllm/vllm-openai:v0.25.0" };

const deploymentRow = {
  id: "dep1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "Qwen3.5-4B", engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.25.0", status: "pending",
  error_key: null, error_params: null, started_at: null,
};

function mockBase(extra: Parameters<typeof mockFetch>[0] = []) {
  return mockFetch([
    { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
    { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
    { method: "GET", path: "variant_name=default", status: 200, body: null },
    { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
    ...extra,
  ]);
}

const engineImages = {
  repo: "vllm/vllm-openai",
  default_tag: "v0.25.0",
  images: [
    { tag: "v0.26.0", default: false, present: true },
    { tag: "v0.25.0", default: true, present: true },
  ],
};

function bodiesOf(fetchMock: ReturnType<typeof mockFetch>, method: string, path: string) {
  return fetchMock.mock.calls
    .filter(([url, init]) => String(url).endsWith(path) && (init?.method ?? "GET") === method)
    .map(([, init]) => JSON.parse(String(init?.body)));
}

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useDeployLifecycle", () => {
  it("prefills parameters from the precheck values and recipe defaults after the recipe loads", async () => {
    mockBase();
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );

    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    expect(result.current.overrides.servedModelName).toBe("Qwen3.5-4B");
    expect(result.current.overrides.maxModelLen).toBe("8192");
    expect(result.current.variant?.name).toBe("default");
    expect(result.current.canUseModelScope).toBe(true);
  });

  it("the parameter list includes the default-on reasoning parser (same rule as the backend build_command)", async () => {
    mockFetch([
      {
        method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200,
        body: {
          ...recipeDetail,
          features: {
            reasoning: { description: "", args: ["--reasoning-parser", "qwen3"] },
            tool_calling: { description: "", args: ["--enable-auto-tool-choice"] },
          },
        },
      },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      { method: "GET", path: "variant_name=default", status: 200, body: null },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.recipe).toBeDefined());
    expect(result.current.args).toEqual([
      "--max-model-len", "8192", "--reasoning-parser", "qwen3",
    ]);
  });

  it.each([
    [false, ["--default-chat-template-kwargs", '{"enable_thinking": false}']],
    [true, []],
    [null, []],
  ])(
    "template default parameters when thinking_default is %s (same rule as the backend build_command)",
    async (thinkingDefault, expected) => {
      mockFetch([
        {
          method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200,
          body: {
            ...recipeDetail,
            features: { reasoning: { description: "", args: ["--reasoning-parser", "qwen3"] } },
            variants: recipeDetail.variants.map((v) => ({ ...v, thinking_default: thinkingDefault })),
          },
        },
        { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
        { method: "GET", path: "variant_name=default", status: 200, body: null },
      ]);
      const { result } = renderHook(
        () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
        { wrapper },
      );
      await waitFor(() => expect(result.current.recipe).toBeDefined());
      expect(result.current.args).toEqual([
        "--max-model-len", "8192", "--reasoning-parser", "qwen3", ...expected,
      ]);
    },
  );

  it("leaves the reasoning feature out of the parameter list when it needs a plugin file", async () => {
    mockFetch([
      {
        method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200,
        body: {
          ...recipeDetail,
          features: {
            reasoning: {
              description: "",
              args: ["--reasoning-parser-plugin", "p.py", "--reasoning-parser", "nano_v3"],
            },
          },
        },
      },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      { method: "GET", path: "variant_name=default", status: 200, body: null },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.recipe).toBeDefined());
    expect(result.current.args).toEqual(["--max-model-len", "8192"]);
  });

  it("ModelScope is available for a quantized variant (model_id differs from hf_id) that has a mapping", async () => {
    mockBase([{ method: "GET", path: "variant_name=fp8", status: 200, body: null }]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "fp8"),
      { wrapper },
    );

    await waitFor(() => expect(result.current.variant?.name).toBe("fp8"));
    expect(result.current.canUseModelScope).toBe(true);
  });

  it("ModelScope is unavailable when the variant's modelscope_id is null", async () => {
    mockBase([{ method: "GET", path: "variant_name=nomap", status: 200, body: null }]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "nomap"),
      { wrapper },
    );

    await waitFor(() => expect(result.current.variant?.name).toBe("nomap"));
    expect(result.current.canUseModelScope).toBe(false);
  });

  it("sets isNotFound when the recipe does not exist", async () => {
    mockFetch([
      { method: "GET", path: "/api/recipes/nope", status: 404, body: { detail: "recipes.not_found" } },
    ]);
    const { result } = renderHook(() => useDeployLifecycle("nope", "default"), { wrapper });

    await waitFor(() => expect(result.current.isNotFound).toBe(true));
  });

  it("returns the row and locks the parameter fields once deployment starts", async () => {
    mockBase([
      { method: "POST", path: "/api/deployments", status: 200, body: deploymentRow },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));

    await act(async () => {
      await result.current.actions.start();
    });

    expect(result.current.deployment?.id).toBe("dep1");
    expect(result.current.locked).toBe(true);
    expect(result.current.canCancel).toBe(true);
    expect(result.current.actionErrorKey).toBeNull();
  });

  it("stores the error key rather than translated text when deployment fails", async () => {
    mockBase([
      {
        method: "POST", path: "/api/deployments", status: 409,
        body: { detail: "deployments.invalid_state" },
      },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));

    await act(async () => {
      await result.current.actions.start();
    });

    expect(result.current.actionErrorKey).toBe("deployments.invalid_state");
    expect(result.current.deployment).toBeNull();
  });

  it("unlocks the parameter fields when SSE reaches failed so the user can adjust and retry", async () => {
    mockBase([
      { method: "POST", path: "/api/deployments", status: 200, body: deploymentRow },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    await act(async () => {
      await result.current.actions.start();
    });
    expect(result.current.locked).toBe(true);

    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "dep1", status: "failed",
        error_key: "deploy.errors.runtime_oom", error_params: null,
      });
    });

    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(result.current.locked).toBe(false);
    expect(result.current.errorKey).toBe("deploy.errors.runtime_oom");
    expect(result.current.canCancel).toBe(false);
  });

  it("lists the available vLLM images", async () => {
    mockBase();
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.engineImages?.default_tag).toBe("v0.25.0"));
  });

  it("reruns the precheck with the edited ratio and image 400 ms after typing stops", async () => {
    const fetchMock = mockBase();
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    act(() => {
      result.current.actions.setOverrides({
        ...result.current.overrides, gpuMemoryUtilization: "0.9", imageTag: "v0.26.0",
      });
    });
    await waitFor(() =>
      expect(bodiesOf(fetchMock, "POST", "/api/deployments/precheck")).toContainEqual(
        expect.objectContaining({
          params: { gpu_memory_utilization: 0.9 }, image_tag: "v0.26.0",
        }),
      ),
    );
  });

  it("does not send an invalid ratio to the precheck", async () => {
    const fetchMock = mockBase();
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    act(() => {
      result.current.actions.setOverrides({ ...result.current.overrides, gpuMemoryUtilization: "1.5" });
    });
    await new Promise((r) => setTimeout(r, 500));
    for (const body of bodiesOf(fetchMock, "POST", "/api/deployments/precheck")) {
      expect(body.params ?? {}).toEqual({});
    }
  });

  it("sends the image tag and environment variables when deployment starts", async () => {
    const fetchMock = mockBase([
      { method: "POST", path: "/api/deployments", status: 200, body: deploymentRow },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    act(() => {
      result.current.actions.setOverrides({
        ...result.current.overrides, imageTag: "v0.26.0", env: "HF_HUB_OFFLINE=1",
      });
    });
    await act(async () => {
      await result.current.actions.start();
    });
    expect(bodiesOf(fetchMock, "POST", "/api/deployments")[0]).toMatchObject({
      image_tag: "v0.26.0", env: { HF_HUB_OFFLINE: "1" },
    });
  });

  it("prefills an existing deployment with its image tag and environment variables", async () => {
    mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      {
        method: "GET", path: "variant_name=default", status: 200,
        body: [{
          ...deploymentRow, status: "failed",
          engine_overrides: { params: {}, extra_args: [], image_tag: "v0.26.0", env: { A: "1" } },
        }],
      },
      { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.imageTag).toBe("v0.26.0"));
    expect(result.current.overrides.env).toBe("A=1");
  });

  it("retry clears old logs and subscribes to the new round of events", async () => {
    mockBase([
      { method: "POST", path: "/api/deployments", status: 200, body: deploymentRow },
      { method: "POST", path: "/api/deployments/dep1/retry", status: 200, body: deploymentRow },
      { method: "GET", path: "/api/deployments/dep1", status: 200, body: deploymentRow },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    await act(async () => {
      await result.current.actions.start();
    });
    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "dep1", status: "checking_health", error_key: null,
        error_params: null, log: { ts: 1, line: "old-boom" },
      });
    });
    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "dep1", status: "failed", error_key: "deploy.errors.runtime_oom",
        error_params: null, log: null,
      });
    });
    await waitFor(() => expect(result.current.status).toBe("failed"));
    expect(result.current.logs.map((l) => l.line)).toEqual(["old-boom"]);

    await act(async () => {
      await result.current.actions.retry();
    });

    expect(result.current.logs).toEqual([]);
    expect(FakeEventSource.instances).toHaveLength(2);
    act(() => {
      FakeEventSource.instances[1].emit({
        deployment_id: "dep1", status: "checking_health", error_key: null,
        error_params: null, log: { ts: 2, line: "new-ok" },
      });
    });
    expect(result.current.logs.map((l) => l.line)).toEqual(["new-ok"]);
  });

  it("still prefills parameters from recipe defaults when the existing deployment query fails", async () => {
    mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      { method: "GET", path: "variant_name=default", status: 500, body: { detail: "boom" } },
      { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );

    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    expect(result.current.deployment).toBeNull();
    expect(result.current.overrides.servedModelName).toBe("Qwen3.5-4B");
    expect(result.current.overrides.maxModelLen).toBe("8192");
  });

  it("the precheck for an existing deployment carries its own id and waits for the deployment query", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      {
        method: "GET", path: "variant_name=default", status: 200, wait: gate,
        body: [{ ...deploymentRow, status: "failed" }],
      },
      { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.recipe).toBeDefined());
    await act(async () => {});
    expect(bodiesOf(fetchMock, "POST", "/api/deployments/precheck")).toEqual([]);

    release();

    await waitFor(() =>
      expect(bodiesOf(fetchMock, "POST", "/api/deployments/precheck")).toHaveLength(1),
    );
    expect(bodiesOf(fetchMock, "POST", "/api/deployments/precheck")[0]).toMatchObject({
      deployment_id: "dep1",
    });
  });

  it("retry sends the current form values, and port and timeout in the retry arguments override the form fields", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      {
        method: "GET", path: "variant_name=default", status: 200,
        body: [{ ...deploymentRow, status: "failed" }],
      },
      { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
      { method: "POST", path: "/api/deployments/dep1/retry", status: 200, body: deploymentRow },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.servedModelName).toBe("Qwen3.5-4B"));
    act(() => {
      result.current.actions.setOverrides({
        ...result.current.overrides,
        port: "8200", servedModelName: "custom-name", extraArgs: "--foo",
        startupTimeoutMinutes: "15",
      });
    });

    await act(async () => {
      await result.current.actions.retry();
    });
    expect(bodiesOf(fetchMock, "POST", "/api/deployments/dep1/retry")[0]).toMatchObject({
      port: 8200, served_model_name: "custom-name", extra_args: "--foo",
      startup_timeout_minutes: 15,
    });

    await act(async () => {
      await result.current.actions.retry(9000, 30);
    });
    expect(bodiesOf(fetchMock, "POST", "/api/deployments/dep1/retry")[1]).toMatchObject({
      port: 9000, served_model_name: "custom-name", startup_timeout_minutes: 30,
    });
  });

  it("refetches failure_log on reaching failed and falls back to the snapshot value if that fails", async () => {
    const running = { ...deploymentRow, status: "checking_health", failure_log: "snapshot-log" };
    const failedEvent = {
      deployment_id: "dep1", status: "failed", error_key: "deploy.errors.runtime_oom",
      error_params: null, log: null,
    };
    const base = [
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      { method: "GET", path: "variant_name=default", status: 200, body: [running] },
      { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
    ];

    mockFetch([
      ...base,
      {
        method: "GET", path: "/api/deployments/dep1", status: 200,
        body: { ...running, status: "failed", failure_log: "fetched-log" },
      },
    ]);
    const first = renderHook(() => useDeployLifecycle("qwen/qwen3.5-4b", "default"), { wrapper });
    await waitFor(() => expect(first.result.current.deployment?.id).toBe("dep1"));
    expect(first.result.current.failureLog).toBe("snapshot-log");
    act(() => FakeEventSource.instances[0].emit(failedEvent));
    await waitFor(() => expect(first.result.current.failureLog).toBe("fetched-log"));
    first.unmount();

    FakeEventSource.reset();
    const secondFetch = mockFetch([
      ...base,
      { method: "GET", path: "/api/deployments/dep1", status: 500, body: { detail: "boom" } },
    ]);
    const second = renderHook(() => useDeployLifecycle("qwen/qwen3.5-4b", "default"), { wrapper });
    await waitFor(() => expect(second.result.current.deployment?.id).toBe("dep1"));
    act(() => FakeEventSource.instances[0].emit(failedEvent));
    await waitFor(() => expect(second.result.current.status).toBe("failed"));
    await waitFor(() =>
      expect(secondFetch.mock.calls.some(([url]) => String(url).endsWith("/api/deployments/dep1"))).toBe(true),
    );
    await act(async () => {});
    expect(second.result.current.failureLog).toBe("snapshot-log");
  });

  it("a null error_key in a live event overrides the old error in the snapshot", async () => {
    mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
      { method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk },
      {
        method: "GET", path: "variant_name=default", status: 200,
        body: [{
          ...deploymentRow, status: "running",
          error_key: "deployments.error.runtime_oom", error_params: { exit_code: 137 },
        }],
      },
      { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() =>
      expect(result.current.errorKey).toBe("deployments.error.runtime_oom"),
    );

    act(() => {
      FakeEventSource.instances[0].emit({
        deployment_id: "dep1", status: "stopped", error_key: null, error_params: null,
      });
    });

    await waitFor(() => expect(result.current.status).toBe("stopped"));
    expect(result.current.errorKey).toBeNull();
    expect(result.current.errorParams).toBeNull();
  });

  function existingHandlers(row: Record<string, unknown>, precheckWait?: Promise<unknown>) {
    return [
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 200, body: recipeDetail },
      {
        method: "POST", path: "/api/deployments/precheck", status: 200, body: checkOk,
        wait: precheckWait,
      },
      { method: "GET", path: "variant_name=default", status: 200, body: [{ ...deploymentRow, ...row }] },
      { method: "GET", path: "/api/engine-images", status: 200, body: engineImages },
      { method: "GET", path: "/api/deployments/dep1", status: 200, body: { ...deploymentRow, ...row } },
      { method: "POST", path: "/api/deployments/dep1/retry", status: 200, body: { ...deploymentRow, ...row } },
    ];
  }

  it("prefills an existing deployment without waiting for the precheck, so a retry keeps the saved settings", async () => {
    const fetchMock = mockFetch(existingHandlers(
      {
        status: "failed",
        engine_overrides: {
          params: { max_model_len: 4096 }, extra_args: ["--enforce-eager"],
          image_tag: "v0.26.0", env: { A: "1" },
        },
      },
      new Promise(() => {}),
    ));
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.deployment?.id).toBe("dep1"));
    await waitFor(() => expect(result.current.locked).toBe(false));
    await act(async () => {
      await result.current.actions.retry();
    });
    expect(bodiesOf(fetchMock, "POST", "/api/deployments/dep1/retry")[0]).toMatchObject({
      params: { max_model_len: 4096 }, extra_args: "--enforce-eager",
      image_tag: "v0.26.0", env: { A: "1" },
    });
  });

  it("does not retry before the recipe has loaded and the form is prefilled", async () => {
    const handlers = existingHandlers({ status: "failed" });
    const fetchMock = mockFetch([{ ...handlers[0], wait: new Promise(() => {}) }, ...handlers.slice(1)]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.deployment?.id).toBe("dep1"));
    expect(result.current.locked).toBe(true);
    await act(async () => {
      await result.current.actions.retry();
    });
    expect(bodiesOf(fetchMock, "POST", "/api/deployments/dep1/retry")).toEqual([]);
  });

  it("keeps the port given to retry, so the next retry does not send the old one", async () => {
    const fetchMock = mockFetch(existingHandlers({ status: "failed" }));
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    await act(async () => {
      await result.current.actions.retry(8105);
    });
    expect(result.current.overrides.port).toBe("8105");
    await act(async () => {
      await result.current.actions.retry();
    });
    expect(bodiesOf(fetchMock, "POST", "/api/deployments/dep1/retry")[1]).toMatchObject({ port: 8105 });
  });

  it.each([
    ["port", "81o5"],
    ["startupTimeoutMinutes", "60m"],
    ["maxModelLen", "8k"],
    ["gpuMemoryUtilization", "90%"],
  ] as const)("reports an invalid %s and sends no request", async (field, value) => {
    const fetchMock = mockFetch(existingHandlers({ status: "failed" }));
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.overrides.port).toBe("8100"));
    expect(result.current.fieldErrors).toEqual({});
    act(() => {
      result.current.actions.setOverrides({ ...result.current.overrides, [field]: value });
    });
    expect(Object.keys(result.current.fieldErrors)).toEqual([field]);
    await act(async () => {
      await result.current.actions.start();
      await result.current.actions.retry();
      await result.current.actions.applyConfig();
    });
    const writes = fetchMock.mock.calls.filter(
      ([url, init]) => init?.method && !String(url).endsWith("/precheck"),
    );
    expect(writes).toEqual([]);
  });

  it("reports a failed recipe request as hasError rather than isNotFound, and reload recovers", async () => {
    mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 500, body: { detail: "boom" } },
      { method: "GET", path: "variant_name=default", status: 200, body: null },
    ]);
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.hasError).toBe(true));
    expect(result.current.isNotFound).toBe(false);
    expect(result.current.canUseModelScope).toBeUndefined();

    mockBase();
    act(() => result.current.actions.reload());
    await waitFor(() => expect(result.current.recipe).toBeDefined());
    expect(result.current.hasError).toBe(false);
  });

  it("keeps showing the loaded recipe when a background refetch fails", async () => {
    mockBase();
    const { result } = renderHook(
      () => useDeployLifecycle("qwen/qwen3.5-4b", "default"),
      { wrapper },
    );
    await waitFor(() => expect(result.current.recipe).toBeDefined());
    const failing = mockFetch([
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 500, body: { detail: "boom" } },
    ]);
    act(() => result.current.actions.reload());
    await waitFor(() => expect(failing).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current.isNotFound).toBe(false);
    expect(result.current.hasError).toBe(false);
    expect(result.current.recipe).toBeDefined();
  });
});
