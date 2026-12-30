import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/render";
import { Modal } from "./Modal";

describe("Modal", () => {
  it("renders nothing when closed", () => {
    renderWithProviders(
      <Modal open={false} onClose={() => {}} title="X">
        <p>body</p>
      </Modal>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("exposes the title as the dialog's accessible name and renders children", () => {
    renderWithProviders(
      <Modal open onClose={() => {}} title="Recipe details">
        <p>hello</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog", { name: "Recipe details" })).toBeInTheDocument();
    expect(screen.getByText("hello")).toBeInTheDocument();
  });

  it("calls onClose on Escape", async () => {
    const onClose = vi.fn();
    renderWithProviders(
      <Modal open onClose={onClose} title="X">
        <p>body</p>
      </Modal>,
    );
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("scrolls its content instead of pushing it past the viewport", () => {
    renderWithProviders(
      <Modal open onClose={() => {}} title="X">
        <p>body</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog")).toHaveStyle({ maxHeight: "80vh", overflowY: "auto" });
  });
});
