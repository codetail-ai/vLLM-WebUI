import type { FormEvent } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { deferred } from "../../test/deferred";
import { Button } from "./Button";

describe("Button", () => {
  it("is disabled while an async onClick runs and recovers when it finishes", async () => {
    const user = userEvent.setup();
    const d = deferred();
    render(
      <Button variant="primary" onClick={() => d.promise}>
        Deploy
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Deploy" });
    expect(button).not.toHaveAttribute("aria-disabled");

    await user.click(button);
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAttribute("aria-busy", "true");

    d.resolve();
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
    expect(button).not.toHaveAttribute("aria-busy", "true");
  });

  it("keeps focus and stays focusable while pending (aria-disabled instead of native disabled)", async () => {
    const user = userEvent.setup();
    const d = deferred();
    render(
      <Button variant="primary" onClick={() => d.promise}>
        Deploy
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Deploy" });

    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");

    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toBeDisabled();
    expect(button).toHaveFocus();

    d.resolve();
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
  });

  it("type=submit does not submit the form while busy", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" variant="primary" loading loadingText="Signing in…">
          Sign in
        </Button>
      </form>,
    );
    const button = screen.getByRole("button");

    await user.click(button);
    button.focus();
    await user.keyboard("{Enter}");

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("repeated clicks trigger the handler only once", async () => {
    const user = userEvent.setup();
    const d = deferred();
    const onClick = vi.fn(() => d.promise);
    render(
      <Button variant="primary" onClick={onClick}>
        Deploy
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Deploy" });

    await user.click(button);
    await user.click(button);
    await user.click(button);

    expect(onClick).toHaveBeenCalledTimes(1);
    d.resolve();
  });

  it("is clickable again after the handler rejects, and the error is not swallowed", async () => {
    const user = userEvent.setup();
    const rejections: unknown[] = [];
    const capture = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", capture);
    try {
      const onClick = vi.fn(() => Promise.reject(new Error("boom")));
      render(
        <Button variant="primary" onClick={onClick}>
          Deploy
        </Button>,
      );
      const button = screen.getByRole("button", { name: "Deploy" });

      await user.click(button);
      await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
      expect(onClick).toHaveBeenCalledOnce();
      await waitFor(() =>
        expect(rejections).toEqual([expect.objectContaining({ message: "boom" })]),
      );
    } finally {
      process.off("unhandledRejection", capture);
    }
  });

  it("is disabled and shows loadingText when the loading prop is true", () => {
    render(
      <Button variant="ghost" loading loadingText="Stopping…">
        Stop
      </Button>,
    );
    const button = screen.getByRole("button");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveTextContent("Stopping…");
  });

  it("a synchronous onClick does not enter the pending state", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button variant="ghost" onClick={onClick}>
        Toggle
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Toggle" });

    await user.click(button);
    await user.click(button);

    expect(onClick).toHaveBeenCalledTimes(2);
    expect(button).toBeEnabled();
  });

  it("the disabled prop takes priority over everything", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <Button variant="primary" disabled onClick={onClick}>
        Deploy
      </Button>,
    );
    await user.click(screen.getByRole("button", { name: "Deploy" }));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("type defaults to button, so clicking inside a form does not submit it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e: FormEvent) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button variant="primary">Go</Button>
      </form>,
    );
    const button = screen.getByRole("button", { name: "Go" });
    expect(button).toHaveAttribute("type", "button");

    await user.click(button);

    expect(onSubmit).not.toHaveBeenCalled();
  });
});
