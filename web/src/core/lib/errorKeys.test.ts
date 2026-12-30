import { describe, expect, it } from "vitest";
import { resolveErrorMessageKeys } from "./errorKeys";

describe("resolveErrorMessageKeys", () => {
  it("pre-flight VRAM (with required_gb) uses the body interpolation variant", () => {
    expect(
      resolveErrorMessageKeys("deployments.error.vram_insufficient", { required_gb: 17, free_gb: 8 }),
    ).toEqual({
      headlineKey: "deploy.errors.vram_insufficient.headline",
      bodyKey: "deploy.errors.vram_insufficient.body",
    });
  });

  it("runtime VRAM (without required_gb) uses body_runtime", () => {
    expect(resolveErrorMessageKeys("deployments.error.vram_insufficient", {})).toEqual({
      headlineKey: "deploy.errors.vram_insufficient.headline",
      bodyKey: "deploy.errors.vram_insufficient.body_runtime",
    });
  });

  it("a single port conflict uses body, and an exhausted port range uses headline_range/body_range", () => {
    expect(resolveErrorMessageKeys("deployments.error.port_conflict", { port: 8100 })).toEqual({
      headlineKey: "deploy.errors.port_conflict.headline",
      bodyKey: "deploy.errors.port_conflict.body",
    });
    expect(
      resolveErrorMessageKeys("deployments.error.port_conflict", { range_min: 8100, range_max: 8199 }),
    ).toEqual({
      headlineKey: "deploy.errors.port_conflict.headline_range",
      bodyKey: "deploy.errors.port_conflict.body_range",
    });
  });

  it("runtime_exit with missing uses body_missing", () => {
    expect(resolveErrorMessageKeys("deployments.error.runtime_exit", { missing: true })).toEqual({
      headlineKey: "deploy.errors.runtime_exit.headline",
      bodyKey: "deploy.errors.runtime_exit.body_missing",
    });
  });

  it("runtime_exit with unresponsive uses body_unresponsive", () => {
    expect(
      resolveErrorMessageKeys("deployments.error.runtime_exit", { unresponsive: true }),
    ).toEqual({
      headlineKey: "deploy.errors.runtime_exit.headline",
      bodyKey: "deploy.errors.runtime_exit.body_unresponsive",
    });
  });

  it("health_timeout uses the generic headline/body (no special case in errorKeys.ts)", () => {
    expect(
      resolveErrorMessageKeys("deployments.error.health_timeout", { timeout_seconds: 1800 }),
    ).toEqual({
      headlineKey: "deploy.errors.health_timeout.headline",
      bodyKey: "deploy.errors.health_timeout.body",
    });
  });

  it("a null errorKey falls back to container_exited", () => {
    expect(resolveErrorMessageKeys(null, null)).toEqual({
      headlineKey: "deploy.errors.container_exited.headline",
      bodyKey: "deploy.errors.container_exited.body",
    });
  });

  it("a conflict with a known owner uses body_owned to name it", () => {
    expect(
      resolveErrorMessageKeys("deployments.error.port_conflict", {
        port: 8100,
        occupied_by: "other-model",
      }),
    ).toEqual({
      headlineKey: "deploy.errors.port_conflict.headline",
      bodyKey: "deploy.errors.port_conflict.body_owned",
    });
    expect(
      resolveErrorMessageKeys("deployments.error.container_name_conflict", {
        name: "vllm-x",
        occupied_by: "other-model",
      }),
    ).toEqual({
      headlineKey: "deploy.errors.container_name_conflict.headline",
      bodyKey: "deploy.errors.container_name_conflict.body_owned",
    });
  });

  it("an external owner (no matching deployment) keeps the original body", () => {
    expect(resolveErrorMessageKeys("deployments.error.port_conflict", { port: 8100 })).toEqual({
      headlineKey: "deploy.errors.port_conflict.headline",
      bodyKey: "deploy.errors.port_conflict.body",
    });
  });

  it("a health check timeout splits into still loading or stalled by the stalled flag, and old data without it keeps body", () => {
    const body = (params: Record<string, boolean | number>) =>
      resolveErrorMessageKeys("deployments.error.health_timeout", params).bodyKey;
    expect(body({ timeout_minutes: 30, stalled: false })).toBe(
      "deploy.errors.health_timeout.body_loading",
    );
    expect(body({ timeout_minutes: 30, stalled: true })).toBe(
      "deploy.errors.health_timeout.body_stalled",
    );
    expect(body({ timeout_seconds: 1800 })).toBe("deploy.errors.health_timeout.body");
  });

  it("KV cache uses body_suggested only when there is a suggested value", () => {
    const body = (params: Record<string, number>) =>
      resolveErrorMessageKeys("deployments.error.kv_cache_insufficient", params).bodyKey;
    expect(body({ max_model_len: 131072, suggested_max_model_len: 69632 })).toBe(
      "deploy.errors.kv_cache_insufficient.body_suggested",
    );
    expect(body({})).toBe("deploy.errors.kv_cache_insufficient.body");
  });

  it("uses body_no_response when the smoke test gets no HTTP response", () => {
    const body = (params: Record<string, number | string>) =>
      resolveErrorMessageKeys("deployments.error.smoke_failed", params).bodyKey;
    expect(body({ status_code: 500, body: "x" })).toBe("deploy.errors.smoke_failed.body");
    expect(body({ body: "refused" })).toBe("deploy.errors.smoke_failed.body_no_response");
  });
});
