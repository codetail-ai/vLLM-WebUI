import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../../test/mockFetch";
import { renderWithProviders } from "../../../test/render";
import { LocalPathForm } from "./LocalPathForm";

describe("LocalPathForm", () => {
  it("submit button is disabled until a path is typed", () => {
    renderWithProviders(
      <LocalPathForm recipeId="qwen/qwen3.5-4b" variantName="default" onRegistered={() => {}} />,
    );
    expect(screen.getByRole("button", { name: "Validate & use" })).toBeDisabled();
  });

  it("registers the path and calls onRegistered on success", async () => {
    const download = {
      id: "dl1",
      recipe_id: "qwen/qwen3.5-4b",
      variant_name: "default",
      source: "local",
      repo_id: "/data/models/qwen3.5-4b",
      status: "completed",
      fail_reason: null,
      bytes_done: 0,
      bytes_total: 0,
    };
    mockFetch([{ method: "POST", path: "/api/models/local", status: 200, body: download }]);
    const onRegistered = vi.fn();
    renderWithProviders(
      <LocalPathForm recipeId="qwen/qwen3.5-4b" variantName="default" onRegistered={onRegistered} />,
    );
    await userEvent.type(screen.getByPlaceholderText(/data\/models/), "/data/models/qwen3.5-4b");
    await userEvent.click(screen.getByRole("button", { name: "Validate & use" }));
    expect(await screen.findByRole("button", { name: "Validate & use" })).toBeInTheDocument();
    expect(onRegistered).toHaveBeenCalledWith(download);
  });

  it("shows a translated error message when integrity check fails", async () => {
    mockFetch([
      { method: "POST", path: "/api/models/local", status: 400, body: { detail: "models.local.missing_files" } },
    ]);
    renderWithProviders(
      <LocalPathForm recipeId="qwen/qwen3.5-4b" variantName="default" onRegistered={() => {}} />,
    );
    await userEvent.type(screen.getByPlaceholderText(/data\/models/), "/data/models/empty");
    await userEvent.click(screen.getByRole("button", { name: "Validate & use" }));
    expect(
      await screen.findByText(
        "Required files were not found at this path (config.json and at least one weights file).",
      ),
    ).toBeInTheDocument();
  });

  it("labels the path input", () => {
    renderWithProviders(
      <LocalPathForm recipeId="qwen/qwen3.5-4b" variantName="default" onRegistered={() => {}} />,
    );
    expect(screen.getByRole("textbox", { name: "LOCAL MODEL PATH" })).toBeInTheDocument();
  });
});
