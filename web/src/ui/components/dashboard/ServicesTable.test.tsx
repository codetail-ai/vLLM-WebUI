import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DeploymentOut } from "../../../core/api/deployments";
import { makeRecipe } from "../../../test/recipeFixtures";
import { renderWithProviders } from "../../../test/render";
import { colors } from "../../theme";
import { ServicesTable } from "./ServicesTable";

function dep(overrides: Partial<DeploymentOut> = {}): DeploymentOut {
  return {
    id: Math.random().toString(36).slice(2), recipe_id: "qwen/qwen3.5-4b",
    variant_name: "default", port: 8001, served_model_name: "qwen3-14b-awq",
    engine_overrides: null, gpu_indices: [0], image_tag: "t", status: "running",
    error_key: null, error_params: null, started_at: null,
    ...overrides,
  };
}

const RECIPES = [
  makeRecipe({
    variants: [
      { name: "default", model_id: "nvidia/Qwen3.5-4B-NVFP4", precision: "nvfp4", vram_minimum_gb: 10, modelscope_id: null },
    ],
  }),
];

const STARTED = new Date(Date.now() - ((3 * 24 + 6) * 60 + 42) * 60_000 - 30_000).toISOString();

describe("ServicesTable", () => {
  it("renders headers and a running row with all columns", () => {
    renderWithProviders(
      <ServicesTable
        deployments={[dep({ gpu_indices: [0, 1], started_at: STARTED })]}
        recipes={RECIPES}
      />,
    );
    for (const header of ["Service", "Status", "GPU", "VRAM", "Port", "Uptime"]) {
      expect(screen.getByText(header)).toBeInTheDocument();
    }
    expect(screen.getByText("Deployed services")).toBeInTheDocument();
    expect(screen.getByText("qwen3-14b-awq")).toBeInTheDocument();
    expect(screen.getByText("nvidia/Qwen3.5-4B-NVFP4")).toBeInTheDocument();
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("GPU 0+1")).toBeInTheDocument();
    expect(screen.getByText(":8001")).toBeInTheDocument();
    expect(screen.getByText("3d 6h")).toBeInTheDocument();
  });

  it("keeps the service column readable and scrolls horizontally when narrow", () => {
    renderWithProviders(<ServicesTable deployments={[dep()]} recipes={RECIPES} />);
    const nameCell = screen.getByText("qwen3-14b-awq").parentElement!;
    expect(nameCell).toHaveStyle({ minWidth: "150px" });
    const row = screen.getByTestId("service-row");
    const scroller = row.parentElement!.parentElement!;
    expect(scroller).toHaveStyle({ overflowX: "auto" });
    expect(parseInt(row.parentElement!.style.minWidth, 10)).toBeGreaterThanOrEqual(1106);
  });

  it("dashes gpu, vram and uptime for stopped rows", () => {
    renderWithProviders(<ServicesTable deployments={[dep({ status: "stopped" })]} recipes={RECIPES} />);
    expect(screen.getAllByText("-")).toHaveLength(3);
    expect(screen.getByText(":8001")).toBeInTheDocument();
  });

  it("highlights failed rows with error copy and red background", () => {
    renderWithProviders(
      <ServicesTable
        deployments={[dep({
          status: "failed",
          error_key: "deployments.error.runtime_oom",
          error_params: {},
        })]}
        recipes={RECIPES}
      />,
    );
    expect(screen.getByText("The GPU ran out of memory at runtime")).toBeInTheDocument();
    expect(screen.getByTestId("service-row")).toHaveStyle({
      background: colors.dangerBg,
    });
    expect(screen.getByText("GPU 0")).toBeInTheDocument();
  });

  it("links each row to /deployments (read-only dashboard)", () => {
    renderWithProviders(<ServicesTable deployments={[dep()]} recipes={RECIPES} />);
    expect(screen.getByRole("link", { name: "Open in deployments" })).toHaveAttribute(
      "href",
      "/deployments",
    );
  });

  it("shows TPS, TTFT p95, queue and KV cache for running rows", () => {
    const row = dep({ id: "d1" });
    renderWithProviders(
      <ServicesTable
        deployments={[row]}
        recipes={RECIPES}
        metrics={{
          d1: {
            deployment_id: "d1", output_tps: 42.25, input_tps: 10, rps: 1, ttft_p95_ms: 1250,
            waiting: 2, running: 5, kv_cache_pct: 37.4, sampled_at: 1,
            vram_used_gb: 15.2, vram_allocated_gb: 22.1,
          },
        }}
      />,
    );
    for (const header of ["TPS", "TTFT p95", "Queue", "KV cache"]) {
      expect(screen.getByText(header)).toBeInTheDocument();
    }
    expect(screen.getByText("42.3")).toBeInTheDocument();
    expect(screen.getByText("1.25 s")).toBeInTheDocument();
    expect(screen.getByText("2 / 5")).toBeInTheDocument();
    expect(screen.getByText("37%")).toBeInTheDocument();
    expect(screen.getByText("15.2 / 22.1 GB")).toBeInTheDocument();
    expect(screen.queryByText("10 GB")).not.toBeInTheDocument();
  });

  it("dashes the unknown half of VRAM used / allocated", () => {
    const metrics = {
      d1: {
        deployment_id: "d1", output_tps: null, input_tps: null, rps: null, ttft_p95_ms: null,
        waiting: null, running: null, kv_cache_pct: null, sampled_at: null,
        vram_used_gb: null, vram_allocated_gb: 22.1,
      },
    };
    renderWithProviders(
      <ServicesTable deployments={[dep({ id: "d1" })]} recipes={RECIPES} metrics={metrics} />,
    );
    expect(screen.getByText("— / 22.1 GB")).toBeInTheDocument();
  });

  it("shows em dashes for metrics that are null or missing", () => {
    renderWithProviders(<ServicesTable deployments={[dep()]} recipes={RECIPES} />);
    expect(screen.getAllByText("—")).toHaveLength(5);
  });

  it("uses the range headline when no port is free", () => {
    renderWithProviders(
      <ServicesTable
        deployments={[dep({
          status: "failed",
          error_key: "deployments.error.port_conflict",
          error_params: { range_min: 8100, range_max: 8199 },
        })]}
        recipes={RECIPES}
      />,
    );
    expect(screen.getByText("No free port available")).toBeInTheDocument();
  });
});
