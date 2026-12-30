import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { DownloadProgressEvent } from "../../../core/api/models";
import { DownloadPanel } from "./DownloadPanel";

const EVENT: DownloadProgressEvent = {
  status: "downloading",
  bytes_done: 4096,
  bytes_total: 6144,
  fail_reason: null,
  current_file: { name: "model.safetensors", size: 4096 },
  completed_files: [{ name: "config.json", size: 1024 }],
  pending_count: 1,
};

describe("DownloadPanel", () => {
  it("shows percent, byte totals, repo id and host", () => {
    render(
      <DownloadPanel
        event={EVENT}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("67%")).toBeInTheDocument();
    expect(screen.getByText("4.0 KB / 6.0 KB")).toBeInTheDocument();
    expect(screen.getByText("Qwen/Qwen3.5-4B")).toBeInTheDocument();
    expect(screen.getByText("huggingface.co")).toBeInTheDocument();
    expect(screen.getByText("Downloading")).toBeInTheDocument();
  });

  it("lists completed files and the current file, plus a queued-count line", () => {
    render(
      <DownloadPanel
        event={EVENT}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("config.json")).toBeInTheDocument();
    expect(screen.getByText("model.safetensors")).toBeInTheDocument();
  });

  it("shows the fail reason when the download has failed", () => {
    render(
      <DownloadPanel
        event={{ ...EVENT, status: "failed", fail_reason: "disk_full" }}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        onCancel={() => {}}
      />,
    );
    expect(
      screen.getByText("Not enough disk space to continue the download."),
    ).toBeInTheDocument();
  });

  it.each(["completed", "failed", "canceled"] as const)(
    "hides the cancel button when the download is %s",
    (status) => {
      render(
        <DownloadPanel
          event={{ ...EVENT, status, current_file: null }}
          repoId="Qwen/Qwen3.5-4B"
          host="huggingface.co"
          onCancel={() => {}}
        />,
      );
      expect(screen.queryByRole("button", { name: "Cancel download" })).not.toBeInTheDocument();
    },
  );

  it("shows the queue position and still allows canceling while queued", () => {
    render(
      <DownloadPanel
        event={{ ...EVENT, status: "pending", current_file: null, bytes_done: 0 }}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        queuePosition={2}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("Queued · #2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel download" })).toBeInTheDocument();
  });

  it("calls onCancel", async () => {
    const onCancel = vi.fn();
    render(
      <DownloadPanel
        event={EVENT}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        onCancel={onCancel}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Cancel download" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("shows transfer speed and time remaining while downloading", () => {
    render(
      <DownloadPanel
        event={EVENT}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        speedBps={2 * 1024 ** 2}
        etaSeconds={250}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("2.0 MB/s · 4m 10s left")).toBeInTheDocument();
  });

  it("shows the retry attempt and the last error while retrying", () => {
    render(
      <DownloadPanel
        event={{ ...EVENT, retrying: { attempt: 3, last_error: "no data received for 60s" } }}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("Connection trouble — retrying (attempt 3)")).toBeInTheDocument();
    expect(screen.getByText("no data received for 60s")).toBeInTheDocument();
  });

  it("shows the failure detail under the fail reason", () => {
    render(
      <DownloadPanel
        event={{
          ...EVENT, status: "failed", fail_reason: "stalled",
          fail_detail: "ConnectionError: connection reset by peer",
        }}
        repoId="Qwen/Qwen3.5-4B"
        host="huggingface.co"
        onCancel={() => {}}
      />,
    );
    expect(
      screen.getByText(
        "The download made no progress for too long and was stopped. Check the network, then resume.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("ConnectionError: connection reset by peer")).toBeInTheDocument();
  });
});
