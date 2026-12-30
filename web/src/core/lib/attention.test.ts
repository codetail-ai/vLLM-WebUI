import { describe, expect, it } from "vitest";
import type { DeploymentOut } from "../api/deployments";
import type { GpuInfo, HardwareInfo } from "../api/hardware";
import { collectAttention, VRAM_FULL_PCT } from "./attention";

function dep(overrides: Partial<DeploymentOut> = {}): DeploymentOut {
  return {
    id: "d1", recipe_id: "r", variant_name: "v", port: 8100, served_model_name: "m",
    engine_overrides: null, gpu_indices: [0], image_tag: "t", status: "running",
    error_key: null, error_params: null, started_at: null,
    ...overrides,
  };
}

function gpu(index: number, usedPct: number): GpuInfo {
  return {
    index, name: "g", vram_total_mb: 10000, vram_used_mb: usedPct * 100,
    utilization_pct: 0, temperature_c: 40, uuid: null, power_w: null, power_limit_w: null,
  };
}

function hw(gpus: GpuInfo[]): HardwareInfo {
  return { status: "ok", gpus, total_vram_gb: 0, driver_version: "x", error_key: null };
}

describe("collectAttention", () => {
  it("returns an empty array when there are no problems", () => {
    expect(collectAttention([dep()], hw([gpu(0, 99)]))).toEqual([]);
    expect(collectAttention([], null)).toEqual([]);
  });

  it("lists failed deployments with their error_key and parameters", () => {
    const failed = dep({
      id: "f", status: "failed", error_key: "deployments.error.runtime_oom",
      error_params: { gb: 3 },
    });
    expect(collectAttention([failed], hw([]))).toEqual([
      { kind: "deploymentFailed", key: "failed:f", deployment: failed },
    ]);
  });

  it("GPU detection error", () => {
    const info: HardwareInfo = {
      status: "no_gpu", gpus: [], total_vram_gb: 0, driver_version: null,
      error_key: "hardware.no_gpu.nvml_error",
    };
    expect(collectAttention([], info)).toEqual([
      { kind: "gpuError", key: "gpu-error", errorKey: "hardware.no_gpu.nvml_error" },
    ]);
  });

  it(`lists VRAM ≥${VRAM_FULL_PCT}% only when no running deployment is on the card`, () => {
    const full = gpu(1, 96);
    const items = collectAttention([dep({ gpu_indices: [0] })], hw([gpu(0, 99), full, gpu(2, 94)]));
    expect(items).toEqual([{ kind: "gpuVramFull", key: "vram:1", gpu: full }]);
  });

  it("stopped/failed deployments do not count as using the card, but starting ones do (loading weights fills it anyway)", () => {
    const g = gpu(0, 99);
    expect(collectAttention([dep({ status: "stopped" })], hw([g]))).toHaveLength(1);
    expect(collectAttention([dep({ status: "checking_health" })], hw([g]))).toEqual([]);
  });

  it("order: failed deployments → GPU errors → VRAM full", () => {
    const items = collectAttention(
      [dep({ id: "f", status: "failed", gpu_indices: [] })],
      hw([gpu(0, 99)]),
    );
    expect(items.map((i) => i.kind)).toEqual(["deploymentFailed", "gpuVramFull"]);
  });
});
