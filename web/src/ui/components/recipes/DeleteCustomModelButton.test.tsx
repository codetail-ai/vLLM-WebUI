import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { mockFetch } from "../../../test/mockFetch";
import { renderWithProviders } from "../../../test/render";
import { DeleteCustomModelButton } from "./DeleteCustomModelButton";

describe("DeleteCustomModelButton", () => {
  it("requires typing the name, then deletes", async () => {
    const onDeleted = vi.fn();
    mockFetch([{ method: "DELETE", path: "/api/recipes/custom/abc", status: 200, body: null }]);
    renderWithProviders(
      <DeleteCustomModelButton recipeId="custom/abc" name="Tiny-1B" onDeleted={onDeleted} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete custom model" }));
    const confirm = screen.getByRole("button", { name: "Delete" });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Type Tiny-1B to confirm"), "Tiny-1B");
    await userEvent.click(confirm);
    expect(onDeleted).toHaveBeenCalledOnce();
  });

  it("explains why deletion is refused while a deployment uses the model", async () => {
    mockFetch([
      { method: "DELETE", path: "/api/recipes/custom/abc", status: 409,
        body: { detail: "recipes.custom.in_use" } },
    ]);
    renderWithProviders(
      <DeleteCustomModelButton recipeId="custom/abc" name="Tiny-1B" onDeleted={vi.fn()} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Delete custom model" }));
    await userEvent.type(screen.getByLabelText("Type Tiny-1B to confirm"), "Tiny-1B");
    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This custom model is still used by a deployment. Delete the deployment first.",
    );
  });
});
