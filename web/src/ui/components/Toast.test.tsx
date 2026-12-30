import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Toast } from "./Toast";

describe("Toast", () => {
  afterEach(() => vi.useRealTimers());

  it("renders under body with role=status (portal) and closes automatically when time is up", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const { container } = render(<Toast message="Saved" onDismiss={onDismiss} />);
    const toast = screen.getByRole("status");
    expect(toast).toHaveTextContent("Saved");
    expect(container).not.toContainElement(toast);
    act(() => vi.advanceTimersByTime(3999));
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("renders nothing when message is null", () => {
    render(<Toast message={null} onDismiss={() => {}} />);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
