import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LogPanel } from "./LogPanel";

describe("LogPanel", () => {
  it("shows STREAMING badge while deploying and renders log lines", () => {
    render(
      <LogPanel
        status="checking_health"
        logs={[
          { ts: 1752300718, line: "Starting container vllm/vllm-openai:v0.26.0" },
          { ts: 1752300719, line: "INFO api_server.py:121 vLLM API server" },
        ]}
      />,
    );
    expect(screen.getByText("CONTAINER LOG")).toBeInTheDocument();
    expect(screen.getByText("Streaming")).toBeInTheDocument();
    expect(screen.getByText(/Starting container/)).toBeInTheDocument();
  });

  it("shows RUNNING badge when running and empty hint without logs", () => {
    render(<LogPanel status="running" logs={[]} />);
    expect(screen.getByText("Running")).toBeInTheDocument();
    expect(screen.getByText("Waiting for container output…")).toBeInTheDocument();
  });

  it("keeps the scrolling log region reachable by keyboard", () => {
    render(<LogPanel status="running" logs={[{ ts: 1752300718, line: "hello" }]} />);
    const region = screen.getByText("hello").closest("div[tabindex]");
    expect(region).not.toBeNull();
    expect(region).toHaveAttribute("tabindex", "0");
  });

  it("shows FAILED badge on failure", () => {
    render(<LogPanel status="failed" logs={[]} />);
    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("shows stopped badge for stopped status", () => {
    render(<LogPanel logs={[]} status="stopped" />);
    expect(screen.getByText("Stopped")).toBeInTheDocument();
  });

  it("copies the log lines and confirms on the button", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<LogPanel status="running" logs={[{ ts: 1752300718, line: "first" }, { ts: 1752300719, line: "second" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith("first\nsecond");
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();
  });

  it("downloads the buffered lines as a file", async () => {
    const createObjectURL = vi.fn().mockReturnValue("blob:x");
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    render(
      <LogPanel
        status="failed"
        downloadName="qwen.log"
        logs={[{ ts: 1, line: "first" }, { ts: 2, line: "second" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(await blob.text()).toBe("first\nsecond\n");
    const anchor = click.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(anchor.download).toBe("qwen.log");
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:x");
    click.mockRestore();
  });

  it("disables download without logs", () => {
    render(<LogPanel status="running" logs={[]} />);
    expect(screen.getByRole("button", { name: "Download" })).toBeDisabled();
  });

  it("pauses auto-scroll when the user scrolls up and resumes on demand", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const { rerender } = render(<LogPanel status="running" logs={[{ ts: 1, line: "a" }]} />);
    const region = screen.getByText("a").closest("div[tabindex]") as HTMLElement;
    Object.defineProperty(region, "scrollHeight", { value: 1000, configurable: true });
    Object.defineProperty(region, "clientHeight", { value: 200, configurable: true });
    region.scrollTop = 100;
    fireEvent.scroll(region);

    scrollIntoView.mockClear();
    rerender(<LogPanel status="running" logs={[{ ts: 1, line: "a" }, { ts: 2, line: "b" }]} />);
    expect(scrollIntoView).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Resume auto-scroll" }));
    expect(scrollIntoView).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Resume auto-scroll" })).toBeNull();
  });

  it("keeps following new lines once the log is full and its length stops changing", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const { rerender } = render(<LogPanel status="running" logs={[{ ts: 1, line: "a" }]} />);
    scrollIntoView.mockClear();
    rerender(<LogPanel status="running" logs={[{ ts: 2, line: "b" }]} />);
    expect(scrollIntoView).toHaveBeenCalled();
  });
});
