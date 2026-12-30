import { getJson, postJson, request } from "./http";

export type BenchmarkScenario = "chat" | "rag" | "longform";
export type BenchmarkStatus = "queued" | "running" | "completed" | "failed" | "canceled";
export type BenchmarkAbortReason =
  | "target_changed"
  | "load_generator_failed"
  | "user_aborted"
  | "interrupted";

export const BENCHMARK_SCENARIOS: Record<BenchmarkScenario, { prompt: number; output: number }> = {
  chat: { prompt: 512, output: 256 },
  rag: { prompt: 4096, output: 512 },
  longform: { prompt: 256, output: 1024 },
};
export const DEFAULT_BENCHMARK_SCENARIO: BenchmarkScenario = "chat";

export const BENCHMARK_ACTIVE_STATUSES: BenchmarkStatus[] = ["queued", "running"];

export interface BenchmarkCell {
  concurrency: number;
  prompt_tokens: number;
  output_tokens: number;
  completed: number;
  errored: number;
  error_rate: number;
  ttft_p50_ms: number | null;
  ttft_p95_ms: number | null;
  ttft_p99_ms: number | null;
  itl_p50_ms: number | null;
  itl_p95_ms: number | null;
  itl_p99_ms: number | null;
  latency_p50_ms: number | null;
  latency_p95_ms: number | null;
  latency_p99_ms: number | null;
  output_tps: number;
  rps: number;
}

export interface BenchmarkEnvironment {
  served_model_name?: string;
  image_tag?: string;
  gpus?: { index: number; name: string; vram_total_mb: number }[];
  command?: string[];
  max_model_len?: number | null;
  guidellm_version?: string;
}

export interface BenchmarkRun {
  id: string;
  deployment_id: string;
  served_model_name: string;
  scenario: BenchmarkScenario;
  prompt_tokens: number;
  output_tokens: number;
  concurrency_levels: number[];
  seconds_per_level: number;
  status: BenchmarkStatus;
  abort_reason: BenchmarkAbortReason | null;
  abort_detail: string | null;
  environment: BenchmarkEnvironment;
  created_at: string;
  finished_at: string | null;
}

export interface BenchmarkProgress {
  current_concurrency: number | null;
  level_started_at: string | null;
  done: BenchmarkCell[];
}

export interface BenchmarkRunDetail extends BenchmarkRun {
  cells: BenchmarkCell[];
  progress: BenchmarkProgress | null;
}

export function listBenchmarks(): Promise<BenchmarkRun[]> {
  return getJson("/api/benchmarks");
}

export function getBenchmark(id: string): Promise<BenchmarkRunDetail> {
  return getJson(`/api/benchmarks/${id}`);
}

export function startBenchmark(args: {
  deployment_id: string;
  scenario: BenchmarkScenario;
}): Promise<BenchmarkRunDetail> {
  return postJson("/api/benchmarks", args);
}

export function cancelBenchmark(id: string): Promise<BenchmarkRunDetail> {
  return postJson(`/api/benchmarks/${id}/cancel`, {});
}

export async function deleteBenchmark(id: string): Promise<void> {
  await request(`/api/benchmarks/${id}`, { method: "DELETE" });
}

export function benchmarkStreamUrl(id: string): string {
  return `/api/benchmarks/${id}/stream`;
}
