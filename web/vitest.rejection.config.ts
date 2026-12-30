import { configDefaults, defineConfig } from "vitest/config";
import base, { REJECTION_TEST } from "./vite.config.ts";

export default defineConfig({
  ...base,
  test: {
    ...base.test,
    include: [REJECTION_TEST],
    exclude: [...configDefaults.exclude],
    dangerouslyIgnoreUnhandledErrors: true,
  },
});
