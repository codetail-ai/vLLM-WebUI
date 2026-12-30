import { expect, test, type Page } from "@playwright/test";
import { STORAGE_STATE } from "../lib/auth";
import { listManagedContainers } from "../lib/docker";

test.describe.configure({ mode: "serial" });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ storageState: STORAGE_STATE });
});

test.afterAll(async () => {
  await page.close();
});

test("recipes: find Qwen3.5-4B and open deploy", async () => {
  await page.goto("/recipes");
  await page.getByPlaceholder("Search model, provider, or HF id…").fill("Qwen3.5-4B");

  const card = page.getByRole("article").filter({
    has: page.getByRole("heading", { name: "Qwen3.5-4B", exact: true }),
  });
  await card.getByRole("button", { name: "Details" }).click();
  await page.getByRole("dialog").getByRole("row", { name: /^default / }).getByRole("button", { name: "Deploy" }).click();

  await expect(page).toHaveURL(/\/deploy\?recipe=qwen%2Fqwen3\.5-4b&variant=default$/);
});

test("download: mock download completes", async () => {
  await page.getByRole("button", { name: "Start download" }).click();
  await expect(page.getByText("Model ready.")).toBeVisible({ timeout: 60_000 });
});

test("deploy: stub container becomes healthy", async () => {
  await page.getByRole("button", { name: "Start deployment" }).click();
  await expect(page.getByText(/is live on port \d+/)).toBeVisible({ timeout: 60_000 });
});

test("playground: streamed reply from stub", async () => {
  await page.getByRole("button", { name: "Try in Playground" }).click();
  await expect(page).toHaveURL(/\/playground\?deployment=/);

  const input = page.getByPlaceholder("Send a message… (Shift+Enter for newline)");
  await input.fill("hi");
  await input.press("Enter");
  await expect(page.getByText("Hello from the stub model.")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("switch", { name: "Stream output" }).click();
  await input.fill("again");
  await input.press("Enter");
  await expect(page.getByText("Hello from the stub model.")).toHaveCount(2, { timeout: 30_000 });
});

test("deployments: delete removes it", async () => {
  await page.goto("/deployments");
  const deleteButton = page.getByRole("button", { name: "Delete", exact: true });
  const card = page
    .locator("div")
    .filter({ has: page.getByText("Qwen3.5-4B", { exact: true }) })
    .filter({ has: deleteButton })
    .last();
  await card.locator(deleteButton).click();
  const dialog = page.getByRole("dialog", { name: "Delete Qwen3.5-4B?" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Deployment name" }).fill("Qwen3.5-4B");
  await dialog.getByRole("button", { name: "Delete deployment" }).click();
  await expect(page.getByText("No deployments yet")).toBeVisible({ timeout: 30_000 });
  await expect.poll(listManagedContainers, { timeout: 30_000 }).toEqual([]);
});
