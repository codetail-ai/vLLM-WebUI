import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DeploymentOut } from "../../../core/api/deployments";
import { renderWithProviders } from "../../../test/render";
import { DeploymentCard } from "./DeploymentCard";

const deployment: DeploymentOut = {
  id: "d1", recipe_id: "qwen/qwen3.5-4b", variant_name: "default", port: 8100,
  served_model_name: "qwen3.5-4b", engine_overrides: null, gpu_indices: [0],
  image_tag: "vllm/vllm-openai:v0.25.0", status: "running",
  error_key: null, error_params: null, started_at: null,
};

const noop = () => {};
const baseProps = {
  deployment, repoId: "Qwen/Qwen3.5-4B", busy: false, showLogs: false,
  errorKey: null, errorParams: null,
  onStop: noop, onStart: noop, onCancel: noop, onRetry: noop, onDelete: noop,
  onToggleLogs: noop, onOpenMetrics: noop,
};

describe("DeploymentCard", () => {
  it("shows served name over the variant's HF repo id, not the recipe title", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="running" />);
    expect(screen.getByText("qwen3.5-4b")).toBeInTheDocument();
    expect(screen.getByText("REPO")).toBeInTheDocument();
    expect(screen.getByText("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    expect(screen.queryByText("RECIPE")).toBeNull();
  });

  it("shows the vLLM image tag", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="running" />);
    expect(screen.getByText("IMAGE")).toBeInTheDocument();
    expect(screen.getByText("v0.25.0")).toBeInTheDocument();
  });

  it("links the served name to the deployment detail page", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="running" />);
    expect(screen.getByRole("link", { name: "qwen3.5-4b" })).toHaveAttribute("href", "/deployments/d1");
  });

  it("running shows Stop / View logs / Delete", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="running" />);
    expect(screen.getByRole("button", { name: "Stop" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "View logs" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
  });

  it("running offers Metrics; other statuses do not", () => {
    const onOpenMetrics = vi.fn();
    const { unmount } = renderWithProviders(
      <DeploymentCard {...baseProps} status="running" onOpenMetrics={onOpenMetrics} />,
    );
    screen.getByRole("button", { name: "Metrics" }).click();
    expect(onOpenMetrics).toHaveBeenCalledOnce();
    unmount();
    renderWithProviders(<DeploymentCard {...baseProps} status="stopped" />);
    expect(screen.queryByRole("button", { name: "Metrics" })).toBeNull();
  });

  it("stopped shows Start / Delete", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="stopped" />);
    expect(screen.getByRole("button", { name: "Start" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("failed shows Retry / View logs / Delete and the error headline", () => {
    renderWithProviders(
      <DeploymentCard
        {...baseProps}
        status="failed"
        errorKey="deployments.error.runtime_exit"
        errorParams={{ exit_code: 2 }}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(screen.getByText("vLLM stopped unexpectedly")).toBeInTheDocument();
  });

  it("stopped can view logs too", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="stopped" />);
    expect(screen.getByRole("button", { name: "View logs" })).toBeEnabled();
  });

  it("offers Edit parameters on settled cards and Edit & retry on failed", () => {
    const onEdit = vi.fn();
    const { unmount } = renderWithProviders(
      <DeploymentCard {...baseProps} status="running" onEdit={onEdit} />,
    );
    screen.getByRole("button", { name: "Edit parameters" }).click();
    expect(onEdit).toHaveBeenCalled();
    unmount();
    renderWithProviders(
      <DeploymentCard
        {...baseProps}
        status="failed"
        errorKey="deployments.error.runtime_exit"
        errorParams={{ exit_code: 2 }}
        onEdit={onEdit}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Edit & retry" })).toBeEnabled();
  });

  it("hides Edit while transitional", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="checking_health" onEdit={noop} />);
    expect(screen.queryByRole("button", { name: "Edit parameters" })).toBeNull();
  });

  it("shows the smoke test result on running cards", () => {
    renderWithProviders(
      <DeploymentCard
        {...baseProps}
        deployment={{ ...deployment, smoke_result: { ok: true, latency_ms: 230, ran_at: 1 } }}
        status="running"
      />,
    );
    expect(screen.getByText("Smoke test passed · 230 ms")).toBeInTheDocument();
  });

  it("failed card carries the saved failure log", () => {
    renderWithProviders(
      <DeploymentCard
        {...baseProps}
        deployment={{ ...deployment, status: "failed", failure_log: "Traceback: boom" }}
        status="failed"
        errorKey="deployments.error.container_exited"
        errorParams={{ exit_code: 1 }}
      />,
    );
    expect(screen.getByText("Failure log")).toBeInTheDocument();
    expect(screen.getByText("Traceback: boom")).toBeInTheDocument();
  });

  it("shows a dash instead of a meaningless Port 0 when the precheck finds no port and the deployment fails", () => {
    renderWithProviders(
      <DeploymentCard
        {...baseProps}
        deployment={{ ...deployment, port: 0, status: "failed" }}
        status="failed"
        errorKey="deployments.error.port_conflict"
        errorParams={{ range_min: 8100 }}
      />,
    );
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("runtime VRAM failure (no params) uses the runtime body, not the placeholder body", () => {
    renderWithProviders(
      <DeploymentCard
        {...baseProps}
        status="failed"
        errorKey="deployments.error.vram_insufficient"
        errorParams={{}}
      />,
    );
    expect(
      screen.getByText(
        "The GPU ran out of memory while loading the model. Free up VRAM or choose a smaller model.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\{\{required_gb\}\}/)).toBeNull();
  });

  it("pre-flight VRAM failure interpolates required / free GB", () => {
    renderWithProviders(
      <DeploymentCard
        {...baseProps}
        status="failed"
        errorKey="deployments.error.vram_insufficient"
        errorParams={{ required_gb: 17, free_gb: 8 }}
      />,
    );
    expect(
      screen.getByText(
        "This recipe needs 17 GB of VRAM; only 8 GB is currently free. Stop another deployment to free up memory, or choose a smaller model.",
      ),
    ).toBeInTheDocument();
  });

  it("transitional status disables delete and hides other actions", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="stopping" />);
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    expect(screen.getByText("Stopping")).toBeInTheDocument();
  });

  it("offers Cancel while starting, since a deployment stuck pulling an image could not otherwise be handled from the list", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="pulling_image" />);
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
  });

  it("offers no Cancel while stopping, since the user already asked to stop and the backend always returns 409", () => {
    renderWithProviders(<DeploymentCard {...baseProps} status="stopping" />);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("fires callbacks", async () => {
    const onStop = vi.fn();
    renderWithProviders(
      <DeploymentCard {...baseProps} status="running" onStop={onStop} />,
    );
    screen.getByRole("button", { name: "Stop" }).click();
    expect(onStop).toHaveBeenCalled();
  });
});
