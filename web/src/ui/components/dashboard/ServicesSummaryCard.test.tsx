import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../../../i18n";
import type { DeploymentOut } from "../../../core/api/deployments";
import { ServicesSummaryCard } from "./ServicesSummaryCard";

function dep(status: DeploymentOut["status"]): DeploymentOut {
  return {
    id: Math.random().toString(36).slice(2), recipe_id: "r", variant_name: "v",
    port: 8100, served_model_name: "m", engine_overrides: null, gpu_indices: [0],
    image_tag: "t", status, error_key: null, error_params: null, started_at: null,
  };
}

describe("ServicesSummaryCard", () => {
  it("counts running, stopped and failed deployments", () => {
    render(
      <ServicesSummaryCard
        deployments={[dep("running"), dep("running"), dep("stopped"), dep("failed"), dep("checking_health")]}
      />,
    );
    expect(screen.getByText("SERVICES")).toBeInTheDocument();
    expect(screen.getByText("2 Running")).toBeInTheDocument();
    expect(screen.getByText("1 Stopped")).toBeInTheDocument();
    expect(screen.getByText("1 Failed")).toBeInTheDocument();
  });

  it("shows zeros with no deployments", () => {
    render(<ServicesSummaryCard deployments={[]} />);
    expect(screen.getByText("0 Running")).toBeInTheDocument();
    expect(screen.getByText("0 Stopped")).toBeInTheDocument();
    expect(screen.getByText("0 Failed")).toBeInTheDocument();
  });

  it("shows total output TPS and average TTFT, dashes when unknown", () => {
    const { rerender } = render(
      <ServicesSummaryCard deployments={[]} summary={{ output_tps: 123.4, ttft_avg_ms: 85 }} />,
    );
    expect(screen.getByText("Output TPS")).toBeInTheDocument();
    expect(screen.getByText("123")).toBeInTheDocument();
    expect(screen.getByText("Avg TTFT")).toBeInTheDocument();
    expect(screen.getByText("85 ms")).toBeInTheDocument();
    rerender(<ServicesSummaryCard deployments={[]} summary={null} />);
    expect(screen.getAllByText("—")).toHaveLength(2);
  });
});
