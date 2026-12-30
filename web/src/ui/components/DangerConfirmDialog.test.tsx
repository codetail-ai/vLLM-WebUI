import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/render";
import { DangerConfirmDialog } from "./DangerConfirmDialog";

function setup(props: Partial<Parameters<typeof DangerConfirmDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  renderWithProviders(
    <DangerConfirmDialog
      open
      eyebrow="DELETE"
      title="Delete qwen?"
      resourceName="qwen"
      nameLabel="Type qwen to confirm."
      nameAriaLabel="Deployment name"
      confirmLabel="Delete deployment"
      cancelLabel="Cancel"
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onConfirm, onCancel };
}

const confirmButton = () => screen.getByRole("button", { name: "Delete deployment" });
const nameInput = () => screen.getByLabelText("Deployment name");

describe("DangerConfirmDialog", () => {
  it("keeps the danger button disabled until the typed name matches", () => {
    const { onConfirm } = setup();
    expect(confirmButton()).toBeDisabled();
    fireEvent.change(nameInput(), { target: { value: "qwe" } });
    expect(confirmButton()).toBeDisabled();
    fireEvent.click(confirmButton());
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("accepts the name with surrounding whitespace", () => {
    const { onConfirm } = setup();
    fireEvent.change(nameInput(), { target: { value: "  qwen " } });
    expect(confirmButton()).toBeEnabled();
    fireEvent.click(confirmButton());
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("is case-sensitive", () => {
    setup();
    fireEvent.change(nameInput(), { target: { value: "QWEN" } });
    expect(confirmButton()).toBeDisabled();
  });

  it("shows busy state and the inline error", () => {
    setup({ busy: true, error: "Couldn't remove the container." });
    expect(confirmButton()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't remove the container.");
  });

  it("cancel calls onCancel", () => {
    const { onCancel } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("asks for the name again when it reopens after a successful confirm", () => {
    const props = {
      eyebrow: "DELETE", title: "Delete qwen?", resourceName: "qwen", nameLabel: "Type qwen",
      nameAriaLabel: "Deployment name", confirmLabel: "Delete deployment", cancelLabel: "Cancel",
      onConfirm: vi.fn(), onCancel: vi.fn(),
    };
    const { rerender } = render(<DangerConfirmDialog open {...props} />);
    fireEvent.change(nameInput(), { target: { value: "qwen" } });
    expect(confirmButton()).toBeEnabled();
    rerender(<DangerConfirmDialog open={false} {...props} />);
    rerender(<DangerConfirmDialog open {...props} />);
    expect(nameInput()).toHaveValue("");
    expect(confirmButton()).toBeDisabled();
  });
});
