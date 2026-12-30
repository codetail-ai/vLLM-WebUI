import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeploymentOut } from "../../core/api/deployments";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch } from "../../test/mockFetch";
import { makeHardware, makeRecipe } from "../../test/recipeFixtures";
import { renderWithProviders } from "../../test/render";
import DashboardPage from "./DashboardPage";

function dep(overrides: Partial<DeploymentOut> = {}): DeploymentOut {
  return {
    id: Math.random().toString(36).slice(2), recipe_id: "qwen/qwen3.5-4b",
    variant_name: "default", port: 8001, served_model_name: "qwen3-14b-awq",
    engine_overrides: null, gpu_indices: [0], image_tag: "t", status: "running",
    error_key: null, error_params: null,
    started_at: new Date(Date.now() - 3_600_000).toISOString(),
    ...overrides,
  };
}

function handlers(deployments: DeploymentOut[], hardware = makeHardware()) {
  return [
    { method: "GET", path: "/api/hardware", status: 200, body: hardware },
    { method: "GET", path: "/api/deployments", status: 200, body: deployments },
    {
      method: "GET", path: "/api/recipes", status: 200,
      body: { source: { repo: "r", commit: "c", synced_at: "s" }, recipes: [makeRecipe()] },
    },
  ];
}

function setup(deployments: DeploymentOut[], hardware = makeHardware()) {
  vi.stubGlobal("EventSource", FakeEventSource);
  mockFetch(handlers(deployments, hardware));
  return renderWithProviders(<DashboardPage />);
}

afterEach(() => {
  FakeEventSource.reset();
});

describe("DashboardPage", () => {
  it("renders header, gpu cards from the query fallback, summary and table", async () => {
    setup([dep()]);
    expect(await screen.findByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New deployment" })).toBeInTheDocument();
    expect(await screen.findByText("GPU 0 · RTX 4090")).toBeInTheDocument();
    expect(await screen.findByText("1 Running")).toBeInTheDocument();
    const row = await screen.findByTestId("service-row");
    expect(within(row).getByText("qwen3-14b-awq")).toBeInTheDocument();
    expect(within(row).getByText("1h")).toBeInTheDocument();
  });

  it("prefers live SSE snapshots over the query fallback", async () => {
    setup([]);
    await screen.findByText("GPU 0 · RTX 4090");
    const source = FakeEventSource.instances[0];
    const live = makeHardware();
    live.gpus = [{ ...live.gpus[0], utilization_pct: 99 }];
    act(() => source.emit(live));
    expect(await screen.findByText("99%")).toBeInTheDocument();
  });

  it("shows the empty state with gpu cards still visible", async () => {
    setup([]);
    expect(await screen.findByText("No deployments running")).toBeInTheDocument();
    expect(
      screen.getByText("Deploy a model to see GPU and service metrics here."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse recipes" })).toBeInTheDocument();
    expect(await screen.findByText("GPU 0 · RTX 4090")).toBeInTheDocument();
    expect(screen.getByText("0 Running")).toBeInTheDocument();
  });

  it("shows the NoGpuGuide when hardware reports no_gpu", async () => {
    setup([], makeHardware({
      status: "no_gpu", gpus: [], total_vram_gb: 0,
      driver_version: null, error_key: "hardware.no_gpu.driver_missing",
    }));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("No GPU detected")).toBeInTheDocument();
  });

  it("shows an error with retry when the deployments poll fails", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      { method: "GET", path: "/api/hardware", status: 200, body: makeHardware() },
      { method: "GET", path: "/api/deployments", status: 500, body: { detail: "boom" } },
      {
        method: "GET", path: "/api/recipes", status: 200,
        body: { source: { repo: "r", commit: "c", synced_at: "s" }, recipes: [] },
      },
    ]);
    renderWithProviders(<DashboardPage />);
    expect(await screen.findByText("Couldn't load deployments.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText("GPU 0 · RTX 4090")).toBeInTheDocument());
  });

  it("shows the needs-attention strip for failed deployments and hides it when healthy", async () => {
    setup([dep({ served_model_name: "broken", status: "failed", error_key: "deployments.error.runtime_oom" })]);
    const strip = await screen.findByRole("region", { name: "Needs attention" });
    expect(within(strip).getByText("Deployment failed")).toBeInTheDocument();
    expect(within(strip).getByText("broken")).toBeInTheDocument();
    expect(within(strip).getByText("The GPU ran out of memory at runtime")).toBeInTheDocument();
    expect(within(strip).getByRole("link", { name: "View" })).toHaveAttribute("href", "/deployments");
  });

  it("has no needs-attention strip when everything is fine", async () => {
    setup([dep()]);
    await screen.findByTestId("service-row");
    expect(screen.queryByRole("region", { name: "Needs attention" })).toBeNull();
  });

  it("shows service metrics in the table and summary", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    const d = dep({ id: "d1" });
    mockFetch([
      ...handlers([d]),
      {
        method: "GET", path: "/api/metrics/services", status: 200,
        body: {
          services: [{
            deployment_id: "d1", output_tps: 42, input_tps: 10, rps: 1, ttft_p95_ms: 250,
            waiting: 0, running: 1, kv_cache_pct: 12, sampled_at: 1, vram_used_gb: null, vram_allocated_gb: null,
          }],
          summary: { output_tps: 42, ttft_avg_ms: 180 },
        },
      },
    ]);
    renderWithProviders(<DashboardPage />);
    const row = await screen.findByTestId("service-row");
    expect(await within(row).findByText("250 ms")).toBeInTheDocument();
    expect(within(row).getByText("0 / 1")).toBeInTheDocument();
    expect(screen.getByText("180 ms")).toBeInTheDocument();
  });

  it("opens the GPU history drawer when a GPU card is clicked", async () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    mockFetch([
      ...handlers([]),
      {
        method: "GET", path: "/api/hardware/gpus/0/history?range=15m", status: 200,
        body: {
          timestamps: [1_700_000_000],
          series: {
            utilization_pct: [55], vram_used_mb: [2048], vram_total_mb: [24576],
            temperature_c: [61], power_w: [null],
          },
        },
      },
    ]);
    renderWithProviders(<DashboardPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Show GPU 0 history" }));
    const drawer = await screen.findByRole("dialog");
    expect(await within(drawer).findByText("GPU 55%")).toBeInTheDocument();
    expect(within(drawer).getByText("GPU 61°C")).toBeInTheDocument();
    expect(within(drawer).getByText("GPU —")).toBeInTheDocument();
  });
});
