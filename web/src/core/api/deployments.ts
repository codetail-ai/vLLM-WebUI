import { getJson, postJson, request, sendJson } from "./http";

export type DeploymentStatus =
  | "pending"
  | "pulling_image"
  | "starting_container"
  | "checking_health"
  | "running"
  | "stopping"
  | "stopped"
  | "failed";

export type DeploymentEventStatus = DeploymentStatus | "deleted";

export const DEPLOYMENT_TRANSITIONAL_STATUSES: DeploymentStatus[] = [
  "pending",
  "pulling_image",
  "starting_container",
  "checking_health",
  "stopping",
];

export const DEPLOYMENT_CANCELLABLE_STATUSES: DeploymentStatus[] = [
  "pending",
  "pulling_image",
  "starting_container",
  "checking_health",
];

export const DEPLOYMENT_STREAM_TERMINAL_STATUSES: DeploymentEventStatus[] = [
  "failed",
  "stopped",
  "deleted",
];

export type ErrorParams = Record<string, number | string | boolean>;

export interface SmokeResult {
  ok: boolean;
  latency_ms: number;
  ran_at: number;
}

export interface DeploymentOut {
  id: string;
  recipe_id: string;
  variant_name: string;
  port: number;
  served_model_name: string;
  engine_overrides: {
    params: Record<string, number>;
    extra_args: string[];
    startup_timeout_minutes?: number;
    image_tag?: string;
    env?: Record<string, string>;
  } | null;
  gpu_indices: number[];
  image_tag: string;
  status: DeploymentStatus;
  error_key: string | null;
  error_params: ErrorParams | null;
  started_at: string | null;
  failure_log?: string | null;
  failed_at?: string | null;
  smoke_result?: SmokeResult | null;
  last_good_overrides?: Record<string, unknown> | null;
}

export interface DeploymentDetailOut extends DeploymentOut {
  api_key: string;
  command: string[];
  model_path: string;
}

export interface LogLine {
  ts: number;
  line: string;
}

export interface DeploymentEvent {
  status: DeploymentEventStatus;
  error_key: string | null;
  error_params: ErrorParams | null;
  log?: LogLine | null;
}

export interface DeploymentStreamEvent extends DeploymentEvent {
  deployment_id: string;
}

export interface PrecheckWarning {
  key: string;
  params: Record<string, number | string>;
}

export interface DeployPrecheckResult {
  ok: boolean;
  error_key: string | null;
  error_params: ErrorParams | null;
  model_ready: boolean;
  gpu_indices: number[];
  gpu_name: string | null;
  port: number | null;
  image_tag: string;
  vram_required_gb: number;
  vram_free_gb: number;
  warnings?: PrecheckWarning[];
}

export function precheckDeployment(args: {
  recipe_id: string;
  variant_name: string;
  port?: number;
  deployment_id?: string;
  params?: Record<string, number>;
  image_tag?: string;
}): Promise<DeployPrecheckResult> {
  return postJson("/api/deployments/precheck", args);
}

export interface EngineImage {
  tag: string;
  default: boolean;
  present: boolean;
}

export interface EngineImages {
  repo: string;
  default_tag: string;
  images: EngineImage[];
}

export function listEngineImages(minVersion: string | null): Promise<EngineImages> {
  const query = minVersion ? `?${new URLSearchParams({ min_version: minVersion }).toString()}` : "";
  return getJson(`/api/engine-images${query}`);
}

export function createDeployment(args: {
  recipe_id: string;
  variant_name: string;
  port?: number;
  served_model_name?: string;
  params?: Record<string, number>;
  extra_args?: string;
  startup_timeout_minutes?: number;
  image_tag?: string;
  env?: Record<string, string>;
}): Promise<DeploymentOut> {
  return postJson("/api/deployments", args);
}

export async function findDeployment(
  recipeId: string,
  variantName: string,
): Promise<DeploymentOut | null> {
  const params = new URLSearchParams({ recipe_id: recipeId, variant_name: variantName });
  const rows = await getJson<DeploymentOut[]>(`/api/deployments?${params.toString()}`);
  return rows[0] ?? null;
}

export function getDeployment(id: string): Promise<DeploymentDetailOut> {
  return getJson(`/api/deployments/${id}`);
}

export function cancelDeployment(id: string): Promise<DeploymentOut> {
  return postJson(`/api/deployments/${id}/cancel`, {});
}

export function retryDeployment(
  id: string,
  overrides: {
    port?: number;
    served_model_name?: string;
    params?: Record<string, number>;
    extra_args?: string;
    startup_timeout_minutes?: number;
    image_tag?: string;
    env?: Record<string, string>;
    restore_last_good?: boolean;
  },
): Promise<DeploymentOut> {
  return postJson(`/api/deployments/${id}/retry`, overrides);
}

export function updateDeploymentConfig(
  id: string,
  config: {
    port?: number;
    served_model_name?: string;
    params: Record<string, number>;
    extra_args: string;
    startup_timeout_minutes?: number;
    image_tag?: string;
    env?: Record<string, string>;
  },
): Promise<DeploymentOut> {
  return sendJson("PUT", `/api/deployments/${id}/config`, config).then(
    (resp) => resp.json() as Promise<DeploymentOut>,
  );
}

export function deploymentEventsUrl(): string {
  return "/api/deployments/events";
}

export function listDeployments(): Promise<DeploymentOut[]> {
  return getJson("/api/deployments");
}

export function stopDeployment(id: string): Promise<DeploymentOut> {
  return postJson(`/api/deployments/${id}/stop`, {});
}

export function startDeployment(id: string): Promise<DeploymentOut> {
  return postJson(`/api/deployments/${id}/start`, {});
}

export function regenerateApiKey(id: string): Promise<DeploymentDetailOut> {
  return postJson(`/api/deployments/${id}/regenerate-key`, {});
}

export async function deleteDeployment(id: string): Promise<void> {
  await request(`/api/deployments/${id}`, { method: "DELETE" });
}

export function containerLogStreamUrl(id: string): string {
  return `/api/deployments/${id}/container-logs`;
}
