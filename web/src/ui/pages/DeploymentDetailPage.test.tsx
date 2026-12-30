import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeploymentDetailOut } from "../../core/api/deployments";
import { FakeEventSource } from "../../test/fakeEventSource";
import { mockFetch, type FetchHandler } from "../../test/mockFetch";
import { renderWithProviders } from "../../test/render";
import DeploymentDetailPage from "./DeploymentDetailPage";

const recipesBody = {
  source: { repo: "r", commit: "c", synced_at: "2026-07-12" },
  recipes: [
    { id: "qwen/qwen3.5-4b", variants: [{ name: "default", model_id: "Qwen/Qwen3.5-4B" }] },
  ],
};

const hardwareBody = { status: "ok", gpus: [], total_vram_gb: 0, driver_version: "" };

function detail(overrides: Partial<DeploymentDetailOut> = {}): DeploymentDetailOut {
  return {
    id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
    served_model_name: "qwen3.5-4b",
    engine_overrides: { params: { max_model_len: 4096 }, extra_args: ["--dtype", "half"] },
    gpu_indices: [0], image_tag: "vllm/vllm-openai:v0.25.0", status: "running",
    error_key: null, error_params: null, started_at: null,
    api_key: "sk-live", model_path: "/data/models/qwen",
    command: ["--model", "/models/qwen", "--api-key=****", "--max-model-len", "4096"],
    ...overrides,
  };
}

function LocationProbe() {
  return <span data-testid="location">{useLocation().pathname}</span>;
}

function renderPage(body: DeploymentDetailOut | null, extra: FetchHandler[] = [], route = "/deployments/d1") {
  const fetchMock = mockFetch([
    ...extra,
    body
      ? { method: "GET", path: "/api/deployments/d1", status: 200, body }
      : { method: "GET", path: "/api/deployments/d1", status: 404, body: { detail: "deployments.not_found" } },
    { method: "GET", path: "/api/recipes", status: 200, body: recipesBody },
    { method: "GET", path: "/api/hardware", status: 200, body: hardwareBody },
  ]);
  renderWithProviders(
    <>
      <Routes>
        <Route path="/deployments/:id" element={<DeploymentDetailPage />} />
        <Route path="/deployments" element={<span>list page</span>} />
      </Routes>
      <LocationProbe />
    </>,
    { route },
  );
  return fetchMock;
}

describe("DeploymentDetailPage", () => {
  beforeEach(() => {
    FakeEventSource.reset();
    vi.stubGlobal("EventSource", FakeEventSource);
  });

  it("shows the overview fields and header actions", async () => {
    renderPage(detail());
    expect(await screen.findByRole("heading", { name: "qwen3.5-4b" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByText("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    expect(screen.getByText("/data/models/qwen")).toBeInTheDocument();
    expect(screen.getByText("vllm/vllm-openai:v0.25.0")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit parameters" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("shows overrides and the masked startup command on the parameters tab", async () => {
    renderPage(detail());
    fireEvent.click(await screen.findByRole("tab", { name: "Parameters" }));
    expect(screen.getByText("params.max_model_len")).toBeInTheDocument();
    expect(screen.getByText("--dtype half")).toBeInTheDocument();
    const command = screen.getByTestId("startup-command");
    expect(command.textContent).toContain("'--api-key=****'");
    expect(command.textContent).not.toContain("sk-live");
  });

  it("opens the tab named in the query string", async () => {
    renderPage(detail({ status: "stopped" }), [], "/deployments/d1?tab=api");
    expect(await screen.findByRole("tab", { name: "API access" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("API access is available while the deployment is running.")).toBeInTheDocument();
  });

  it("shows a not-found state for an unknown id", async () => {
    renderPage(null);
    expect(await screen.findByText("Deployment not found")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to deployments" })).toHaveAttribute("href", "/deployments");
  });

  it("offers rollback when failed with parameters that differ from the last success", async () => {
    const fetchMock = renderPage(
      detail({
        status: "failed",
        error_key: "deployments.error.runtime_oom",
        error_params: {},
        engine_overrides: { params: { max_model_len: 99999 }, extra_args: [] },
        last_good_overrides: { params: { max_model_len: 4096 }, extra_args: [] },
      }),
      [{ method: "POST", path: "/api/deployments/d1/retry", status: 200, body: detail({ status: "pending" }) }],
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Restore last successful parameters & retry" }),
    );
    const dialog = await screen.findByRole("dialog");
    const row = within(dialog).getByText("params.max_model_len").closest("tr") as HTMLElement;
    expect(within(row).getByText("99999")).toBeInTheDocument();
    expect(within(row).getByText("4096")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Restore & retry" }));
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/api/deployments/d1/retry"));
      expect(call && JSON.parse(String(call[1]?.body))).toEqual({ restore_last_good: true });
    });
  });

  it("does not offer rollback when the parameters match the last success", async () => {
    renderPage(
      detail({
        status: "failed",
        error_key: "deployments.error.runtime_oom",
        error_params: {},
        engine_overrides: null,
        last_good_overrides: { params: {}, extra_args: [] },
      }),
    );
    expect(await screen.findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Restore last successful parameters & retry" }),
    ).toBeNull();
  });

  it("returns to the list after deleting", async () => {
    renderPage(detail({ status: "stopped" }), [
      { method: "DELETE", path: "/api/deployments/d1", status: 200, body: null },
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    fireEvent.click(await screen.findByRole("button", { name: "Delete deployment" }));
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/deployments$/));
  });

  it("the horizontal scroll area of the parameters tab is keyboard focusable", async () => {
    renderPage(detail());
    fireEvent.click(await screen.findByRole("tab", { name: "Parameters" }));
    expect(screen.getByTestId("startup-command")).toHaveAttribute("tabindex", "0");
  });

  it("the log SSE is open only while the logs tab is open and closes on leaving it", async () => {
    const logStreams = () =>
      FakeEventSource.instances.filter((source) => source.url.endsWith("/container-logs"));
    renderPage(detail());
    await screen.findByRole("heading", { name: "qwen3.5-4b" });
    expect(logStreams()).toHaveLength(0);

    fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    await waitFor(() => expect(logStreams()).toHaveLength(1));
    expect(logStreams()[0].closed).toBe(false);

    fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    await waitFor(() => expect(logStreams()[0].closed).toBe(true));
    expect(logStreams()).toHaveLength(1);
  });
});
