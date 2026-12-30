import { act, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../../test/render";
import { Modal } from "../components/Modal";
import { useCopyFeedback } from "./useCopyFeedback";

function stubClipboard(clipboard: unknown) {
  Object.defineProperty(navigator, "clipboard", { value: clipboard, configurable: true });
}

function stubExecCommand(result: () => boolean) {
  const copied: { text: string; inDialog: boolean }[] = [];
  document.execCommand = vi.fn(() => {
    const field = document.activeElement as HTMLTextAreaElement;
    copied.push({ text: field.value, inDialog: field.closest('[role="dialog"]') !== null });
    return result();
  });
  return copied;
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  Reflect.deleteProperty(document, "execCommand");
});

describe("useCopyFeedback", () => {
  it("copies through a temporary field when the Clipboard API is missing (plain HTTP)", async () => {
    stubClipboard(undefined);
    const copied = stubExecCommand(() => true);
    const { result } = renderHook(() => useCopyFeedback());
    await act(() => result.current.copy("url", "http://host:8100/v1"));
    expect(copied).toEqual([{ text: "http://host:8100/v1", inDialog: false }]);
    expect(result.current.copiedId).toBe("url");
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("falls back when the Clipboard API rejects", async () => {
    stubClipboard({ writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) });
    const copied = stubExecCommand(() => true);
    const { result } = renderHook(() => useCopyFeedback());
    await act(() => result.current.copy("url", "x"));
    expect(copied).toHaveLength(1);
    expect(result.current.copiedId).toBe("url");
  });

  it.each([
    ["returns false", () => false],
    ["throws", () => { throw new Error("blocked"); }],
  ])("neither rejects nor reports success when the fallback %s", async (_label, outcome) => {
    stubClipboard(undefined);
    stubExecCommand(outcome);
    const { result } = renderHook(() => useCopyFeedback());
    await act(() => result.current.copy("url", "x"));
    expect(result.current.copiedId).toBeNull();
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("works inside a dialog focus trap and gives focus back to the button", async () => {
    stubClipboard(undefined);
    const copied = stubExecCommand(() => true);
    function CopyButton() {
      const { copiedId, copy } = useCopyFeedback();
      return <button onClick={() => void copy("a", "secret")}>{copiedId ? "Copied" : "Copy"}</button>;
    }
    renderWithProviders(
      <Modal open onClose={() => {}} title="X">
        <CopyButton />
      </Modal>,
    );
    const user = userEvent.setup({ writeToClipboard: false });
    stubClipboard(undefined);
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(copied).toEqual([{ text: "secret", inDialog: true }]);
    expect(await screen.findByRole("button", { name: "Copied" })).toHaveFocus();
  });
});
