import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { GpuMetricCard } from "./GpuMetricCard";

const GPU = {
  index: 0, name: "NVIDIA GeForce RTX 4090",
  vram_total_mb: 24576, vram_used_mb: 21811,
  utilization_pct: 87, temperature_c: 64,
  uuid: "GPU-1", power_w: 215.4, power_limit_w: 450,
};

describe("GpuMetricCard", () => {
  it("renders name, temperature, utilization and vram", () => {
    render(<GpuMetricCard gpu={GPU} deployments={[]} onOpen={() => {}} />);
    expect(screen.getByText("GPU 0 · RTX 4090")).toBeInTheDocument();
    expect(screen.getByText("64°C")).toBeInTheDocument();
    expect(screen.getByText("Utilization")).toBeInTheDocument();
    expect(screen.getByText("87%")).toBeInTheDocument();
    expect(screen.getByText("VRAM")).toBeInTheDocument();
    expect(screen.getByText("21.3 / 24.0 GB")).toBeInTheDocument();
  });

  it("sizes the meter bars by percentage", () => {
    render(<GpuMetricCard gpu={GPU} deployments={[]} onOpen={() => {}} />);
    const bars = screen.getAllByRole("presentation");
    expect(bars[0]).toHaveStyle({ width: "87%" });
    expect(bars[1]).toHaveStyle({ width: `${(21811 / 24576) * 100}%` });
  });

  it("shows power with its limit and the deployments on the card", () => {
    render(<GpuMetricCard gpu={GPU} deployments={["qwen", "llama"]} onOpen={() => {}} />);
    expect(screen.getByText("215 / 450 W")).toBeInTheDocument();
    expect(screen.getByText("qwen, llama")).toBeInTheDocument();
  });

  it("shows dashes when power is unsupported and nothing runs on the card", () => {
    render(
      <GpuMetricCard gpu={{ ...GPU, power_w: null, power_limit_w: null }} deployments={[]} onOpen={() => {}} />,
    );
    expect(screen.getAllByText("—")).toHaveLength(2);
  });

  it("opens the history drawer on click", async () => {
    const onOpen = vi.fn();
    render(<GpuMetricCard gpu={GPU} deployments={[]} onOpen={onOpen} />);
    await userEvent.click(screen.getByRole("button", { name: "Show GPU 0 history" }));
    expect(onOpen).toHaveBeenCalledOnce();
  });

  it("announces its values along with the action", () => {
    render(<GpuMetricCard gpu={GPU} deployments={["qwen"]} onOpen={() => {}} />);
    const card = screen.getByRole("button", { name: "Show GPU 0 history" });
    for (const value of ["64°C", "87%", "21.3 / 24.0 GB", "215 / 450 W", "qwen"]) {
      expect(card).toHaveAccessibleDescription(expect.stringContaining(value));
    }
  });
});
