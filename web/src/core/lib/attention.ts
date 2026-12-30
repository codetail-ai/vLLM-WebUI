import type { DeploymentOut } from "../api/deployments";
import type { GpuInfo, HardwareInfo } from "../api/hardware";

export const VRAM_FULL_PCT = 95;

export type AttentionItem =
  | { kind: "deploymentFailed"; key: string; deployment: DeploymentOut }
  | { kind: "gpuError"; key: string; errorKey: string }
  | { kind: "gpuVramFull"; key: string; gpu: GpuInfo };

export function collectAttention(
  rows: DeploymentOut[],
  hardware: HardwareInfo | null,
): AttentionItem[] {
  const items: AttentionItem[] = rows
    .filter((d) => d.status === "failed")
    .map((d) => ({ kind: "deploymentFailed", key: `failed:${d.id}`, deployment: d }));
  if (hardware?.status === "no_gpu" && hardware.error_key) {
    items.push({ kind: "gpuError", key: "gpu-error", errorKey: hardware.error_key });
  }
  const occupied = new Set(
    rows
      .filter((d) => d.status !== "stopped" && d.status !== "failed")
      .flatMap((d) => d.gpu_indices),
  );
  for (const gpu of hardware?.gpus ?? []) {
    const pct = gpu.vram_total_mb > 0 ? (gpu.vram_used_mb / gpu.vram_total_mb) * 100 : 0;
    if (pct >= VRAM_FULL_PCT && !occupied.has(gpu.index)) {
      items.push({ kind: "gpuVramFull", key: `vram:${gpu.index}`, gpu });
    }
  }
  return items;
}
