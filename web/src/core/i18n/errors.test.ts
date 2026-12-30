import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import { translateErrorKey } from "./errors";

const t = ((key: string, opts?: { defaultValue?: string }) =>
  key === "errors.deployments.start_failed"
    ? "start failed"
    : key === "errors.unknown"
      ? "unknown"
      : (opts?.defaultValue ?? key)) as unknown as TFunction;

describe("translateErrorKey", () => {
  it("returns null for a null key so callers can render conditionally", () => {
    expect(translateErrorKey(t, null)).toBeNull();
  });

  it("builds the key with the errors. prefix and translates it", () => {
    expect(translateErrorKey(t, "deployments.start_failed")).toBe("start failed");
  });

  it("an unknown key falls back to the errors.unknown text", () => {
    expect(translateErrorKey(t, "nope.not_a_key")).toBe("unknown");
  });
});
