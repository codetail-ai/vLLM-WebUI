import { getJson, postJson, request, sendJson } from "./http";

export type DownloadSource = "hf" | "modelscope" | "local";
export type DownloadStatus =
  | "pending"
  | "downloading"
  | "awaiting_token"
  | "completed"
  | "failed"
  | "canceled";
export type DownloadFailReason =
  | "network_interrupted"
  | "disk_full"
  | "disk_unwritable"
  | "access_denied"
  | "stalled"
  | null;
export type DiskState = "ok" | "empty" | "incomplete";

export interface DownloadOut {
  id: string;
  recipe_id: string;
  variant_name: string;
  source: DownloadSource;
  repo_id: string;
  status: DownloadStatus;
  fail_reason: DownloadFailReason;
  fail_detail?: string | null;
  bytes_done: number;
  bytes_total: number;
  disk_state?: DiskState | null;
  queue_position?: number | null;
  revision?: string | null;
}

export interface FileProgress {
  name: string;
  size: number;
}

export interface DownloadRetrying {
  attempt: number;
  last_error: string;
}

export interface DownloadProgressEvent {
  status: DownloadStatus;
  bytes_done: number;
  bytes_total: number;
  fail_reason: DownloadFailReason;
  fail_detail?: string | null;
  retrying?: DownloadRetrying | null;
  current_file?: FileProgress | null;
  completed_files?: FileProgress[];
  pending_count?: number;
  queue_position?: number | null;
}

export interface PrecheckResult {
  repo_id: string;
  total_bytes: number;
  free_bytes: number;
  fits: boolean;
  access?: "accessible" | "denied" | "unknown";
}

export interface DownloadUser {
  id: string;
  served_model_name: string;
  status: string;
}

export function precheck(args: {
  recipe_id: string;
  variant_name: string;
  source: "hf" | "modelscope";
  hf_token?: string;
}): Promise<PrecheckResult> {
  return postJson("/api/models/precheck", args);
}

export function startDownload(args: {
  recipe_id: string;
  variant_name: string;
  source: "hf" | "modelscope";
  hf_token?: string;
}): Promise<DownloadOut> {
  return postJson("/api/models/downloads", args);
}

export function findDownload(
  recipeId: string,
  variantName: string,
): Promise<DownloadOut | null> {
  const params = new URLSearchParams({ recipe_id: recipeId, variant_name: variantName });
  return getJson(`/api/models/downloads?${params.toString()}`);
}

export function cancelDownload(id: string): Promise<DownloadOut> {
  return postJson(`/api/models/downloads/${id}/cancel`, {});
}

export async function deleteDownload(id: string): Promise<void> {
  await request(`/api/models/downloads/${id}`, { method: "DELETE" });
}

export function retryDownload(id: string): Promise<DownloadOut> {
  return postJson(`/api/models/downloads/${id}/retry`, {});
}

export function redownloadDownload(id: string): Promise<DownloadOut> {
  return postJson(`/api/models/downloads/${id}/redownload`, {});
}

export async function submitToken(id: string, hfToken: string): Promise<DownloadOut> {
  const res = await sendJson("PATCH", `/api/models/downloads/${id}/token`, {
    hf_token: hfToken,
  });
  return res.json();
}

export function registerLocalPath(args: {
  recipe_id: string;
  variant_name: string;
  path: string;
}): Promise<DownloadOut> {
  return postJson("/api/models/local", args);
}

export function downloadStreamUrl(id: string): string {
  return `/api/models/downloads/${id}/stream`;
}
