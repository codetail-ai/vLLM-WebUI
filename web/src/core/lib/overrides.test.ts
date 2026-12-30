import { describe, expect, it } from "vitest";
import { flattenOverrides, overridesDiff } from "./overrides";

describe("flattenOverrides", () => {
  it("flattens nested objects into dotted keys and joins arrays", () => {
    expect(
      flattenOverrides({
        params: { max_model_len: 4096 },
        extra_args: ["--dtype", "half"],
        startup_timeout_minutes: 30,
      }),
    ).toEqual([
      ["params.max_model_len", "4096"],
      ["extra_args", "--dtype half"],
      ["startup_timeout_minutes", "30"],
    ]);
  });

  it("treats null and empty containers as no entries", () => {
    expect(flattenOverrides(null)).toEqual([]);
    expect(flattenOverrides({ params: {}, extra_args: [] })).toEqual([]);
  });

  it("handles fields it does not know about generically", () => {
    expect(flattenOverrides({ env: { FOO: "1" }, image_tag: "v0.11.0" })).toEqual([
      ["env.FOO", "1"],
      ["image_tag", "v0.11.0"],
    ]);
  });
});

describe("overridesDiff", () => {
  it("lists only keys whose values differ, with both sides", () => {
    expect(
      overridesDiff(
        { params: { max_model_len: 99999, gpu_memory_utilization: 0.9 }, extra_args: [] },
        { params: { gpu_memory_utilization: 0.9 }, extra_args: ["--dtype", "half"] },
      ),
    ).toEqual([
      { key: "params.max_model_len", current: "99999", lastGood: null },
      { key: "extra_args", current: null, lastGood: "--dtype half" },
    ]);
  });

  it("is empty when null overrides meet an empty last-good set", () => {
    expect(overridesDiff(null, { params: {}, extra_args: [] })).toEqual([]);
  });
});
