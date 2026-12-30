import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import "../../../i18n";
import { ExtraArgsEditor } from "./ExtraArgsEditor";

function setup(value = "") {
  const onChange = vi.fn();
  render(<ExtraArgsEditor value={value} onChange={onChange} disabled={false} />);
  return { onChange };
}

describe("ExtraArgsEditor", () => {
  it("renders existing argument rows from the initial string", () => {
    setup("--dtype bfloat16 --enforce-eager");
    const flags = screen.getAllByLabelText("vLLM flag");
    expect((flags[0] as HTMLInputElement).value).toBe("--dtype");
    expect((flags[1] as HTMLInputElement).value).toBe("--enforce-eager");
  });

  it("calls back with the serialized string after an argument row is added and a flag is typed", async () => {
    const { onChange } = setup("");
    await userEvent.click(screen.getByRole("button", { name: "Add argument" }));
    const flag = screen.getByLabelText("vLLM flag");
    await userEvent.type(flag, "--dtype");
    const value = screen.getByLabelText("flag value");
    await userEvent.type(value, "bfloat16");
    expect(onChange).toHaveBeenLastCalledWith("--dtype bfloat16");
  });

  it("keeps the quotes when a JSON value is typed", async () => {
    const { onChange } = setup("--default-chat-template-kwargs x");
    const value = screen.getByLabelText("flag value");
    await userEvent.clear(value);
    await userEvent.type(value, '{{"enable_thinking": true}');
    expect(onChange).toHaveBeenLastCalledWith(
      `--default-chat-template-kwargs '{"enable_thinking": true}'`,
    );
  });

  it("an enum value field accepts custom values outside the list (compatibility)", async () => {
    const { onChange } = setup("--quantization awq");
    const value = screen.getByLabelText("flag value");
    await userEvent.clear(value);
    await userEvent.type(value, "newquant");
    expect(onChange).toHaveBeenLastCalledWith("--quantization newquant");
  });

  it("a bool flag serializes to the flag alone (no value field)", () => {
    setup("--enforce-eager");
    const row = screen.getByLabelText("vLLM flag").closest("[data-arg-row]") as HTMLElement;
    expect(within(row).queryByLabelText("flag value")).toBeNull();
  });

  it("typing a managed flag shows a hint but still serializes it (the backend is the enforcer)", async () => {
    const { onChange } = setup("");
    await userEvent.click(screen.getByRole("button", { name: "Add argument" }));
    await userEvent.type(screen.getByLabelText("vLLM flag"), "--max-model-len");
    expect(screen.getByText("Use the dedicated field for this flag")).toBeInTheDocument();
    expect(onChange).toHaveBeenLastCalledWith("--max-model-len");
  });

  it("a deleted row is removed from the output", async () => {
    const { onChange } = setup("--dtype auto");
    await userEvent.click(screen.getByRole("button", { name: "Remove argument" }));
    expect(onChange).toHaveBeenLastCalledWith("");
  });

  it("rebuilds the argument rows when value is changed externally (prefilled after mount)", () => {
    const onChange = vi.fn();
    const { rerender } = render(<ExtraArgsEditor value="" onChange={onChange} disabled={false} />);
    expect(screen.queryByLabelText("vLLM flag")).toBeNull();
    rerender(<ExtraArgsEditor value="--enforce-eager" onChange={onChange} disabled={false} />);
    expect((screen.getByLabelText("vLLM flag") as HTMLInputElement).value).toBe("--enforce-eager");
  });

  it("controls are disabled when disabled is set", () => {
    render(<ExtraArgsEditor value="--dtype auto" onChange={vi.fn()} disabled />);
    expect(screen.getByLabelText("vLLM flag")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Add argument" })).toBeDisabled();
  });
});
