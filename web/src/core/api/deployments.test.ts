import { afterEach, describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import type { DeploymentOut } from "./deployments";
import {
  createDeployment,
  deleteDeployment,
  findDeployment,
  listDeployments,
  precheckDeployment,
  regenerateApiKey,
  retryDeployment,
  startDeployment,
  stopDeployment,
  updateDeploymentConfig,
} from "./deployments";

function stubFetch(response: unknown, ok = true, status = 200) {
  const fn = vi.fn().mockResolvedValue({
    ok,
    status,
    json: () => Promise.resolve(response),
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const base: DeploymentOut = {
  id: "d1",
  recipe_id: "r",
  variant_name: "v",
  port: 8100,
  served_model_name: "m",
  engine_overrides: null,
  gpu_indices: [0],
  image_tag: "stub:test",
  status: "running",
  error_key: null,
  error_params: null,
  started_at: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("deployments api", () => {
  it("precheckDeployment posts recipe/variant/port", async () => {
    const fn = stubFetch({ ok: true });
    await precheckDeployment({ recipe_id: "r", variant_name: "v", port: 8101 });
    expect(fn).toHaveBeenCalledWith("/api/deployments/precheck", expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ recipe_id: "r", variant_name: "v", port: 8101 }),
    }));
  });

  it("createDeployment posts overrides", async () => {
    const fn = stubFetch({ id: "d1", status: "pending" });
    await createDeployment({ recipe_id: "r", variant_name: "v", params: { max_model_len: 8192 } });
    expect(fn).toHaveBeenCalledWith("/api/deployments", expect.objectContaining({ method: "POST" }));
  });

  it("findDeployment returns latest or null", async () => {
    stubFetch([{ id: "d2" }, { id: "d1" }]);
    expect((await findDeployment("r", "v"))?.id).toBe("d2");
    stubFetch([]);
    expect(await findDeployment("r", "v")).toBeNull();
  });

  it("retryDeployment posts port override", async () => {
    const fn = stubFetch({ id: "d1", status: "pending" });
    await retryDeployment("d1", { port: 8102 });
    expect(fn).toHaveBeenCalledWith("/api/deployments/d1/retry", expect.objectContaining({
      body: JSON.stringify({ port: 8102 }),
    }));
  });

  it("updateDeploymentConfig PUTs the full config", async () => {
    const fn = stubFetch({ id: "d1", status: "pending" });
    await updateDeploymentConfig("d1", {
      params: { max_model_len: 4096 }, extra_args: "", startup_timeout_minutes: 60,
    });
    expect(fn).toHaveBeenCalledWith("/api/deployments/d1/config", expect.objectContaining({
      method: "PUT",
      body: JSON.stringify({
        params: { max_model_len: 4096 }, extra_args: "", startup_timeout_minutes: 60,
      }),
    }));
  });

  it("listDeployments GETs the collection", async () => {
    mockFetch([{ method: "GET", path: "/api/deployments", status: 200, body: [] }]);
    expect(await listDeployments()).toEqual([]);
  });

  it("stopDeployment POSTs to /stop", async () => {
    mockFetch([
      { method: "POST", path: "/api/deployments/d1/stop", status: 200,
        body: { ...base, status: "stopped" } },
    ]);
    expect((await stopDeployment("d1")).status).toBe("stopped");
  });

  it("startDeployment POSTs to /start", async () => {
    mockFetch([
      { method: "POST", path: "/api/deployments/d1/start", status: 200,
        body: { ...base, status: "checking_health" } },
    ]);
    expect((await startDeployment("d1")).status).toBe("checking_health");
  });

  it("regenerateApiKey POSTs and returns api_key", async () => {
    mockFetch([
      { method: "POST", path: "/api/deployments/d1/regenerate-key", status: 200,
        body: { ...base, status: "pending", api_key: "sk-new" } },
    ]);
    expect((await regenerateApiKey("d1")).api_key).toBe("sk-new");
  });

  it("deleteDeployment sends DELETE and throws ApiError on failure", async () => {
    mockFetch([
      { method: "DELETE", path: "/api/deployments/d1", status: 502,
        body: { detail: "deployments.delete_failed" } },
    ]);
    await expect(deleteDeployment("d1")).rejects.toMatchObject({
      key: "deployments.delete_failed",
    });
  });
});
