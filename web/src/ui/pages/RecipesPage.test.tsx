import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Route, Routes, useLocation } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { mockFetch } from "../../test/mockFetch";
import { makeHardware, makeRecipe } from "../../test/recipeFixtures";
import { renderWithProviders } from "../../test/render";
import RecipesPage from "./RecipesPage";

export function mockRecipesPage(recipes = [makeRecipe()], hardware = makeHardware()) {
  return mockFetch([
    {
      method: "GET",
      path: "/api/recipes",
      status: 200,
      body: {
        source: { repo: "vllm-project/recipes", commit: "abc", synced_at: "2026-07-12" },
        recipes,
      },
    },
    { method: "GET", path: "/api/hardware", status: 200, body: hardware },
  ]);
}

describe("RecipesPage shell", () => {
  it("renders the title and recipe count", async () => {
    mockRecipesPage([makeRecipe(), makeRecipe({ id: "openai/gpt-oss-20b", title: "GPT-OSS 20B" })]);
    renderWithProviders(<RecipesPage />);
    expect(await screen.findByRole("heading", { name: "Recipes" })).toBeInTheDocument();
    expect(await screen.findByText("Showing 1–2 of 2 recipes")).toBeInTheDocument();
  });

  it("shows an error state with a retry button that refetches", async () => {
    const fetchMock = mockFetch([
      { method: "GET", path: "/api/recipes", status: 500, body: { detail: "unknown" } },
      { method: "GET", path: "/api/hardware", status: 200, body: makeHardware() },
    ]);
    renderWithProviders(<RecipesPage />);
    expect(await screen.findByText("Couldn't load recipes.")).toBeInTheDocument();
    const callsBefore = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith("/api/recipes"),
    ).length;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Couldn't load recipes.")).toBeInTheDocument();
    const callsAfter = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith("/api/recipes"),
    ).length;
    expect(callsAfter).toBe(callsBefore + 1);
  });

  it("shows the no-gpu guide instead of the hardware bar when no gpu", async () => {
    mockRecipesPage(
      [makeRecipe()],
      makeHardware({
        status: "no_gpu",
        gpus: [],
        total_vram_gb: 0,
        driver_version: null,
        error_key: "hardware.no_gpu.driver_missing",
      }),
    );
    renderWithProviders(<RecipesPage />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByLabelText("host hardware")).not.toBeInTheDocument();
  });

  it("shows the gpu chip in the header when a gpu is detected", async () => {
    mockRecipesPage();
    renderWithProviders(<RecipesPage />);
    expect(await screen.findByText("1× RTX 4090 · 24 GB detected")).toBeInTheDocument();
  });

  it("filters cards by search text", async () => {
    mockRecipesPage([
      makeRecipe(),
      makeRecipe({ id: "openai/gpt-oss-20b", title: "GPT-OSS 20B", hf_id: "openai/gpt-oss-20b", provider: "OpenAI" }),
    ]);
    renderWithProviders(<RecipesPage />);
    expect(await screen.findByText("openai/gpt-oss-20b")).toBeInTheDocument();
    await userEvent.type(
      screen.getByPlaceholderText("Search model, provider, or HF id…"),
      "gpt-oss",
    );
    expect(screen.queryByText("Qwen/Qwen3.5-4B")).not.toBeInTheDocument();
    expect(screen.getByText("openai/gpt-oss-20b")).toBeInTheDocument();
  });

  it("shows how many recipes are shown out of the total", async () => {
    mockRecipesPage([
      makeRecipe(),
      makeRecipe({ id: "openai/gpt-oss-20b", title: "GPT-OSS 20B", hf_id: "openai/gpt-oss-20b", provider: "OpenAI" }),
    ]);
    renderWithProviders(<RecipesPage />);
    await screen.findByText("openai/gpt-oss-20b");
    expect(screen.getByText("Showing 1–2 of 2 recipes")).toBeInTheDocument();
    await userEvent.type(
      screen.getByPlaceholderText("Search model, provider, or HF id…"),
      "gpt-oss",
    );
    expect(screen.getByText("Showing 1–1 of 1 recipes")).toBeInTheDocument();
  });

  it("shows the empty message when filters match nothing", async () => {
    mockRecipesPage();
    renderWithProviders(<RecipesPage />);
    await screen.findByText("Qwen/Qwen3.5-4B");
    await userEvent.type(
      screen.getByPlaceholderText("Search model, provider, or HF id…"),
      "zzz-no-match",
    );
    expect(screen.getByText("No recipes match the current filters.")).toBeInTheDocument();
  });

  it("disables the only-compatible toggle when no gpu", async () => {
    mockRecipesPage(
      [makeRecipe()],
      makeHardware({ status: "no_gpu", gpus: [], total_vram_gb: 0, driver_version: null, error_key: "hardware.no_gpu.driver_missing" }),
    );
    renderWithProviders(<RecipesPage />);
    await screen.findByText("Qwen/Qwen3.5-4B");
    expect(screen.getByLabelText("Only compatible")).toBeDisabled();
  });

  it("opens the detail modal from a card and closes it", async () => {
    mockFetch([
      {
        method: "GET",
        path: "/api/recipes",
        status: 200,
        body: {
          source: { repo: "vllm-project/recipes", commit: "abc", synced_at: "2026-07-12" },
          recipes: [makeRecipe()],
        },
      },
      { method: "GET", path: "/api/hardware", status: 200, body: makeHardware() },
      { method: "GET", path: "/api/recipes/qwen/qwen3.5-4b", status: 500, body: { detail: "x" } },
    ]);
    renderWithProviders(<RecipesPage />);
    await screen.findByText("Qwen/Qwen3.5-4B");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Details" }));
    expect(screen.getByRole("dialog", { name: "Qwen3.5-4B" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("RecipesPage pagination", () => {
  const manyRecipes = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      makeRecipe({
        id: `acme/model-${i + 1}`,
        title: `Model ${i + 1}`,
        hf_id: `acme/model-${i + 1}`,
      }),
    );

  it("shows six cards per page and pages through the rest", async () => {
    mockRecipesPage(manyRecipes(8));
    renderWithProviders(<RecipesPage />);
    await screen.findByText("acme/model-1");
    expect(screen.getAllByTestId("recipe-card")).toHaveLength(6);
    expect(screen.getByText("Page 1 of 2 · 6 per page")).toBeInTheDocument();
    expect(screen.getByText("Showing 1–6 of 8 recipes")).toBeInTheDocument();
    expect(screen.getByLabelText("Previous page")).toBeDisabled();

    await userEvent.click(screen.getByLabelText("Next page"));
    expect(screen.getAllByTestId("recipe-card")).toHaveLength(2);
    expect(screen.getByText("acme/model-7")).toBeInTheDocument();
    expect(screen.queryByText("acme/model-1")).not.toBeInTheDocument();
    expect(screen.getByText("Showing 7–8 of 8 recipes")).toBeInTheDocument();
    expect(screen.getByLabelText("Next page")).toBeDisabled();
  });

  it("jumps to a page with the page number button and back with prev", async () => {
    mockRecipesPage(manyRecipes(8));
    renderWithProviders(<RecipesPage />);
    await screen.findByText("acme/model-1");
    await userEvent.click(screen.getByLabelText("Go to page 2"));
    expect(screen.getByText("Page 2 of 2 · 6 per page")).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Previous page"));
    expect(screen.getByText("Page 1 of 2 · 6 per page")).toBeInTheDocument();
    expect(screen.getAllByTestId("recipe-card")).toHaveLength(6);
  });

  it("resets to the first page when filters change", async () => {
    mockRecipesPage(manyRecipes(8));
    renderWithProviders(<RecipesPage />);
    await screen.findByText("acme/model-1");
    await userEvent.click(screen.getByLabelText("Go to page 2"));
    expect(screen.getByText("Page 2 of 2 · 6 per page")).toBeInTheDocument();
    await userEvent.type(
      screen.getByPlaceholderText("Search model, provider, or HF id…"),
      "model-1",
    );
    expect(screen.getByText("Showing 1–1 of 1 recipes")).toBeInTheDocument();
    expect(screen.getByText("acme/model-1")).toBeInTheDocument();
  });

  it("hides the pagination bar when everything fits on one page", async () => {
    mockRecipesPage(manyRecipes(6));
    renderWithProviders(<RecipesPage />);
    await screen.findByText("acme/model-1");
    expect(screen.getAllByTestId("recipe-card")).toHaveLength(6);
    expect(screen.queryByLabelText("Next page")).not.toBeInTheDocument();
  });
});

function LocationProbe() {
  return <span data-testid="location">{useLocation().search}</span>;
}

describe("RecipesPage catalog tabs and URL state", () => {
  const gpt = makeRecipe({
    id: "openai/gpt-oss-20b", title: "GPT-OSS 20B", hf_id: "openai/gpt-oss-20b", provider: "OpenAI",
    released_at: "2025-08-05",
  });
  const mine = makeRecipe({
    id: "custom/abc", title: "Tiny-1B", hf_id: "acme/Tiny-1B", provider: "acme", custom: true,
    tasks: [],
  });

  it("restores search and tab from the URL", async () => {
    mockRecipesPage([makeRecipe(), gpt, mine]);
    renderWithProviders(<RecipesPage />, { route: "/recipes?q=gpt" });
    expect(await screen.findByText("openai/gpt-oss-20b")).toBeInTheDocument();
    expect(screen.queryByText("Qwen/Qwen3.5-4B")).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search model, provider, or HF id…")).toHaveValue("gpt");
  });

  it("writes filters into the URL and clears them from the empty state", async () => {
    mockRecipesPage([makeRecipe(), gpt]);
    renderWithProviders(
      <>
        <RecipesPage />
        <LocationProbe />
      </>,
    );
    await screen.findByText("Qwen/Qwen3.5-4B");
    await userEvent.type(screen.getByPlaceholderText("Search model, provider, or HF id…"), "zzz");
    expect(screen.getByTestId("location")).toHaveTextContent("?q=zzz");
    await userEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(screen.getByTestId("location")).toHaveTextContent(/^$/);
    expect(screen.getAllByTestId("recipe-card")).toHaveLength(2);
  });

  it("lists newer releases first", async () => {
    mockRecipesPage([makeRecipe(), gpt]);
    renderWithProviders(<RecipesPage />);
    await screen.findByText("Qwen/Qwen3.5-4B");
    const titles = screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
    expect(titles).toEqual(["GPT-OSS 20B", "Qwen3.5-4B"]);
  });

  it("separates custom entries into their own tab", async () => {
    mockRecipesPage([makeRecipe(), mine]);
    renderWithProviders(<RecipesPage />);
    await screen.findByText("Qwen/Qwen3.5-4B");
    expect(screen.queryByText("acme/Tiny-1B")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Custom" }));
    expect(screen.getByText("acme/Tiny-1B")).toBeInTheDocument();
    expect(screen.queryByText("Qwen/Qwen3.5-4B")).not.toBeInTheDocument();
  });

  it("invites registering when the custom tab is empty", async () => {
    mockRecipesPage([makeRecipe()]);
    renderWithProviders(
      <Routes>
        <Route path="/recipes" element={<RecipesPage />} />
        <Route path="/recipes/register" element={<p>register page</p>} />
      </Routes>,
      { route: "/recipes?tab=custom" },
    );
    expect(await screen.findByText(/No custom models yet/)).toBeInTheDocument();
    const buttons = screen.getAllByRole("button", { name: "Register model" });
    await userEvent.click(buttons[buttons.length - 1]);
    expect(screen.getByText("register page")).toBeInTheDocument();
  });
});
