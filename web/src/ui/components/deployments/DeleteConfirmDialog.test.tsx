import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../../test/render";
import { DeleteConfirmDialog } from "./DeleteConfirmDialog";

describe("DeleteConfirmDialog", () => {
  it("renders nothing when closed", () => {
    renderWithProviders(
      <DeleteConfirmDialog
        open={false}
        modelName="m"
        port={8001}
        startedAt={null}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("spells out the consequences in the body", () => {
    renderWithProviders(
      <DeleteConfirmDialog
        open
        modelName="qwen3.5-4b"
        port={8001}
        startedAt={null}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("Delete qwen3.5-4b?")).toBeInTheDocument();
    const body = screen.getByText(/stops the running container/);
    expect(body.textContent).toContain("permanently removes its configuration, logs, and API key");
    expect(body.textContent).toContain("Model files stay on disk");
    expect(body.textContent).toContain("shared with other deployments");
    expect(body.textContent).toContain("can't be undone");
  });

  it("fires confirm and cancel", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    renderWithProviders(
      <DeleteConfirmDialog
        open
        modelName="m"
        port={8001}
        startedAt={null}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete deployment" }));
    expect(onConfirm).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();
  });

  it("shows uptime and port when the deployment has started_at", () => {
    const startedAt = new Date(
      Date.now() - ((3 * 24 + 6) * 60 + 42) * 60_000 - 30_000,
    ).toISOString();
    render(
      <DeleteConfirmDialog
        open
        modelName="qwen3-14b-awq"
        port={8001}
        startedAt={startedAt}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("UPTIME 3D 6H 42M · PORT 8001")).toBeInTheDocument();
  });

  it("shows only the port when there is no started_at", () => {
    render(
      <DeleteConfirmDialog
        open
        modelName="qwen3-14b-awq"
        port={8001}
        startedAt={null}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText("PORT 8001")).toBeInTheDocument();
  });

  it("calls onCancel on Escape", async () => {
    const onCancel = vi.fn();
    renderWithProviders(
      <DeleteConfirmDialog
        open
        modelName="m"
        port={8001}
        startedAt={null}
        onConfirm={() => {}}
        onCancel={onCancel}
      />,
    );
    await userEvent.keyboard("{Escape}");
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
