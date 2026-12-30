import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../i18n";
import type { BenchmarkCell, BenchmarkRunDetail } from "../../core/api/benchmarks";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import BenchmarksPage from "./BenchmarksPage";

const deployment = {
  id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.25.0", status: "running", error_key: null,
  error_params: null, started_at: null, failure_log: null, failed_at: null, smoke_result: null,
};

const cell = (concurrency: number): BenchmarkCell => ({
  concurrency, prompt_tokens: 512, output_tokens: 256, completed: 20, errored: 0,
  error_rate: 0, ttft_p50_ms: 25, ttft_p95_ms: 40, ttft_p99_ms: 50, itl_p50_ms: 8,
  itl_p95_ms: 9, itl_p99_ms: 10, latency_p50_ms: 2100, latency_p95_ms: 2300,
  latency_p99_ms: 2500, output_tps: 120 * concurrency, rps: concurrency / 2,
});

const run = (over: Partial<BenchmarkRunDetail> = {}): BenchmarkRunDetail => ({
  id: "r1", deployment_id: "d1", served_model_name: "qwen3.5-4b", scenario: "chat",
  prompt_tokens: 512, output_tokens: 256, concurrency_levels: [1, 2],
  seconds_per_level: 60, status: "completed", abort_reason: null, abort_detail: null,
  environment: {
    image_tag: "vllm/vllm-openai:v0.25.0", guidellm_version: "0.8.1",
    gpus: [{ index: 0, name: "NVIDIA GeForce RTX 4090", vram_total_mb: 24564 }],
  },
  created_at: "2026-11-16T00:00:00+00:00", finished_at: null,
  cells: [cell(1), cell(2)], progress: null, ...over,
});

function handlers(runs: BenchmarkRunDetail[], deployments = [deployment]) {
  return [
    { method: "GET", path: "/api/deployments", status: 200, body: deployments },
    { method: "GET", path: "/api/benchmarks", status: 200, body: runs },
    ...runs.map((r) => ({ method: "GET", path: `/api/benchmarks/${r.id}`, status: 200, body: r })),
  ];
}

beforeEach(() => {
  FakeEventSource.reset();
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("BenchmarksPage", () => {
  it("shows the empty state when there are no running deployments", async () => {
    mockFetch(handlers([], [{ ...deployment, status: "stopped" }]));
    renderWithProviders(<BenchmarksPage />);
    expect(await screen.findByText("No running deployments")).toBeInTheDocument();
    expect(screen.getByText("No benchmarks yet.")).toBeInTheDocument();
  });

  it("shows a failed delete even when no deployment is running", async () => {
    mockFetch([
      ...handlers([run()], [{ ...deployment, status: "stopped" }]),
      {
        method: "DELETE", path: "/api/benchmarks/r1", status: 409,
        body: { detail: "benchmarks.invalid_state" },
      },
    ]);
    renderWithProviders(<BenchmarksPage />);
    await screen.findByText("No running deployments");
    await userEvent.click((await screen.findAllByRole("button", { name: /^Delete/ }))[0]);
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /Delete/ }));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("has three scenarios with chat as the default, and warns about service impact before starting", async () => {
    const fetchMock = mockFetch([
      ...handlers([]),
      {
        method: "POST", path: "/api/benchmarks", status: 201,
        body: run({ id: "r9", status: "queued", cells: [] }),
      },
      {
        method: "GET", path: "/api/benchmarks/r9", status: 200,
        body: run({ id: "r9", status: "queued", cells: [] }),
      },
    ]);
    renderWithProviders(<BenchmarksPage />);
    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(3);
    expect(screen.getByRole("radio", { name: /Chat/ })).toHaveAttribute("aria-checked", "true");
    await userEvent.click(screen.getByRole("radio", { name: /RAG long context/ }));
    await userEvent.click(screen.getByRole("button", { name: "Start benchmark" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Service performance will be affected/)).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    await userEvent.click(within(dialog).getByRole("button", { name: "Start benchmark" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true),
    );
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === "POST");
    expect(JSON.parse(post?.[1]?.body as string).scenario).toBe("rag");
    expect(await screen.findByRole("status")).toHaveTextContent("Benchmark started.");
  });

  it("a completed run shows KPIs, four charts, and a detail table", async () => {
    mockFetch(handlers([run()]));
    renderWithProviders(<BenchmarksPage />);
    expect(await screen.findByText("Peak output throughput")).toBeInTheDocument();
    expect(screen.getByText("240 tok/s")).toBeInTheDocument();
    expect(screen.getAllByRole("img")).toHaveLength(4);
    expect(screen.getAllByTestId("chart-bar")).toHaveLength(8);
    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")).toHaveLength(3);
    expect(screen.getByText(/NVIDIA GeForce RTX 4090/)).toBeInTheDocument();
  });

  it("an aborted run shows the reason instead of a report", async () => {
    mockFetch(handlers([
      run({ status: "failed", abort_reason: "target_changed", cells: [] }),
    ]));
    renderWithProviders(<BenchmarksPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/restarted, stopped or had its settings changed/);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("a run in progress shows progress per level, can be cancelled, and disables the start button", async () => {
    const running = run({
      status: "running", cells: [],
      progress: { current_concurrency: 2, level_started_at: null, done: [cell(1)] },
    });
    const fetchMock = mockFetch([
      ...handlers([running]),
      {
        method: "POST", path: "/api/benchmarks/r1/cancel", status: 200,
        body: run({ status: "canceled", abort_reason: "user_aborted", cells: [] }),
      },
    ]);
    renderWithProviders(<BenchmarksPage />);
    expect(await screen.findByText("120 tok/s")).toBeInTheDocument();
    expect(screen.getByText(/Running · \d+ \/ 60 s/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start benchmark" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Cancel benchmark" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/r1/cancel"))).toBe(true),
    );
  });

  it("history entries can be deleted (after confirmation)", async () => {
    const fetchMock = mockFetch([
      ...handlers([run()]),
      { method: "DELETE", path: "/api/benchmarks/r1", status: 204, body: null },
    ]);
    renderWithProviders(<BenchmarksPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete benchmark" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) => String(url).endsWith("/api/benchmarks/r1") && init?.method === "DELETE",
        ),
      ).toBe(true),
    );
  });
});
