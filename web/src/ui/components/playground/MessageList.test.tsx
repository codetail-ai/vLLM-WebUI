import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Turn } from "../../../core/hooks/usePlaygroundSession";
import { MessageList } from "./MessageList";

const assistant = (over: Partial<Turn>): Turn => ({ role: "assistant", content: "", ...over });

describe("MessageList", () => {
  it("the reasoning title shows Thinking… while streaming and Thought for 1.2s once there is an answer", () => {
    const { rerender } = render(
      <MessageList turns={[assistant({ reasoning: "hmm", streaming: true })]} />,
    );
    expect(screen.getByText("Thinking…")).toBeInTheDocument();
    rerender(
      <MessageList
        turns={[assistant({ reasoning: "hmm", content: "hi", streaming: true, reasoningMs: 1200 })]}
      />,
    );
    expect(screen.getByText("Thought for 1.2s")).toBeInTheDocument();
  });

  it("shows Thinking for non-streaming reasoning without reasoningMs", () => {
    render(<MessageList turns={[assistant({ reasoning: "hmm", content: "hi" })]} />);
    expect(screen.getByText("Thinking")).toBeInTheDocument();
  });

  it("later updates do not override a manual collapse or expand", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<MessageList turns={[assistant({ reasoning: "hmm", streaming: true })]} />);
    const details = () => document.querySelector("details") as HTMLDetailsElement;
    expect(details().open).toBe(true);
    await user.click(screen.getByText("Thinking…"));
    expect(details().open).toBe(false);
    rerender(
      <MessageList turns={[assistant({ reasoning: "hmm", content: "hi", streaming: true, reasoningMs: 900 })]} />,
    );
    expect(details().open).toBe(false);

    const second = render(<MessageList turns={[assistant({ reasoning: "r", content: "a" })]} />);
    const d2 = second.container.querySelector("details") as HTMLDetailsElement;
    expect(d2.open).toBe(false);
    await user.click(second.getByText("Thinking"));
    expect(d2.open).toBe(true);
    second.rerender(<MessageList turns={[assistant({ reasoning: "r", content: "a more" })]} />);
    expect(second.container.querySelector("details")!.open).toBe(true);
  });

  it("the statistics row omits segments with missing values", () => {
    const { rerender } = render(
      <MessageList
        turns={[assistant({ content: "a", stats: { ttftMs: 312, tokens: 40, seconds: 2, speed: 20 } })]}
      />,
    );
    expect(screen.getByText("TTFT 312 ms · 20 token/s · 40 tokens")).toBeInTheDocument();
    rerender(
      <MessageList
        turns={[assistant({ content: "a", stats: { ttftMs: null, tokens: null, seconds: 2, speed: null } })]}
      />,
    );
    expect(screen.getByText("2.0s")).toBeInTheDocument();
  });

  it("a user turn shows image thumbnails", () => {
    render(
      <MessageList
        turns={[{ role: "user", content: "see", images: [{ name: "cat.png", dataUrl: "data:image/png;base64,AAAA" }] }]}
      />,
    );
    const img = screen.getByAltText("cat.png");
    expect(img).toHaveAttribute("width", "64");
    expect(img).toHaveAttribute("height", "64");
  });

  it("shows the rejection reason below the error text", () => {
    render(
      <MessageList
        turns={[assistant({ errorKey: "playground.upstream_rejected", errorDetail: "too many images" })]}
      />,
    );
    expect(screen.getByText("The model server rejected this request. Clear the conversation or remove images, then try again.")).toBeInTheDocument();
    expect(screen.getByText("too many images")).toBeInTheDocument();
  });

  it("the cutoff text depends on maxTokensCustom", () => {
    const { rerender } = render(
      <MessageList turns={[assistant({ reasoning: "r", finishReason: "length", maxTokensCustom: true })]} />,
    );
    expect(screen.getByText(/Raise Max tokens/)).toBeInTheDocument();
    rerender(<MessageList turns={[assistant({ reasoning: "r", finishReason: "length", maxTokensCustom: false })]} />);
    expect(screen.getByText(/ran out of context/)).toBeInTheDocument();
    rerender(<MessageList turns={[assistant({ reasoning: "r", finishReason: "length" })]} />);
    expect(screen.getByText(/ran out of context/)).toBeInTheDocument();
  });

  it("shows the truncation notice only when finish_reason is length", () => {
    const { rerender } = render(
      <MessageList turns={[assistant({ reasoning: "r", finishReason: "stop" })]} />,
    );
    expect(screen.queryByText(/ran out of context/)).not.toBeInTheDocument();
    rerender(
      <MessageList
        turns={[
          assistant({
            reasoning: "r",
            finishReason: "abort",
            interrupted: true,
            stats: { ttftMs: null, tokens: null, seconds: 1, speed: null },
          }),
        ]}
      />,
    );
    expect(screen.queryByText(/ran out of context/)).not.toBeInTheDocument();
    expect(screen.getByText("INTERRUPTED")).toBeInTheDocument();
  });

  it("a truncated answer is still shown, with the truncation notice", () => {
    render(<MessageList turns={[assistant({ content: "half an answ", finishReason: "length" })]} />);
    expect(screen.getByText("half an answ")).toBeInTheDocument();
    expect(screen.getByText(/The answer was cut off/)).toBeInTheDocument();
  });

  it("an interrupted turn shows the original upstream error below the interrupted marker", () => {
    render(
      <MessageList
        turns={[
          assistant({
            content: "partial",
            interrupted: true,
            errorDetail: "EngineCore died",
            stats: { ttftMs: null, tokens: null, seconds: 1, speed: null },
          }),
        ]}
      />,
    );
    expect(screen.getByText("INTERRUPTED")).toBeInTheDocument();
    expect(screen.getByText("EngineCore died")).toBeInTheDocument();
  });

  it("shows the retry button only on the last turn when onRetry is given", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const { rerender } = render(
      <MessageList
        turns={[
          { role: "user", content: "q" },
          assistant({ errorKey: "playground.upstream_unreachable" }),
        ]}
        onRetry={onRetry}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <MessageList
        turns={[
          { role: "user", content: "q" },
          assistant({ content: "partial", interrupted: true, stats: { ttftMs: null, tokens: null, seconds: 1, speed: null } }),
        ]}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();

    rerender(<MessageList turns={[assistant({ errorKey: "playground.upstream_unreachable" })]} />);
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
  });
});
