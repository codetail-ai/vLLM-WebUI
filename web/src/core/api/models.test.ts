import { describe, expect, it } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import {
  cancelDownload,
  findDownload,
  precheck,
  registerLocalPath,
  retryDownload,
  startDownload,
  submitToken,
} from "./models";

const DOWNLOAD_OUT = {
  id: "dl1",
  recipe_id: "qwen/qwen3.5-4b",
  variant_name: "default",
  source: "hf",
  repo_id: "Qwen/Qwen3.5-4B",
  status: "pending",
  fail_reason: null,
  bytes_done: 0,
  bytes_total: 0,
};

describe("models api client", () => {
  it("precheck posts recipe/variant/source and returns the result", async () => {
    const fetchMock = mockFetch([
      {
        method: "POST",
        path: "/api/models/precheck",
        status: 200,
        body: { repo_id: "Qwen/Qwen3.5-4B", total_bytes: 100, free_bytes: 1000, fits: true },
      },
    ]);
    const result = await precheck({
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "hf",
    });
    expect(result.fits).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/models/precheck",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("startDownload posts to /api/models/downloads", async () => {
    mockFetch([
      { method: "POST", path: "/api/models/downloads", status: 200, body: DOWNLOAD_OUT },
    ]);
    const result = await startDownload({
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "hf",
    });
    expect(result.id).toBe("dl1");
  });

  it("findDownload returns null when none exists", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/models/downloads?recipe_id=qwen%2Fqwen3.5-4b&variant_name=default",
        status: 200,
        body: null,
      },
    ]);
    const result = await findDownload("qwen/qwen3.5-4b", "default");
    expect(result).toBeNull();
  });

  it("cancelDownload, retryDownload, submitToken, registerLocalPath call the expected endpoints", async () => {
    mockFetch([
      { method: "POST", path: "/api/models/downloads/dl1/cancel", status: 200, body: { ...DOWNLOAD_OUT, status: "canceled" } },
      { method: "POST", path: "/api/models/downloads/dl1/retry", status: 200, body: { ...DOWNLOAD_OUT, status: "pending" } },
      { method: "PATCH", path: "/api/models/downloads/dl1/token", status: 200, body: { ...DOWNLOAD_OUT, status: "pending" } },
      { method: "POST", path: "/api/models/local", status: 200, body: { ...DOWNLOAD_OUT, source: "local", status: "completed" } },
    ]);
    expect((await cancelDownload("dl1")).status).toBe("canceled");
    expect((await retryDownload("dl1")).status).toBe("pending");
    expect((await submitToken("dl1", "hf_x")).status).toBe("pending");
    expect(
      (await registerLocalPath({ recipe_id: "qwen/qwen3.5-4b", variant_name: "default", path: "/x" })).source,
    ).toBe("local");
  });
});
