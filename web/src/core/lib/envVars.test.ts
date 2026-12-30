import { describe, expect, it } from "vitest";
import { ENV_KEY_PATTERN, envToRecord, parseEnv, recordToEnv, serializeEnv } from "./envVars";

describe("envVars", () => {
  it("a value may contain equal signs and only the first one splits", () => {
    expect(parseEnv("A=1\nB=x=y")).toEqual([
      { key: "A", value: "1" },
      { key: "B", value: "x=y" },
    ]);
  });

  it("serialization skips rows with a blank name", () => {
    expect(serializeEnv([{ key: "A", value: "1" }, { key: "", value: "x" }])).toBe("A=1");
  });

  it("converts between string and object", () => {
    expect(envToRecord("A=1\nB=")).toEqual({ A: "1", B: "" });
    expect(recordToEnv({ A: "1", B: "2" })).toBe("A=1\nB=2");
    expect(recordToEnv(undefined)).toBe("");
  });

  it("key name rules match the backend", () => {
    expect(ENV_KEY_PATTERN.test("VLLM_LOGGING_LEVEL")).toBe(true);
    expect(ENV_KEY_PATTERN.test("lower")).toBe(false);
    expect(ENV_KEY_PATTERN.test("1A")).toBe(false);
  });
});
