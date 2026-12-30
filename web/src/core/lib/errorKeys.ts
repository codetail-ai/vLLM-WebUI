import type { ErrorParams } from "../api/deployments";

export function resolveErrorMessageKeys(
  errorKey: string | null | undefined,
  params: ErrorParams | null | undefined,
): { headlineKey: string; bodyKey: string } {
  const short = errorKey?.split(".").pop() ?? "container_exited";
  const p = params ?? {};
  const base = `deploy.errors.${short}`;
  const rangeExhausted = short === "port_conflict" && p.range_min !== undefined;
  const owned =
    (short === "port_conflict" || short === "container_name_conflict") &&
    p.occupied_by !== undefined;

  const bodyKey = owned
    ? `${base}.body_owned`
    : rangeExhausted
    ? `${base}.body_range`
    : short === "vram_insufficient" && p.required_gb === undefined
      ? `${base}.body_runtime`
      : short === "runtime_exit" && p.missing
        ? `${base}.body_missing`
        : short === "runtime_exit" && p.unresponsive
          ? `${base}.body_unresponsive`
          : short === "health_timeout" && p.stalled !== undefined
            ? `${base}.${p.stalled ? "body_stalled" : "body_loading"}`
            : short === "kv_cache_insufficient" && p.suggested_max_model_len !== undefined
              ? `${base}.body_suggested`
              : short === "smoke_failed" && p.status_code === undefined
                ? `${base}.body_no_response`
                : `${base}.body`;

  return {
    headlineKey: rangeExhausted ? `${base}.headline_range` : `${base}.headline`,
    bodyKey,
  };
}
