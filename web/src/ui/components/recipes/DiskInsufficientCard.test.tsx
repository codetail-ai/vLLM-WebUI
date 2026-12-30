import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DiskInsufficientCard } from "./DiskInsufficientCard";

describe("DiskInsufficientCard", () => {
  it("shows the needed and free GB figures interpolated into the body copy", () => {
    render(<DiskInsufficientCard neededGb={28} freeGb={9} onChooseAnother={() => {}} />);
    expect(screen.getByText("DISK SPACE INSUFFICIENT")).toBeInTheDocument();
    expect(screen.getByText("Not enough disk space to download this model")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This model needs about 28 GB; only 9 GB is free on this host. Free up space or choose a smaller quantization.",
      ),
    ).toBeInTheDocument();
  });

  it("calls onChooseAnother when the action button is clicked", async () => {
    const onChooseAnother = vi.fn();
    render(<DiskInsufficientCard neededGb={28} freeGb={9} onChooseAnother={onChooseAnother} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose a different model" }));
    expect(onChooseAnother).toHaveBeenCalledOnce();
  });
});
