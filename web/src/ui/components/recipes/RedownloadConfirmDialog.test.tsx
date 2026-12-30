import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render";
import { RedownloadConfirmDialog } from "./RedownloadConfirmDialog";

describe("RedownloadConfirmDialog", () => {
  it("renders the model name and fires onConfirm", async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    renderWithProviders(
      <RedownloadConfirmDialog
        open
        modelId="Qwen/Qwen3.5-4B"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    expect(await screen.findByText("Re-download Qwen/Qwen3.5-4B?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Delete & re-download" }));
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("fires onCancel from the cancel button", async () => {
    const onCancel = vi.fn();
    renderWithProviders(
      <RedownloadConfirmDialog open modelId="x" onConfirm={vi.fn()} onCancel={onCancel} />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
