import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeploymentOut } from "../../core/api/deployments";
import { mockFetch } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import DeploymentsPage from "./DeploymentsPage";

class FakeEventSource {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
}

const recipesBody = {
  source: { repo: "r", commit: "c", synced_at: "2026-07-12" },
  recipes: [
    {
      id: "qwen/qwen3.5-4b", title: "Qwen3.5 4B", provider: "Qwen",
      parameter_count: "4B", architecture: "dense", context_length: 32768,
      min_vllm_version: "0.23.0", tasks: ["text"], source_url: "https://x",
      variants: [
        { name: "default", model_id: "Qwen/Qwen3.5-4B", precision: "bf16", vram_minimum_gb: 10 },
      ],
      compatibility: {
        status: "compatible", best_variant: null, reason_key: null,
        reason_params: null, variants: [],
      },
    },
  ],
};

function deployment(overrides: Partial<DeploymentOut> = {}): DeploymentOut {
  return {
    id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
    served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
    image_tag: "vllm/vllm-openai:v0.25.0", status: "stopped",
    error_key: null, error_params: null, started_at: null,
    ...overrides,
  };
}

const hardwareBody = { status: "ok", gpus: [], total_vram_gb: 0, driver_version: "" };

describe("DeploymentsPage", () => {
  beforeEach(() => {
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  it("renders a card per deployment with the variant's repo id", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [deployment()] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    ]);
    renderWithProviders(<DeploymentsPage />, { route: "/deployments" });
    expect(await screen.findByText("qwen3.5-4b")).toBeInTheDocument();
    expect(screen.getByText("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start" })).toBeInTheDocument();
  });

  it("shows the API access card with api_key for running deployments", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200,
        body: [deployment({ status: "running" })] },
      { method: "GET", path: "/api/deployments/d1", status: 200,
        body: { ...deployment({ status: "running" }), api_key: "sk-live" } },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    ]);
    renderWithProviders(<DeploymentsPage />, { route: "/deployments" });
    expect(await screen.findByText("API ACCESS")).toBeInTheDocument();
    const baseUrlRow = screen.getByText("BASE URL").closest("div") as HTMLElement;
    expect(within(baseUrlRow).getByText("http://localhost:8100/v1")).toBeInTheDocument();
    expect(screen.queryByText("sk-live")).toBeNull();
  });

  it("shows the empty state with a recipes CTA", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    ]);
    renderWithProviders(<DeploymentsPage />, { route: "/deployments" });
    expect(await screen.findByText("No deployments yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browse recipes" })).toBeInTheDocument();
  });

  it("deletes through the confirm dialog", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [deployment()] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
      { method: "DELETE", path: "/api/deployments/d1", status: 204, body: null },
    ]);
    renderWithProviders(<DeploymentsPage />, { route: "/deployments" });
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete deployment" }));
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith("/api/deployments/d1") && init?.method === "DELETE",
        ),
      ).toBe(true);
    });
  });

  it("closes the confirm dialog and shows the error when delete fails", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [deployment()] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
      { method: "DELETE", path: "/api/deployments/d1", status: 502,
        body: { detail: "deployments.delete_failed" } },
    ]);
    renderWithProviders(<DeploymentsPage />, { route: "/deployments" });
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete deployment" }));
    expect(
      await screen.findByText("Couldn't remove the container, so the deployment was kept. Try again."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete deployment" })).toBeNull();
  });

  it("opens the metrics drawer for a running deployment and switches range", async () => {
    const series = {
      timestamps: [1_700_000_000, 1_700_000_015],
      series: {
        input_tps: [null, 5], output_tps: [null, 42], ttft_p50_ms: [null, 80],
        ttft_p95_ms: [null, 120], e2e_p50_ms: [null, 900], e2e_p95_ms: [null, 1500],
        waiting: [null, 0], running: [null, 1], kv_cache_pct: [null, 30],
      },
    };
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/deployments", status: 200,
        body: [deployment({ status: "running" })] },
      { method: "GET", path: "/api/deployments/d1", status: 200,
        body: { ...deployment({ status: "running" }), api_key: "sk-live" } },
      { method: "GET", path: "/api/deployments/d1/metrics?range=15m", status: 200, body: series },
      { method: "GET", path: "/api/deployments/d1/metrics?range=1h", status: 200, body: series },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    ]);
    renderWithProviders(<DeploymentsPage />, { route: "/deployments" });
    fireEvent.click(await screen.findByRole("button", { name: "Metrics" }));

    const drawer = await screen.findByRole("dialog");
    expect(within(drawer).getByText("qwen3.5-4b")).toBeInTheDocument();
    expect(await within(drawer).findByRole("img", { name: "Tokens per second" })).toBeInTheDocument();
    expect(within(drawer).getByText("out 42.0")).toBeInTheDocument();
    expect(within(drawer).getByText("p95 120 ms")).toBeInTheDocument();
    expect(within(drawer).getByText("KV 30%")).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole("button", { name: "1h" }));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("range=1h"))).toBe(true),
    );
    expect(within(drawer).getByRole("button", { name: "1h" })).toHaveAttribute("aria-pressed", "true");
  });

  it("deleting a running deployment requires typing its served model name", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/deployments", status: 200,
        body: [deployment({ status: "running" })] },
      { method: "GET", path: "/api/deployments/d1", status: 200,
        body: { ...deployment({ status: "running" }), api_key: "sk" } },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
      { method: "DELETE", path: "/api/deployments/d1", status: 204, body: null },
    ]);
    renderWithProviders(<DeploymentsPage />, { route: "/deployments" });
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const confirm = await screen.findByRole("button", { name: "Delete deployment" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Deployment name"), {
      target: { value: "qwen3.5-4b" },
    });
    fireEvent.click(confirm);
    await waitFor(() => {
      expect(
        fetchMock.mock.calls.some(
          ([url, init]) =>
            String(url).endsWith("/api/deployments/d1") && init?.method === "DELETE",
        ),
      ).toBe(true);
    });
  });

  it("Edit parameters opens the deploy page in edit mode", async () => {
    mockFetch([
      { method: "GET", path: "/api/deployments", status: 200, body: [deployment()] },
      { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
      { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
    ]);
    function Where() {
      const location = useLocation();
      return <p>{`at ${location.pathname}${location.search}`}</p>;
    }
    renderWithProviders(
      <Routes>
        <Route path="/deployments" element={<DeploymentsPage />} />
        <Route path="/deploy" element={<Where />} />
      </Routes>,
      { route: "/deployments" },
    );
    fireEvent.click(await screen.findByRole("button", { name: "Edit parameters" }));
    expect(
      await screen.findByText("at /deploy?recipe=qwen%2Fqwen3.5-4b&variant=default&edit=1"),
    ).toBeInTheDocument();
  });
});
