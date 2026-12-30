import { getJson } from "./http";

export interface GpuInfo {
  index: number;
  name: string;
  vram_total_mb: number;
  vram_used_mb: number;
  utilization_pct: number;
  temperature_c: number;
  uuid: string | null;
  power_w: number | null;
  power_limit_w: number | null;
}

export interface HardwareInfo {
  status: "ok" | "no_gpu";
  gpus: GpuInfo[];
  total_vram_gb: number;
  driver_version: string | null;
  error_key: string | null;
}

export const hardwareQueryKey = ["hardware"] as const;

export function fetchHardware(): Promise<HardwareInfo> {
  return getJson("/api/hardware");
}

export const shortGpuName = (name: string) => name.replace(/^NVIDIA\s+(GeForce\s+)?/, "");

export const hardwareStreamUrl = "/api/hardware/stream";
