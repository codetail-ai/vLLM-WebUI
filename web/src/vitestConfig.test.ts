import { describe, expect, it, vi } from "vitest";
import base, { REJECTION_TEST } from "../vite.config.ts";
import rejection from "../vitest.rejection.config.ts";

vi.mock(import("node:fs"), async (importOriginal) => {
  const actual = await importOriginal();
  const readFileSync = ((path: unknown, ...rest: unknown[]) =>
    String(path).endsWith("package.json")
      ? JSON.stringify({ version: "0.0.0" })
      : Reflect.apply(actual.readFileSync, actual, [path, ...rest])) as typeof actual.readFileSync;
  return { ...actual, default: { ...actual, readFileSync }, readFileSync };
});

describe("vitest config", () => {
  it("the main run excludes REJECTION_TEST and does not enable dangerouslyIgnoreUnhandledErrors", () => {
    expect(base.test?.exclude).toContain(REJECTION_TEST);
    expect(base.test).not.toHaveProperty("dangerouslyIgnoreUnhandledErrors");
  });

  it("the rejection config includes only REJECTION_TEST, does not exclude it, and enables the flag", () => {
    expect(rejection.test?.include).toEqual([REJECTION_TEST]);
    expect(rejection.test?.exclude).not.toContain(REJECTION_TEST);
    expect(rejection.test?.dangerouslyIgnoreUnhandledErrors).toBe(true);
  });
});
