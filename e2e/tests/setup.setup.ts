import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test as setup } from "@playwright/test";
import { ADMIN, STORAGE_STATE } from "../lib/auth";
import { MANAGED_LABEL } from "../lib/docker";

const START_BACKEND_SCRIPT = fileURLToPath(new URL("../scripts/start-backend.sh", import.meta.url));

setup("first-run setup creates admin and signs in", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/setup$/);

  await expect(page.getByText("Welcome to vLLM WebUI")).toBeVisible();
  await page.getByRole("button", { name: "Create admin account" }).click();

  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password", { exact: true }).fill(ADMIN.password);
  await page.getByLabel("Confirm password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/$/);
  await page.context().storageState({ path: STORAGE_STATE });
});

setup("e2e MANAGED_LABEL matches DOCKER_MANAGED_LABEL in start-backend.sh", () => {
  expect(readFileSync(START_BACKEND_SCRIPT, "utf8")).toContain(
    `DOCKER_MANAGED_LABEL=${MANAGED_LABEL}\n`,
  );
});
