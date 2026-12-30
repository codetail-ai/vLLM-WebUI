import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { colors } from "../theme";
import { ErrorAlert } from "./ErrorAlert";

describe("ErrorAlert", () => {
  it("translates a bare error key", () => {
    render(<ErrorAlert errorKey="auth.invalid_password" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Incorrect password.");
    expect(screen.getByRole("alert")).toHaveStyle({ color: colors.danger });
  });

  it("falls back to the generic error for a key without text", () => {
    render(<ErrorAlert errorKey="nope.not_a_key" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong. Please try again.");
  });

  it("uses message for a page load failure and offers a retry", async () => {
    const onRetry = vi.fn();
    render(<ErrorAlert message="Couldn't load recipes." onRetry={onRetry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load recipes.");
    await userEvent.setup().click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("has no retry button without onRetry and renders nothing without an error", () => {
    const { container, rerender } = render(<ErrorAlert message="x" />);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    rerender(<ErrorAlert errorKey={null} />);
    expect(container).toBeEmptyDOMElement();
  });
});
