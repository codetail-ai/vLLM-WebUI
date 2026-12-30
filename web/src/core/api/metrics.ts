import { getJson } from "./http";

export interface ServiceMetrics {
  deployment_id: string;
  output_tps: number | null;
  input_tps: number | null;
  rps: number | null;
  ttft_p95_ms: number | null;
  waiting: number | null;
  running: number | null;
  kv_cache_pct: number | null;
  sampled_at: number | null;
  vram_used_gb: number | null;
  vram_allocated_gb: number | null;
}

export interface ServicesMetrics {
  services: ServiceMetrics[];
  summary: { output_tps: number | null; ttft_avg_ms: number | null };
}

export type MetricsRange = "15m" | "1h";
export const METRICS_RANGES: MetricsRange[] = ["15m", "1h"];

export interface MetricSeries<K extends string> {
  timestamps: number[];
  series: Record<K, (number | null)[]>;
}

export type DeploymentSeriesKey =
  | "input_tps"
  | "output_tps"
  | "ttft_p50_ms"
  | "ttft_p95_ms"
  | "e2e_p50_ms"
  | "e2e_p95_ms"
  | "waiting"
  | "running"
  | "kv_cache_pct";

export type GpuSeriesKey =
  | "utilization_pct"
  | "vram_used_mb"
  | "vram_total_mb"
  | "temperature_c"
  | "power_w";

export function fetchServicesMetrics(): Promise<ServicesMetrics> {
  return getJson("/api/metrics/services");
}

export function fetchDeploymentMetrics(
  id: string,
  range: MetricsRange,
): Promise<MetricSeries<DeploymentSeriesKey>> {
  return getJson(`/api/deployments/${id}/metrics?range=${range}`);
}

export function fetchGpuHistory(
  index: number,
  range: MetricsRange,
): Promise<MetricSeries<GpuSeriesKey>> {
  return getJson(`/api/hardware/gpus/${index}/history?range=${range}`);
}
