import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render";
import { colors } from "../../theme";
import { GatedTokenDialog } from "./GatedTokenDialog";

const BASE_PROPS = {
  modelId: "meta-llama/Llama-3.1-8B-Instruct",
  submitting: false,
  errorMessage: null,
  onClose: () => {},
  onSubmit: () => {},
};

describe("GatedTokenDialog", () => {
  it("renders nothing when closed", () => {
    renderWithProviders(<GatedTokenDialog open={false} {...BASE_PROPS} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows explanation copy, steps and a real link to the model page when open", () => {
    renderWithProviders(<GatedTokenDialog open {...BASE_PROPS} />);
    const dialog = screen.getByRole("dialog", { name: "HuggingFace access token" });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveStyle({ backgroundColor: colors.card });
    expect(screen.getByText("Gated model")).toBeInTheDocument();
    expect(
      screen.getByText(
        "meta-llama/Llama-3.1-8B-Instruct is a gated model. HuggingFace must grant your account access before it can be downloaded.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Request access on the model page")).toBeInTheDocument();
    expect(screen.getByText("Create a read token under Settings → Access Tokens")).toBeInTheDocument();
    expect(screen.getByText("Paste the token below")).toBeInTheDocument();
    expect(screen.getByText("Stored encrypted on this host and used only for downloads.")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Open model page/ });
    expect(link).toHaveAttribute("href", "https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("calls onClose when cancel is clicked, without calling onSubmit", async () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn();
    renderWithProviders(<GatedTokenDialog open {...BASE_PROPS} onClose={onClose} onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText("HF token"), "hf_dummy");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("calls onSubmit with the typed token when save is clicked", async () => {
    const onSubmit = vi.fn();
    renderWithProviders(<GatedTokenDialog open {...BASE_PROPS} onSubmit={onSubmit} />);
    await userEvent.type(screen.getByLabelText("HF token"), "hf_secret");
    await userEvent.click(screen.getByRole("button", { name: "Save token" }));
    expect(onSubmit).toHaveBeenCalledWith("hf_secret");
  });

  it("disables save while empty or submitting, and shows the error message", () => {
    const { rerender } = renderWithProviders(<GatedTokenDialog open {...BASE_PROPS} />);
    expect(screen.getByRole("button", { name: "Save token" })).toBeDisabled();

    rerender(<GatedTokenDialog open {...BASE_PROPS} submitting errorMessage="Invalid token." />);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    expect(screen.getByText("Invalid token.")).toBeInTheDocument();
  });

  it("calls onClose on Escape", async () => {
    const onClose = vi.fn();
    renderWithProviders(<GatedTokenDialog open {...BASE_PROPS} onClose={onClose} />);
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledOnce();
  });
});
